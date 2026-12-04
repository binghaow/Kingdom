/* P6 first segment: batched WebGL sprite renderer behind ?renderer=webgl (default stays Canvas 2D).

   Hybrid design. The existing art code (KingdomArt and its ~44 wrappers) still decides WHAT to draw and calls the usual
   Canvas 2D API, but on a context shim (createSpriteContext). The shim keeps the transform stack itself and turns the
   bulk of the work into textured quads in one vertex buffer:
     - drawImage (any source: image, ImageBitmap, cached canvas) -> a cell in a texture atlas page (2048 px), or for big
       sources (the baked terrain, the fog) a standalone texture split into <= 2048 px tiles;
     - fillRect with a solid colour, fill() of a path that is exactly one full ellipse / circle (ground shadows, team
       ovals) -> tinted quads (a white texel / a soft disc in atlas page 0);
     - ctx.filter brightness(..) / saturate(..) (hit flashes) and globalCompositeOperation 'lighter' are done in the shader.
   Everything else (text, strokes, gradients, complex paths, clipped drawing, other filters) is forwarded to the original
   2D canvas, which now sits transparent ON TOP of the WebGL canvas: health bars, labels, selection rings and command lines
   are drawn exactly as before, only above all sprites instead of interleaved with them.
   Up to 8 textures are bound at once (one per sampler slot), so a whole frame is a handful of drawElements calls.

   Memory (AGENTS.md: iPad went blank in late game when WebKit's canvas memory cap was hit):
     - atlas pages are allocated lazily, at most PAGE_BUDGET (desktop 8 = 128 MB, touch 4 = 64 MB, low-memory 2);
       a full page set evicts the least recently used page (its cells re-upload on next use);
     - standalone textures have their own byte budget (desktop 160 MB, touch 72 MB, low-memory 40 MB) and are deleted
       after 240 unused frames or when over budget;
     - no new long-lived canvases: one scratch canvas (resized per upload, shrunk to 1x1 after) for uploads.
   Context loss: webglcontextlost -> the shim becomes a pure pass-through to the 2D canvas from the very next call
   (the 2D canvas draws the complete frame again, never blank); webglcontextrestored -> textures rebuilt lazily.
   Three losses, a failed restore within 5 s, or any exception in the GL path -> Canvas 2D for the rest of the session.
   Dynamic canvases (a cache canvas redrawn later) are detected by a per-canvas version counter that the shim's install
   step adds to CanvasRenderingContext2D drawing methods (only in WebGL mode). */

const PAGE = 2048, SLOTS = 8, MAXQ = 8192, FLOATS = 12; // x y u v page r g b a bright sat _
const STANDALONE_AREA = 520 * 520, ATLAS_MAX = 1024; // bigger sources (baked terrain, fog, panoramas) get standalone textures

const VS = `attribute vec2 a_pos;attribute vec2 a_uv;attribute float a_page;attribute vec4 a_col;attribute vec2 a_fx;
uniform vec2 u_res;varying vec2 v_uv;varying float v_page;varying vec4 v_col;varying vec2 v_fx;
void main(){v_uv=a_uv;v_page=a_page;v_col=a_col;v_fx=a_fx;gl_Position=vec4(a_pos.x/u_res.x*2.0-1.0,1.0-a_pos.y/u_res.y*2.0,0.0,1.0);}`;
const FS = `precision mediump float;varying vec2 v_uv;varying float v_page;varying vec4 v_col;varying vec2 v_fx;
uniform sampler2D u_t0;uniform sampler2D u_t1;uniform sampler2D u_t2;uniform sampler2D u_t3;uniform sampler2D u_t4;uniform sampler2D u_t5;uniform sampler2D u_t6;uniform sampler2D u_t7;
vec4 tex(){if(v_page<0.5)return texture2D(u_t0,v_uv);if(v_page<1.5)return texture2D(u_t1,v_uv);if(v_page<2.5)return texture2D(u_t2,v_uv);if(v_page<3.5)return texture2D(u_t3,v_uv);
if(v_page<4.5)return texture2D(u_t4,v_uv);if(v_page<5.5)return texture2D(u_t5,v_uv);if(v_page<6.5)return texture2D(u_t6,v_uv);return texture2D(u_t7,v_uv);}
void main(){vec4 c=tex();if(v_fx.y!=1.0){float l=dot(c.rgb,vec3(0.2126,0.7152,0.0722));c.rgb=max(mix(vec3(l),c.rgb,v_fx.y),0.0);}
if(v_fx.x!=1.0)c.rgb=min(c.rgb*v_fx.x,vec3(c.a));gl_FragColor=c*v_col;}`;

const DRAW_METHODS = ['clearRect', 'fillRect', 'strokeRect', 'drawImage', 'fill', 'stroke', 'fillText', 'strokeText', 'putImageData'];
function installVersioning(root) {
  for (const C of [root.CanvasRenderingContext2D, root.OffscreenCanvasRenderingContext2D]) {
    const P = C && C.prototype; if (!P || P.__kingdomVersioned) continue;
    for (const m of DRAW_METHODS) {
      const f = P[m]; if (typeof f !== 'function') continue;
      P[m] = function (...a) { const c = this.canvas; if (c) c.__kv = (c.__kv | 0) + 1; return f.apply(this, a); };
    }
    P.__kingdomVersioned = true;
  }
}
const versionOf = (img) => img.__kv | 0;

function parseColor(s, cache) {
  if (typeof s !== 'string') return null;
  let c = cache.get(s); if (c !== undefined) return c;
  c = null;
  if (s[0] === '#') {
    const h = s.slice(1), n = h.length;
    if (n === 6 || n === 8) c = [parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255, n === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1];
    else if (n === 3 || n === 4) c = [parseInt(h[0] + h[0], 16) / 255, parseInt(h[1] + h[1], 16) / 255, parseInt(h[2] + h[2], 16) / 255, n === 4 ? parseInt(h[3] + h[3], 16) / 255 : 1];
  } else {
    const m = /^rgba?\(\s*([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)(?:[ ,/]+([\d.]+%?))?\s*\)$/.exec(s);
    if (m) c = [m[1] / 255, m[2] / 255, m[3] / 255, m[4] === undefined ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : +m[4]];
  }
  if (c && c.some((v) => !Number.isFinite(v))) c = null;
  if (cache.size > 512) cache.clear();
  cache.set(s, c);
  return c;
}
function parseFilter(s, cache) {
  if (!s || s === 'none') return [1, 1];
  let f = cache.get(s); if (f !== undefined) return f;
  f = [1, 1];
  for (const part of s.trim().split(/\)\s*/)) {
    if (!part) continue;
    const m = /^(brightness|saturate)\(\s*([\d.]+)(%?)$/.exec(part.trim());
    if (!m) { f = null; break; }
    const v = m[3] ? parseFloat(m[2]) / 100 : parseFloat(m[2]);
    if (m[1] === 'brightness') f[0] *= v; else f[1] *= v;
  }
  if (cache.size > 128) cache.clear();
  cache.set(s, f);
  return f;
}

/* Ear clipping for a simple polygon given as device-space points (closing point optional); emits triangles via out(a,b,c).
   Falls back to a fan when no ear is found (self-intersecting input). */
function earClip(pts, out) {
  let n = pts.length;
  if (n > 3 && pts[0][0] === pts[n - 1][0] && pts[0][1] === pts[n - 1][1]) n--;
  if (n < 3) return;
  let area = 0; for (let i = 0; i < n; i++) { const p = pts[i], q = pts[(i + 1) % n]; area += p[0] * q[1] - q[0] * p[1]; }
  if (Math.abs(area) < 1e-6) return;
  const sgn = area > 0 ? 1 : -1, idx = []; for (let i = 0; i < n; i++) idx.push(i);
  const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const inside = (p, a, b, c) => cross(a, b, p) * sgn >= 0 && cross(b, c, p) * sgn >= 0 && cross(c, a, p) * sgn >= 0;
  let guard = n * n + 10;
  while (idx.length > 3 && guard-- > 0) {
    let cut = false;
    for (let k = 0; k < idx.length; k++) {
      const ia = idx[(k + idx.length - 1) % idx.length], ib = idx[k], ic = idx[(k + 1) % idx.length], a = pts[ia], b = pts[ib], c = pts[ic];
      if (cross(a, b, c) * sgn <= 0) continue;
      let ok = true;
      for (const j of idx) if (j !== ia && j !== ib && j !== ic && inside(pts[j], a, b, c)) { ok = false; break; }
      if (!ok) continue;
      out(a, b, c); idx.splice(k, 1); cut = true; break;
    }
    if (!cut) break;
  }
  for (let k = 1; k + 1 < idx.length; k++) out(pts[idx[0]], pts[idx[k]], pts[idx[k + 1]]);
}

/* big outline: a triangle fan when the polygon is convex (one pass), otherwise ear clipping */
function fanOrClip(pts, out) {
  const n = pts.length; let sign = 0, convex = true;
  for (let i = 0; i < n && convex; i++) { const a = pts[i], b = pts[(i + 1) % n], c = pts[(i + 2) % n], z = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]); if (Math.abs(z) < 1e-9) continue; const sg = z > 0 ? 1 : -1; if (!sign) sign = sg; else if (sg !== sign) convex = false; }
  if (convex) { for (let i = 1; i + 1 < n; i++) out(pts[0], pts[i], pts[i + 1]); return; }
  earClip(pts, out);
}

/* WebGL mode: Path2D objects remember the calls that built them so the sprite context can draw them on the GPU. */
export function installRecordingPath2D(root) {
  const P = root.Path2D; if (!P || P.__recording) return;
  class RecordingPath2D extends P {
    constructor(a) { super(a); this.__ops = a && a.__ops ? a.__ops.slice() : typeof a === 'string' ? null : []; }
  }
  for (const k of ['moveTo', 'lineTo', 'closePath', 'quadraticCurveTo', 'bezierCurveTo', 'rect', 'ellipse', 'arc', 'arcTo', 'roundRect', 'addPath']) {
    if (typeof P.prototype[k] !== 'function') continue;
    RecordingPath2D.prototype[k] = function (...args) {
      if (this.__ops) { if (k === 'arcTo' || k === 'roundRect' || k === 'addPath') this.__ops = null; else this.__ops.push([k, args]); }
      return P.prototype[k].apply(this, args);
    };
  }
  RecordingPath2D.__recording = true;
  root.Path2D = RecordingPath2D;
}

/* The GL side: atlas pages, standalone textures, the batch and the context-loss state machine. */
export function createSpriteRenderer(root, overlay, opts = {}) {
  const doc = root.document;
  const glCanvas = doc.createElement('canvas');
  glCanvas.id = 'world-gl'; glCanvas.setAttribute('aria-hidden', 'true');
  glCanvas.style.cssText = 'position:absolute;left:0;top:0;pointer-events:none;display:block';
  overlay.parentNode.insertBefore(glCanvas, overlay);
  const attrs = { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: true, preserveDrawingBuffer: !!opts.preserve, powerPreference: 'default' };
  let gl = opts.webgl1 ? null : glCanvas.getContext('webgl2', attrs);
  const version = gl ? 2 : 1;
  gl = gl || glCanvas.getContext('webgl', attrs) || glCanvas.getContext('experimental-webgl', attrs);
  if (!gl) { glCanvas.remove(); throw new Error('WebGL unavailable'); }
  const touch = !!(root.matchMedia && root.matchMedia('(pointer: coarse)').matches);
  const lowMem = (root.navigator?.deviceMemory || 8) <= 2;
  const budget = {
    pages: opts.pages ?? (lowMem ? 2 : touch ? 4 : 8), // 6 pages thrashed in the late battle (22 evictions in 55 frames), so desktop stays at 8
    standaloneBytes: opts.standaloneBytes ?? (lowMem ? 40 : touch ? 72 : 160) * 1048576,
  };
  const status = { mode: 'webgl', version, reason: null, losses: 0, lost: false };
  const stats = { forwardedBy: {}, replays: 0, frames: 0, drawCalls: 0, quads: 0, forwarded: 0, uploads: 0, uploadBytes: 0, pageEvictions: 0, standaloneEvictions: 0, lastFrame: null };
  let prog, vbo, ibo, loc, pages = [], standalone = new Map(), cells = new WeakMap(), ckCells = new Map(), dead = false;
  let verts = new Float32Array(MAXQ * 4 * FLOATS), nq = 0, slots = [], blendAdd = false, frame = 0, pageSize = PAGE, maxTex = 4096;
  let frameDraws = 0, frameQuads = 0, frameForwarded = 0, restoreTimer = null;
  const scratch = doc.createElement('canvas'); scratch.width = scratch.height = 1;
  const sg = scratch.getContext('2d', { willReadFrequently: true }); // CPU-backed: uploading it never forces a GPU read-back

  function compile(type, src) { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error('shader: ' + gl.getShaderInfoLog(s)); return s; }
  function init() {
    maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 4096; pageSize = Math.min(PAGE, maxTex);
    if ((gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS) || 8) < SLOTS) throw new Error('needs 8 texture units');
    prog = gl.createProgram(); gl.attachShader(prog, compile(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error('link: ' + gl.getProgramInfoLog(prog));
    gl.useProgram(prog);
    loc = { pos: gl.getAttribLocation(prog, 'a_pos'), uv: gl.getAttribLocation(prog, 'a_uv'), page: gl.getAttribLocation(prog, 'a_page'), col: gl.getAttribLocation(prog, 'a_col'), fx: gl.getAttribLocation(prog, 'a_fx'), res: gl.getUniformLocation(prog, 'u_res') };
    for (let i = 0; i < SLOTS; i++) gl.uniform1i(gl.getUniformLocation(prog, 'u_t' + i), i);
    vbo = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vbo); gl.bufferData(gl.ARRAY_BUFFER, verts.byteLength, gl.DYNAMIC_DRAW);
    const idx = new Uint16Array(MAXQ * 6); for (let q = 0, v = 0; q < MAXQ * 6; q += 6, v += 4) { idx[q] = v; idx[q + 1] = v + 1; idx[q + 2] = v + 2; idx[q + 3] = v; idx[q + 4] = v + 2; idx[q + 5] = v + 3; }
    ibo = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
    const S = FLOATS * 4;
    gl.enableVertexAttribArray(loc.pos); gl.vertexAttribPointer(loc.pos, 2, gl.FLOAT, false, S, 0);
    gl.enableVertexAttribArray(loc.uv); gl.vertexAttribPointer(loc.uv, 2, gl.FLOAT, false, S, 8);
    gl.enableVertexAttribArray(loc.page); gl.vertexAttribPointer(loc.page, 1, gl.FLOAT, false, S, 16);
    gl.enableVertexAttribArray(loc.col); gl.vertexAttribPointer(loc.col, 4, gl.FLOAT, false, S, 20);
    gl.enableVertexAttribArray(loc.fx); gl.vertexAttribPointer(loc.fx, 2, gl.FLOAT, false, S, 36);
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); blendAdd = false;
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    for (const p of pages) p.gen = -1; for (const e of standalone.values()) for (const t of e.tiles) t.page.gen = -1; // records that point at old textures are void
    pages = []; standalone = new Map(); cells = new WeakMap(); ckCells = new Map(); slots = []; nq = 0;
    newPage(); // page 0 also holds the white texel and the soft disc
    const p0 = pages[0];
    scratch.width = 2; scratch.height = 2; sg.fillStyle = '#fff'; sg.fillRect(0, 0, 2, 2); upload(p0, 0, 0, scratch, 2, 2);
    scratch.width = 64; scratch.height = 64; const g = sg.createRadialGradient(32, 32, 0, 32, 32, 32); g.addColorStop(0, '#fff'); g.addColorStop(.94, '#fff'); g.addColorStop(1, 'rgba(255,255,255,0)'); sg.fillStyle = g; sg.fillRect(0, 0, 64, 64); upload(p0, 4, 0, scratch, 64, 64);
    scratch.width = scratch.height = 1;
    p0.nextY = 66; // row 0..65 of page 0: white texel + soft disc
  }
  function newPage() {
    const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, pageSize, pageSize, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const p = { tex, shelves: [], nextY: 0, used: frame, gen: 0, w: pageSize, h: pageSize, index: pages.length };
    pages.push(p); // flush() rebinds every slot, so the pending batch keeps its slot table
    return p;
  }
  function upload(target, x, y, src, w, h) {
    gl.bindTexture(gl.TEXTURE_2D, target.tex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, gl.RGBA, gl.UNSIGNED_BYTE, src);
    stats.uploads++; stats.uploadBytes += w * h * 4; // flush() rebinds every slot, so the pending batch keeps its slot table
  }
  /* shelf packer with height classes: a cell goes on an open shelf of its height class (multiples of 16 px), so tall and
     short sprites do not share rows; a full page set evicts the least recently used page (not page 0's reserved texels) */
  function resetPage(p) { p.shelves = []; p.nextY = p.index === 0 ? 66 : 0; p.gen++; stats.pageEvictions++; }
  function tryPage(p, W, H) {
    const cls = Math.ceil(H / 16) * 16;
    for (const sh of p.shelves) if (sh.h === cls && sh.x + W <= p.w) { const at = { page: p, x: sh.x + 1, y: sh.y + 1 }; sh.x += W; return at; }
    if (p.nextY + cls > p.h) return null;
    const sh = { y: p.nextY, h: cls, x: W }; p.shelves.push(sh); p.nextY += cls;
    return { page: p, x: 1, y: sh.y + 1 };
  }
  function place(w, h) {
    const W = w + 2, H = h + 2;
    for (const p of pages) { const at = tryPage(p, W, H); if (at) return at; }
    let p;
    if (pages.length < budget.pages) p = newPage();
    else { flush(); p = pages.slice().sort((a, b) => a.used - b.used)[0]; resetPage(p); }
    return tryPage(p, W, H);
  }
  /* atlas cell for img[sx,sy,sw,sh] (integer rect), re-uploaded when the source canvas changed */
  function cellFor(img, sx, sy, sw, sh, keyExtra) {
    /* P6 segment 3: a canvas that a KingdomArt.canvasCache entry owns carries its cache key (__ck). Cells of such canvases
       are found by key, so a cache entry that was evicted and rebuilt (the WebGL-mode canvas budget is small) reuses the
       picture already on the GPU instead of uploading it again into fresh atlas space. Numeric rect keys: no string per call. */
    const ck = img.__ck;
    let m = ck ? ckCells.get(ck) : cells.get(img); if (!m) { m = new Map(); if (ck) { if (ckCells.size > 20000) ckCells.clear(); ckCells.set(ck, m); } else cells.set(img, m); }
    const key = keyExtra || (((sx * 16384 + sy) * 4096 + sw) * 4096 + sh), ver = ck ? 0 : versionOf(img);
    let c = m.get(key);
    if (c && c.page.gen === c.gen && c.ver === ver) { c.page.used = frame; return c; }
    const at = c && c.page.gen === c.gen && c.w === sw && c.h === sh ? c : place(sw, sh);
    scratch.width = sw; scratch.height = sh; sg.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
    if (at === c) flushIfSlotted(at.page); // only a re-upload into a cell this batch may already sample needs the batch drawn first
    upload(at.page, at.x, at.y, scratch, sw, sh);
    if (stats.uploadLog) { stats.uploadLog.push([sw, sh, img.width, img.height, img.constructor?.name || '?', ver, c ? 1 : 0]); if (stats.uploadLog.length > 400) stats.uploadLog.shift(); }
    if (sw * sh > 65536) { scratch.width = scratch.height = 1; }
    c = { page: at.page, gen: at.page.gen, x: at.x, y: at.y, w: sw, h: sh, ver };
    at.page.used = frame; m.set(key, c);
    return c;
  }
  function flushIfSlotted(p) { if (nq && slots.includes(p)) flush(); }
  /* standalone texture(s) for a big source: tiles of <= pageSize px, freed after 240 unused frames */
  function standaloneFor(img) {
    let e = standalone.get(img); const ver = versionOf(img);
    const W = img.width | 0, H = img.height | 0;
    if (e && e.W === W && e.H === H && (e.ver === ver || frame - e.at < 30)) { e.used = frame; return e; } // a changed big canvas (terrain decals) re-uploads at most every 30 frames
    if (e) dropStandalone(img, e);
    flush();
    const T = Math.min(pageSize, maxTex), tiles = [];
    for (let y = 0; y < H; y += T) for (let x = 0; x < W; x += T) {
      const w = Math.min(T, W - x), h = Math.min(T, H - y), tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      if (x === 0 && y === 0 && w === W && h === H) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      else { scratch.width = w; scratch.height = h; sg.drawImage(img, x, y, w, h, 0, 0, w, h); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, scratch); }
      stats.uploads++; stats.uploadBytes += w * h * 4;
      tiles.push({ tex, x, y, w, h, page: { tex, used: frame, w, h, gen: 0 } });
    }
    scratch.width = scratch.height = 1; slots.length = 0;
    e = { tiles, ver, W, H, used: frame, at: frame, bytes: W * H * 4 };
    standalone.set(img, e);
    let total = 0; for (const v of standalone.values()) total += v.bytes;
    if (total > budget.standaloneBytes) for (const [k, v] of [...standalone].sort((a, b) => a[1].used - b[1].used)) { if (total <= budget.standaloneBytes || v === e) break; total -= v.bytes; dropStandalone(k, v); stats.standaloneEvictions++; }
    return e;
  }
  function dropStandalone(k, e) { if (nq && e.tiles.some((t) => slots.includes(t.page))) flush(); for (const t of e.tiles) { gl.deleteTexture(t.tex); t.page.gen = -1; } standalone.delete(k); }

  function slotOf(p) {
    let i = slots.indexOf(p);
    if (i >= 0) return i;
    if (slots.length >= SLOTS) { flush(); }
    i = slots.length; slots.push(p);
    return i;
  }
  function quad(p, x0, y0, x1, y1, x2, y2, x3, y3, u0, v0, u1, v1, r, g, b, a, br, sat, add) {
    if (add !== blendAdd) { flush(); blendAdd = add; }
    if (nq >= MAXQ) flush();
    const s = slotOf(p), o = nq * 4 * FLOATS, f = verts;
    f[o] = x0; f[o + 1] = y0; f[o + 2] = u0; f[o + 3] = v0;
    f[o + 12] = x1; f[o + 13] = y1; f[o + 14] = u1; f[o + 15] = v0;
    f[o + 24] = x2; f[o + 25] = y2; f[o + 26] = u1; f[o + 27] = v1;
    f[o + 36] = x3; f[o + 37] = y3; f[o + 38] = u0; f[o + 39] = v1;
    for (let k = 0; k < 4; k++) { const j = o + k * FLOATS; f[j + 4] = s; f[j + 5] = r; f[j + 6] = g; f[j + 7] = b; f[j + 8] = a; f[j + 9] = br; f[j + 10] = sat; }
    nq++; frameQuads++;
    if (rec) rec.push(p, p.gen, x0, y0, x1, y1, x2, y2, x3, y3, u0, v0, u1, v1, r, g, b, a, br, sat, add);
  }
  /* P6 segment 2: draw-list recording. While a record is open every quad is also kept as data (device-space corners,
     texture page + generation, uv, colour); replay() re-emits it through an affine map (camera / position change)
     without running the art code again. A record is void when one of its pages was evicted or rebuilt. */
  let rec = null, recImpure = false;
  const REC = 21;
  function replayList(list, M) {
    for (let i = 0; i < list.length; i += REC) if (list[i].gen !== list[i + 1]) return false;
    const [A, B, C, D, E, F] = M;
    for (let i = 0; i < list.length; i += REC) {
      const x0 = list[i + 2], y0 = list[i + 3], x1 = list[i + 4], y1 = list[i + 5], x2 = list[i + 6], y2 = list[i + 7], x3 = list[i + 8], y3 = list[i + 9];
      quad(list[i], A * x0 + C * y0 + E, B * x0 + D * y0 + F, A * x1 + C * y1 + E, B * x1 + D * y1 + F, A * x2 + C * y2 + E, B * x2 + D * y2 + F, A * x3 + C * y3 + E, B * x3 + D * y3 + F,
        list[i + 10], list[i + 11], list[i + 12], list[i + 13], list[i + 14], list[i + 15], list[i + 16], list[i + 17], list[i + 18], list[i + 19], list[i + 20]);
    }
    return true;
  }
  function flush() {
    if (!nq || dead || status.lost) { nq = 0; return; }
    if (opts.nullDraw) { frameDraws++; nq = 0; slots.length = 0; return; } // ?perf=1&glnull=1: measure the JS side alone (nothing is drawn)
    for (let i = 0; i < slots.length; i++) { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, slots[i].tex); }
    gl.blendFunc(gl.ONE, blendAdd ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, verts.subarray(0, nq * 4 * FLOATS));
    gl.drawElements(gl.TRIANGLES, nq * 6, gl.UNSIGNED_SHORT, 0);
    frameDraws++; nq = 0; slots.length = 0;
  }

  function fail(reason) {
    if (dead) return;
    dead = true; status.mode = 'canvas2d'; status.reason = reason; nq = 0;
    try { glCanvas.style.display = 'none'; } catch { /* ignore */ }
    opts.onFallback?.(reason);
  }
  glCanvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault(); status.lost = true; status.losses++; nq = 0; glCanvas.style.display = 'none';
    if (status.losses >= 3) { fail('WebGL context lost 3 times'); return; }
    clearTimeout(restoreTimer); restoreTimer = setTimeout(() => { if (status.lost) fail('WebGL context not restored within 5 s'); }, 5000);
  });
  glCanvas.addEventListener('webglcontextrestored', () => {
    clearTimeout(restoreTimer);
    if (dead) return;
    try { init(); status.lost = false; glCanvas.style.display = 'block'; } catch (e) { fail('restore failed: ' + (e?.message || e)); }
  });
  init();

  let resW = 0, resH = 0, layoutKey = '';
  const api = {
    gl, glCanvas, status, stats, budget,
    get active() { return !dead && !status.lost; },
    get frame() { return frame; },
    fail,
    begin() {
      if (dead || status.lost) return false;
      if (gl.isContextLost()) { status.lost = true; return false; }
      frame++; frameDraws = 0; frameQuads = 0; frameForwarded = 0;
      const w = overlay.width, h = overlay.height;
      if (glCanvas.width !== w || glCanvas.height !== h) { glCanvas.width = w; glCanvas.height = h; }
      const key = overlay.offsetLeft + ',' + overlay.offsetTop + ',' + overlay.clientWidth + ',' + overlay.clientHeight;
      if (key !== layoutKey) { layoutKey = key; const s = glCanvas.style; s.left = overlay.offsetLeft + 'px'; s.top = overlay.offsetTop + 'px'; s.width = overlay.clientWidth + 'px'; s.height = overlay.clientHeight + 'px'; }
      if (resW !== w || resH !== h) { resW = w; resH = h; gl.useProgram(prog); gl.uniform2f(loc.res, w, h); }
      gl.viewport(0, 0, w, h);
      return true;
    },
    clear(r, g, b) { if (!api.active) return; nq = 0; gl.clearColor(r, g, b, 1); gl.clear(gl.COLOR_BUFFER_BIT); },
    end() {
      if (dead || status.lost) return;
      try { flush(); } catch (e) { fail('draw failed: ' + (e?.message || e)); return; }
      if ((frame & 63) === 0) for (const [k, e] of standalone) if (frame - e.used > 240) dropStandalone(k, e);
      stats.frames++; stats.drawCalls += frameDraws; stats.quads += frameQuads; stats.forwarded += frameForwarded;
      stats.lastFrame = { drawCalls: frameDraws, quads: frameQuads, forwarded: frameForwarded, pages: pages.length, standalone: standalone.size };
    },
    forwarded(kind) { if (rec) recImpure = true; frameForwarded++; if (kind) stats.forwardedBy[kind] = (stats.forwardedBy[kind] || 0) + 1; },
    /* image quad: m = [a,b,c,d,e,f] device transform; dest rect in local units */
    image(img, sx, sy, sw, sh, dx, dy, dw, dh, m, alpha, br, sat, add) {
      const W = img.width, H = img.height;
      if (!(W > 0 && H > 0) || !(sw > 0 && sh > 0)) return true;
      const big = sw * sh > STANDALONE_AREA || sw > ATLAS_MAX || sh > ATLAS_MAX;
      if (big) {
        const e = standaloneFor(img);
        for (const t of e.tiles) {
          const ix0 = Math.max(sx, t.x), iy0 = Math.max(sy, t.y), ix1 = Math.min(sx + sw, t.x + t.w), iy1 = Math.min(sy + sh, t.y + t.h);
          if (ix1 <= ix0 || iy1 <= iy0) continue;
          const kx = dw / sw, ky = dh / sh, lx0 = dx + (ix0 - sx) * kx, ly0 = dy + (iy0 - sy) * ky, lx1 = dx + (ix1 - sx) * kx, ly1 = dy + (iy1 - sy) * ky;
          corners(t.page, lx0, ly0, lx1, ly1, (ix0 - t.x) / t.w, (iy0 - t.y) / t.h, (ix1 - t.x) / t.w, (iy1 - t.y) / t.h, m, alpha, alpha, alpha, alpha, br, sat, add);
        }
        return true;
      }
      const x0 = Math.floor(sx), y0 = Math.floor(sy), x1 = Math.ceil(sx + sw), y1 = Math.ceil(sy + sh);
      const c = cellFor(img, x0, y0, x1 - x0, y1 - y0), P = c.page.w;
      corners(c.page, dx, dy, dx + dw, dy + dh, (c.x + sx - x0) / P, (c.y + sy - y0) / P, (c.x + sx - x0 + sw) / P, (c.y + sy - y0 + sh) / P, m, alpha, alpha, alpha, alpha, br, sat, add);
      return true;
    },
    /* solid quad (fillRect) or soft disc (ellipse fill), colour premultiplied here */
    solid(x0, y0, x1, y1, m, col, alpha, disc, add) {
      const a = col[3] * alpha, p = pages[0], P = p.w;
      if (disc) corners(p, x0, y0, x1, y1, 4 / P, 0, 68 / P, 64 / P, m, col[0] * a, col[1] * a, col[2] * a, a, 1, 1, add);
      else corners(p, x0, y0, x1, y1, .5 / P, .5 / P, 1.5 / P, 1.5 / P, m, col[0] * a, col[1] * a, col[2] * a, a, 1, 1, add);
    },
    scratchContext() { return sg; },
    beginRecord() { rec = []; recImpure = false; },
    endRecord() { const r = { list: rec, impure: recImpure }; rec = null; recImpure = false; return r; },
    get recording() { return !!rec; },
    replay(list, M) { if (!list || !api.active) return false; stats.replays++; return replayList(list, M); },
    /* a filled triangle in device pixels (polygon fills are ear-clipped into these) */
    tri(a, b, c, col, alpha, add) {
      const al = col[3] * alpha, P = pages[0].w;
      quad(pages[0], a[0], a[1], b[0], b[1], c[0], c[1], c[0], c[1], .5 / P, .5 / P, 1.5 / P, 1.5 / P, col[0] * al, col[1] * al, col[2] * al, al, 1, 1, add);
    },
    /* a solid line segment in device pixels (stroke), width w */
    segment(p, q, w, col, alpha, add) {
      const dx = q[0] - p[0], dy = q[1] - p[1], len = Math.hypot(dx, dy);
      if (len < 1e-3) return;
      const nx = -dy / len * w / 2, ny = dx / len * w / 2, a = col[3] * alpha, P = pages[0].w;
      quad(pages[0], p[0] + nx, p[1] + ny, q[0] + nx, q[1] + ny, q[0] - nx, q[1] - ny, p[0] - nx, p[1] - ny, .5 / P, .5 / P, 1.5 / P, 1.5 / P, col[0] * a, col[1] * a, col[2] * a, a, 1, 1, add);
    },
    /* a picture made once by `paint(g)` on the scratch canvas (w x h) and kept in the atlas under (owner, key) */
    impostor(owner, key, w, h, paint) {
      let m = cells.get(owner); if (!m) { m = new Map(); cells.set(owner, m); }
      let c = m.get(key);
      if (c && c.page.gen === c.gen) { c.page.used = frame; return c; }
      const at = place(w, h);
      scratch.width = w; scratch.height = h; paint(sg);
      upload(at.page, at.x, at.y, scratch, w, h); // a fresh cell: nothing in the pending batch samples it yet
      c = { page: at.page, gen: at.page.gen, x: at.x, y: at.y, w, h, ver: 0 };
      at.page.used = frame; m.set(key, c);
      return c;
    },
    cell(c, dx, dy, dw, dh, m, alpha) { const P = c.page.w; corners(c.page, dx, dy, dx + dw, dy + dh, c.x / P, c.y / P, (c.x + c.w) / P, (c.y + c.h) / P, m, alpha, alpha, alpha, alpha, 1, 1, false); },
    memory() { let s = 0; for (const v of standalone.values()) s += v.bytes; return { pages: pages.length, pageBytes: pages.length * pageSize * pageSize * 4, standalone: standalone.size, standaloneBytes: s, budget: { ...budget } }; },
    destroy() { fail('destroyed'); try { glCanvas.remove(); } catch { /* ignore */ } },
    loseContextForTest() { const ext = gl.getExtension('WEBGL_lose_context'); if (ext) { ext.loseContext(); return ext; } return null; },
  };
  function corners(p, lx0, ly0, lx1, ly1, u0, v0, u1, v1, m, r, g, b, a, br, sat, add) {
    const A = m[0], B = m[1], C = m[2], D = m[3], E = m[4], F = m[5];
    quad(p, A * lx0 + C * ly0 + E, B * lx0 + D * ly0 + F, A * lx1 + C * ly0 + E, B * lx1 + D * ly0 + F, A * lx1 + C * ly1 + E, B * lx1 + D * ly1 + F, A * lx0 + C * ly1 + E, B * lx0 + D * ly1 + F, u0, v0, u1, v1, r, g, b, a, br, sat, add);
  }
  installVersioning(root);
  return api;
}

/* The CanvasRenderingContext2D look-alike handed to the art code in WebGL mode. Every call reaches the real 2D context
   (the transparent overlay) unless it was turned into quads; the transform stack is mirrored here (cheap matrix math,
   no DOMMatrix per call). When the renderer is not active (context lost / failed) the shim is a plain pass-through. */
export function createSpriteContext(real, R) {
  const colors = new Map(), filters = new Map();
  let m = [1, 0, 0, 1, 0, 0];
  const stack = [];
  let clipDepth = -1, path = [], complex = false;
  const sh = Object.create(null);
  const proto = Object.getPrototypeOf(real);
  // generic forwarding for every method / property of the real context
  for (let p = proto; p && p !== Object.prototype; p = Object.getPrototypeOf(p)) {
    for (const k of Object.getOwnPropertyNames(p)) {
      if (k === 'constructor' || k in sh) continue;
      const d = Object.getOwnPropertyDescriptor(p, k);
      if (typeof d.value === 'function') sh[k] = (...a) => real[k](...a);
      else if (d.get || d.set) Object.defineProperty(sh, k, { get: () => real[k], set: (v) => { real[k] = v; }, enumerable: true, configurable: true });
    }
  }
  const on = () => R.active && !redirected;
  const mul = (a, b, c, d, e, f) => { const [A, B, C, D, E, F] = m; m = [A * a + C * b, B * a + D * b, A * c + C * d, B * c + D * d, A * e + C * f + E, B * e + D * f + F]; };
  sh.save = () => { stack.push(m); real.save(); };
  sh.restore = () => { if (stack.length) m = stack.pop(); if (clipDepth > stack.length) clipDepth = -1; real.restore(); };
  sh.translate = (x, y) => { mul(1, 0, 0, 1, x, y); real.translate(x, y); };
  sh.scale = (x, y) => { mul(x, 0, 0, y, 0, 0); real.scale(x, y); };
  sh.rotate = (r) => { const c = Math.cos(r), s = Math.sin(r); mul(c, s, -s, c, 0, 0); real.rotate(r); };
  sh.transform = (a, b, c, d, e, f) => { mul(a, b, c, d, e, f); real.transform(a, b, c, d, e, f); };
  sh.setTransform = (a, b, c, d, e, f) => {
    if (a && typeof a === 'object') { m = [a.a ?? a.m11 ?? 1, a.b ?? a.m12 ?? 0, a.c ?? a.m21 ?? 0, a.d ?? a.m22 ?? 1, a.e ?? a.m41 ?? 0, a.f ?? a.m42 ?? 0]; real.setTransform(a); }
    else if (a === undefined) { m = [1, 0, 0, 1, 0, 0]; real.setTransform(); }
    else { m = [a, b, c, d, e, f]; real.setTransform(a, b, c, d, e, f); }
  };
  sh.resetTransform = () => { m = [1, 0, 0, 1, 0, 0]; real.resetTransform(); };
  sh.clip = (...a) => { clipDepth = stack.length; if (!(a[0] && typeof a[0] === 'object')) flushRealPath(); real.clip(...a); };
  const plain = () => clipDepth < 0 && real.globalCompositeOperation !== 'copy';
  const noFilter = () => { const f = real.filter; return !f || f === 'none'; };
  const blend = () => { const g = real.globalCompositeOperation; return g === 'source-over' ? 0 : g === 'lighter' ? 1 : -1; };
  sh.drawImage = (img, a1, a2, a3, a4, a5, a6, a7, a8) => {
    if (on() && plain() && img && (img.width | 0) > 0) {
      const b = blend(), f = parseFilter(real.filter, filters);
      if (b >= 0 && f) {
        let sx = 0, sy = 0, sw = img.width, sh2 = img.height, dx, dy, dw, dh;
        if (a5 === undefined) { dx = a1; dy = a2; dw = a3 === undefined ? sw : a3; dh = a4 === undefined ? sh2 : a4; }
        else { sx = a1; sy = a2; sw = a3; sh2 = a4; dx = a5; dy = a6; dw = a7; dh = a8; }
        const ga = real.globalAlpha;
        if (ga <= 0) return;
        try { if (R.image(img, sx, sy, sw, sh2, dx, dy, dw, dh, m, ga, f[0], f[1], b === 1)) return; } catch (e) { R.fail('drawImage: ' + (e?.message || e)); }
      }
    }
    if (on()) R.forwarded(img && (img.width | 0) > 0 ? (clipDepth >= 0 ? 'drawImage:clip' : parseFilter(real.filter, filters) ? 'drawImage:blend ' + real.globalCompositeOperation : 'drawImage:filter ' + real.filter) : 'drawImage:empty');
    if (a5 !== undefined) real.drawImage(img, a1, a2, a3, a4, a5, a6, a7, a8);
    else if (a3 !== undefined) real.drawImage(img, a1, a2, a3, a4);
    else real.drawImage(img, a1, a2);
  };
  /* P6 segment 3: concentric radial gradients that fade to transparent (cloud shadows, glows) become one textured quad:
     the gradient is painted once (64 px) into an atlas cell keyed by its colour stops */
  const grads = new WeakMap();
  sh.createRadialGradient = (x0, y0, r0, x1, y1, r1) => { const g = real.createRadialGradient(x0, y0, r0, x1, y1, r1), info = { x0, y0, r0, x1, y1, r1, stops: [] }; grads.set(g, info); const add = g.addColorStop.bind(g); g.addColorStop = (o, c) => { info.stops.push([o, c]); add(o, c); }; return g; };
  sh.createLinearGradient = (x0, y0, x1, y1) => { const g = real.createLinearGradient(x0, y0, x1, y1), info = { lin: true, x0, y0, x1, y1, stops: [] }; grads.set(g, info); const add = g.addColorStop.bind(g); g.addColorStop = (o, c) => { info.stops.push([o, c]); add(o, c); }; return g; };
  /* a stroke along a two-stop linear gradient (musket trails): 6 sub-segments with interpolated colours */
  const gradientStroke = (g, w, al, add) => {
    const i = grads.get(g); if (!i || !i.lin || i.stops.length !== 2) return false;
    const [s0, s1] = i.stops[0][0] <= i.stops[1][0] ? i.stops : [i.stops[1], i.stops[0]], c0 = parseColor(s0[1], colors), c1 = parseColor(s1[1], colors);
    if (!c0 || !c1) return false;
    const g0 = dev(i.x0, i.y0), g1 = dev(i.x1, i.y1), gx = g1[0] - g0[0], gy = g1[1] - g0[1], gl2 = gx * gx + gy * gy || 1;
    const colAt = (p) => { let t = ((p[0] - g0[0]) * gx + (p[1] - g0[1]) * gy) / gl2; t = t <= s0[0] ? 0 : t >= s1[0] ? 1 : (t - s0[0]) / ((s1[0] - s0[0]) || 1); return [c0[0] + (c1[0] - c0[0]) * t, c0[1] + (c1[1] - c0[1]) * t, c0[2] + (c1[2] - c0[2]) * t, c0[3] + (c1[3] - c0[3]) * t]; };
    for (const l of lines) for (let k = 1; k < l.length; k++) { const p = l[k - 1], q = l[k]; for (let j = 0; j < 6; j++) { const a = [p[0] + (q[0] - p[0]) * j / 6, p[1] + (q[1] - p[1]) * j / 6], b = [p[0] + (q[0] - p[0]) * (j + 1) / 6, p[1] + (q[1] - p[1]) * (j + 1) / 6], mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; R.segment(a, b, w, colAt(mid), al, add); } }
    return true;
  };
  const gradOwner = {};
  const radial = (g, x, y, w, h) => {
    const i = grads.get(g); if (!i || i.x0 !== i.x1 || i.y0 !== i.y1 || i.r0 !== 0 || !(i.r1 > 0) || !i.stops.length) return false;
    const last = parseColor(i.stops.reduce((a, b) => (b[0] >= a[0] ? b : a))[1], colors); if (!last || last[3] > 0.004) return false;
    if (x > i.x1 - i.r1 + 0.5 || y > i.y1 - i.r1 + 0.5 || x + w < i.x1 + i.r1 - 0.5 || y + h < i.y1 + i.r1 - 0.5) return false; // the rect must cover the whole disc
    const key = i.stops.map((s2) => s2[0] + ':' + s2[1]).join(',');
    const c = R.impostor(gradOwner, key, 64, 64, (gg) => { const rg = gg.createRadialGradient(32, 32, 0, 32, 32, 32); for (const [o, col] of i.stops) rg.addColorStop(o, col); gg.fillStyle = rg; gg.fillRect(0, 0, 64, 64); });
    R.cell(c, i.x1 - i.r1, i.y1 - i.r1, i.r1 * 2, i.r1 * 2, m, real.globalAlpha);
    return true;
  };
  sh.fillRect = (x, y, w, h) => {
    if (on() && plain() && noFilter()) {
      const b = blend(), fs = real.fillStyle, c = parseColor(fs, colors);
      if (b >= 0 && c) { R.solid(x, y, x + w, y + h, m, c, real.globalAlpha, false, b === 1); return; }
      if (b === 0 && typeof fs !== 'string' && radial(fs, x, y, w, h)) return;
    }
    if (on()) R.forwarded('fillRect:' + (typeof real.fillStyle === 'string' ? (clipDepth >= 0 ? 'clip' : 'other') : 'pattern'));
    real.fillRect(x, y, w, h);
  };
  sh.clearRect = (x, y, w, h) => {
    real.clearRect(x, y, w, h);
    // the frame starts with a full clear at the device transform (expansion.js draw): clear the GL canvas as well
    if (on() && x <= 0 && y <= 0 && m[1] === 0 && m[2] === 0 && x * m[0] + m[4] <= 0 && y * m[3] + m[5] <= 0 && (x + w) * m[0] + m[4] >= real.canvas.width && (y + h) * m[3] + m[5] >= real.canvas.height) R.clear(0, 0, 0);
  };
  /* Paths are mirrored in device space: ellipses (for the disc fast path) and polylines (curves and arcs flattened),
     so fills made only of full ellipses become discs and solid strokes become one thin quad per segment, drawn in order
     with the sprites (team rings under units, projectile trails, sparks). Other fills (polygons) go to the 2D overlay. */
  let lines = [], cur = null, dashed = false;
  const dashStack = [];
  const origSave = sh.save, origRestore = sh.restore;
  sh.save = () => { dashStack.push([dashed, dash]); origSave(); };
  sh.restore = () => { if (dashStack.length) [dashed, dash] = dashStack.pop(); origRestore(); };
  let dash = null;
  sh.setLineDash = (d) => { dashed = !!(d && d.length && d.some((v) => v > 0)); dash = dashed ? (d.length % 2 ? [...d, ...d] : [...d]) : null; real.setLineDash(d); };
  const dev = (x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  const scaleOf = () => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
  const start = (p) => { cur = [p]; lines.push(cur); };
  /* P6 segment 3: path calls reach the real 2D context only when a fill/stroke/clip is actually forwarded to it (rp holds
     the calls with the transform they were made under); paths drawn on the GPU no longer cost a native path build too */
  let rp = [], rpN = 0;
  const RPS = 10;
  const toReal = (k, a0, a1, a2, a3, a4, a5, a6, a7) => { if (!on()) { real[k](a0, a1, a2, a3, a4, a5, a6, a7); return; } const o = rpN * RPS; rp[o] = k; rp[o + 1] = m; rp[o + 2] = a0; rp[o + 3] = a1; rp[o + 4] = a2; rp[o + 5] = a3; rp[o + 6] = a4; rp[o + 7] = a5; rp[o + 8] = a6; rp[o + 9] = a7; rpN++; };
  const flushRealPath = () => {
    if (!rpN) return;
    real.beginPath();
    for (let i = 0; i < rpN; i++) { const o = i * RPS, om = rp[o + 1], k = rp[o]; real.setTransform(om[0], om[1], om[2], om[3], om[4], om[5]); if (k === 'closePath') real.closePath(); else if (k === 'moveTo' || k === 'lineTo') real[k](rp[o + 2], rp[o + 3]); else if (k === 'quadraticCurveTo' || k === 'rect') real[k](rp[o + 2], rp[o + 3], rp[o + 4], rp[o + 5]); else if (k === 'arc') real.arc(rp[o + 2], rp[o + 3], rp[o + 4], rp[o + 5], rp[o + 6], rp[o + 7]); else real[k](rp[o + 2], rp[o + 3], rp[o + 4], rp[o + 5], rp[o + 6], rp[o + 7], rp[o + 8], rp[o + 9]); }
    real.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
    rpN = 0;
  };
  sh.beginPath = () => { path = []; lines = []; cur = null; complex = false; rpN = 0; if (!on()) real.beginPath(); };
  sh.moveTo = (x, y) => { start(dev(x, y)); toReal('moveTo', x, y); }; // a bare moveTo draws nothing: only what follows it can make the path complex
  sh.lineTo = (x, y) => { const p = dev(x, y); if (cur) cur.push(p); else start(p); complex = true; toReal('lineTo', x, y); };
  sh.closePath = () => { if (cur && cur.length > 1) { cur.closed = true; start(cur[0]); } toReal('closePath'); };
  const curve = (pts, n) => { if (!cur) { start(pts[0]); } const p0 = cur[cur.length - 1]; for (let i = 1; i <= n; i++) { const t = i / n, u = 1 - t; if (pts.length === 2) { const [c, e] = pts; cur.push([u * u * p0[0] + 2 * u * t * c[0] + t * t * e[0], u * u * p0[1] + 2 * u * t * c[1] + t * t * e[1]]); } else { const [c1, c2, e] = pts; cur.push([u * u * u * p0[0] + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t * t * t * e[0], u * u * u * p0[1] + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t * t * t * e[1]]); } } };
  sh.quadraticCurveTo = (cx, cy, x, y) => { complex = true; curve([dev(cx, cy), dev(x, y)], 6); toReal('quadraticCurveTo', cx, cy, x, y); };
  sh.bezierCurveTo = (a1, b1, a2, b2, x, y) => { complex = true; curve([dev(a1, b1), dev(a2, b2), dev(x, y)], 8); toReal('bezierCurveTo', a1, b1, a2, b2, x, y); };
  sh.rect = (x, y, w, h) => { complex = true; start(dev(x, y)); cur.push(dev(x + w, y), dev(x + w, y + h), dev(x, y + h)); cur.closed = true; start(cur[0]); toReal('rect', x, y, w, h); };
  for (const k of ['roundRect', 'arcTo']) if (typeof real[k] === 'function') sh[k] = (a0, a1, a2, a3, a4, a5) => { complex = true; lines.bad = true; toReal(k, a0, a1, a2, a3, a4, a5); };
  const FULL = Math.PI * 2 - 1e-3;
  const arcPts = (x, y, rx, ry, rot, a0, a1, ccw) => {
    let span = a1 - a0;
    if (Math.abs(span) >= FULL) span = ccw ? -Math.PI * 2 : Math.PI * 2;
    else if (!ccw && span < 0) span += Math.PI * 2 * Math.ceil(-span / (Math.PI * 2));
    else if (ccw && span > 0) span -= Math.PI * 2 * Math.ceil(span / (Math.PI * 2));
    const n = Math.max(8, Math.min(48, Math.ceil(Math.max(rx, ry) * scaleOf() * Math.abs(span) / 6))), cs = Math.cos(rot), sn = Math.sin(rot);
    for (let i = 0; i <= n; i++) { const t = a0 + span * i / n, ex = Math.cos(t) * rx, ey = Math.sin(t) * ry, p = dev(x + ex * cs - ey * sn, y + ex * sn + ey * cs); if (cur) cur.push(p); else start(p); }
    if (Math.abs(a1 - a0) >= FULL) { cur.closed = true; start(cur[cur.length - 1]); }
  };
  /* full ellipses are kept as parameters; their outline is only sampled when a stroke or a polygon fill needs it
     (segment 3: hundreds of contact-shadow ellipses per frame are drawn as discs without building point arrays) */
  const ell = (x, y, rx, ry, rot, a0, a1, ccw) => {
    if (Math.abs(a1 - a0) >= FULL) { path.push([x, y, rx, ry, rot, m]); cur = null; if (rx > 0 && ry > 0) lines.push({ lazy: [x, y, rx, ry, rot, a0, a1, ccw, m] }); }
    else { complex = true; if (rx > 0 && ry > 0) arcPts(x, y, rx, ry, rot, a0, a1, ccw); }
  };
  const materialize = () => {
    let any = false; for (const l of lines) if (l.lazy) { any = true; break; }
    if (!any) return;
    const old = lines, bad = old.bad, savedM = m, savedCur = cur;
    lines = []; if (bad) lines.bad = bad;
    for (const l of old) { if (l.lazy) { const [x, y, rx, ry, rot, a0, a1, ccw, lm] = l.lazy; m = lm; cur = null; arcPts(x, y, rx, ry, rot, a0, a1, ccw); } else lines.push(l); }
    m = savedM; cur = savedCur;
  };
  sh.ellipse = (x, y, rx, ry, rot, a0, a1, ccw) => { ell(x, y, rx, ry, rot || 0, a0, a1, ccw); toReal('ellipse', x, y, rx, ry, rot, a0, a1, ccw); };
  sh.arc = (x, y, r, a0, a1, ccw) => { ell(x, y, r, r, 0, a0, a1, ccw); toReal('arc', x, y, r, a0, a1, ccw); };
  /* P6 segment 3: a recorded Path2D (installRecordingPath2D, WebGL mode) is replayed into the shim's own path tracking
     without touching the real context's path, then filled like a normal path (unit contact shadows: hundreds of ellipses) */
  const PATHSTUB = { beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, quadraticCurveTo() {}, bezierCurveTo() {}, rect() {}, ellipse() {}, arc() {} };
  const withPath2D = (p, fn) => {
    const saved = [path, lines, cur, complex], R0 = real;
    real = PATHSTUB;
    try { path = []; lines = []; cur = null; complex = false; for (const [k, args] of p.__ops) sh[k](...args); } finally { real = R0; }
    try { return fn(); } finally { [path, lines, cur, complex] = saved; }
  };
  sh.fill = (...a) => {
    if (a.length && a[0] && a[0].__ops && on()) {
      const rule = a[1];
      if (withPath2D(a[0], () => gpuFill(rule === undefined ? [] : [rule]))) return;
    } else if (gpuFill(a)) return;
    if (on()) R.forwarded(a.length ? 'fill:path2d' : complex ? 'fill:path' : typeof real.fillStyle !== 'string' ? 'fill:gradient' : 'fill:other');
    if (!(a[0] && typeof a[0] === 'object')) flushRealPath();
    real.fill(...a);
  };
  const gpuFill = (a) => {
    if (!a.length && on() && !complex && path.length && plain() && noFilter()) {
      const b = blend(), c = parseColor(real.fillStyle, colors);
      if (b >= 0 && c) {
        const saved = m;
        for (const [x, y, rx, ry, rot, pm] of path) {
          m = pm;
          if (rot) { mul(1, 0, 0, 1, x, y); const cs = Math.cos(rot), sn = Math.sin(rot); mul(cs, sn, -sn, cs, 0, 0); R.solid(-rx, -ry, rx, ry, m, c, real.globalAlpha, true, b === 1); }
          else R.solid(x - rx, y - ry, x + rx, y + ry, m, c, real.globalAlpha, true, b === 1);
        }
        m = saved;
        return true;
      }
    }
    // P6 segment 2: polygon paths (lines, curves, partial arcs, rects) are ear-clipped into triangles, one per subpath
    if ((!a.length || a[0] === 'nonzero' || a[0] === 'evenodd') && on() && complex && !lines.bad && plain() && noFilter()) {
      materialize();
      const b = blend(), c = parseColor(real.fillStyle, colors);
      let pts = 0; for (const l of lines) pts += l.length;
      if (b >= 0 && c && pts <= 2048) { const al = real.globalAlpha; for (const l of lines) if (l.length >= 3) (l.length > 96 ? fanOrClip : earClip)(l, (p, q, r) => R.tri(p, q, r, c, al, b === 1)); return true; } // segment 3: big outlines too (convex ones as a fan, others ear-clipped with a grid-free O(n^2) bound of 2048 points)
    }
    return false;
  };
  /* dashed strokes: the dash pattern (local units, scaled to device pixels) walks along each polyline, continuing across
     its vertices like Canvas 2D does; lineDashOffset shifts the start */
  const dashSegment = (w, c, al, add) => {
    const k = scaleOf(), pat = dash.map((v) => Math.max(0, v) * k), total = pat.reduce((x, y) => x + y, 0) || 1;
    let pos = ((real.lineDashOffset * k) % total + total) % total, idx = 0;
    while (pos >= pat[idx]) { pos -= pat[idx]; idx = (idx + 1) % pat.length; }
    let left = pat[idx] - pos;
    return (p, q) => {
      const dx = q[0] - p[0], dy = q[1] - p[1], len = Math.hypot(dx, dy); let t = 0;
      while (t < len) {
        const step = Math.min(left, len - t);
        if (idx % 2 === 0 && step > 0) R.segment([p[0] + dx * t / len, p[1] + dy * t / len], [p[0] + dx * (t + step) / len, p[1] + dy * (t + step) / len], w, c, al, add);
        t += step; left -= step;
        if (left <= 1e-6) { idx = (idx + 1) % pat.length; left = pat[idx] || total; }
      }
    };
  };
  sh.stroke = (...a) => {
    if (a.length && a[0] && a[0].__ops && on()) { if (withPath2D(a[0], () => gpuStroke())) return; }
    else if (!a.length && gpuStroke()) return;
    if (on()) R.forwarded(a.length ? 'stroke:path2d' : typeof real.strokeStyle !== 'string' ? 'stroke:gradient' : 'stroke:other');
    if (!(a[0] && typeof a[0] === 'object')) flushRealPath();
    real.stroke(...a);
  };
  const gpuStroke = () => {
    if (on() && !lines.bad && plain() && noFilter()) {
      materialize();
      const b = blend(), ss = real.strokeStyle, c = parseColor(ss, colors);
      if (b >= 0 && !c && typeof ss !== 'string' && !dashed) { let w = real.lineWidth * scaleOf(), al = real.globalAlpha; if (w < 1) { al *= w; w = 1; } if (gradientStroke(ss, w, al, b === 1)) return true; }
      if (b >= 0 && c) {
        let w = real.lineWidth * scaleOf(), al = real.globalAlpha;
        if (w < 1) { al *= w; w = 1; }
        const seg = dashed ? dashSegment(w, c, al, b === 1) : (p, q) => R.segment(p, q, w, c, al, b === 1);
        for (const l of lines) { const n = l.length; for (let i = 1; i < n; i++) seg(l[i - 1], l[i]); if (l.closed && n > 2) seg(l[n - 1], l[0]); }
        return true;
      }
    }
    return false;
  };
  /* P6 segment 2: text. Each distinct (font, colour, outline, shadow, size bucket, string) is painted once on the scratch
     canvas into an atlas cell and drawn as a quad, in order with the sprites (labels are no longer forced on top). */
  const textCells = { owner: {} }, metrics = new Map(); let textKeys = 0;
  const text = (stroke, str, x, y, maxW) => {
    if (maxW !== undefined || !on() || !plain() || !noFilter() || blend() !== 0) return false;
    const style = stroke ? real.strokeStyle : real.fillStyle;
    if (typeof style !== 'string') return false;
    str = String(str); if (!str) return true;
    const sb = Math.max(0.5, Math.min(4, Math.round(scaleOf() * 4) / 4)), font = real.font, lw = stroke ? real.lineWidth : 0;
    const sc = real.shadowColor, sbl = real.shadowBlur, sx = real.shadowOffsetX, sy = real.shadowOffsetY, shadow = sbl > 0 || sx || sy ? sc + ',' + sbl + ',' + sx + ',' + sy : '';
    const key = (stroke ? 's' : 'f') + '|' + font + '|' + style + '|' + lw + '|' + (stroke ? real.lineJoin : '') + '|' + shadow + '|' + sb + '|' + str;
    const mk = font + '\n' + str; let met = metrics.get(mk);
    if (!met) { const g0 = R.scratchContext(); g0.font = font; const mt = g0.measureText(str); met = [mt.fontBoundingBoxAscent ?? mt.actualBoundingBoxAscent ?? 10, mt.fontBoundingBoxDescent ?? mt.actualBoundingBoxDescent ?? 3, mt.width]; if (metrics.size > 4000) metrics.clear(); metrics.set(mk, met); }
    const [asc, desc, wd] = met;
    const pad = 2 + lw / 2 + (shadow ? sbl + Math.max(Math.abs(sx), Math.abs(sy)) : 0);
    const W = Math.ceil((wd + pad * 2) * sb), H = Math.ceil((asc + desc + pad * 2) * sb);
    if (W > 1024 || H > 512) return false;
    if (++textKeys > 3000) { textCells.owner = {}; textKeys = 0; }
    const c = R.impostor(textCells.owner, key, W, H, (g) => {
      g.setTransform(sb, 0, 0, sb, 0, 0); g.font = font; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
      if (shadow) { g.shadowColor = sc; g.shadowBlur = sbl * sb; g.shadowOffsetX = sx * sb; g.shadowOffsetY = sy * sb; }
      if (stroke) { g.strokeStyle = style; g.lineWidth = lw; g.lineJoin = real.lineJoin; g.miterLimit = real.miterLimit; g.strokeText(str, pad, pad + asc); }
      else { g.fillStyle = style; g.fillText(str, pad, pad + asc); }
    });
    const al = real.textAlign, bl = real.textBaseline, rtl = real.direction === 'rtl';
    const ax = al === 'center' ? -wd / 2 : al === 'right' || (al === 'end' && !rtl) || (al === 'start' && rtl) ? -wd : 0;
    const by = bl === 'top' || bl === 'hanging' ? asc : bl === 'middle' ? (asc - desc) / 2 : bl === 'bottom' || bl === 'ideographic' ? -desc : 0;
    R.cell(c, x + ax - pad, y + by - asc - pad, W / sb, H / sb, m, real.globalAlpha);
    return true;
  };
  sh.fillText = (str, x, y, maxW) => { if (text(false, str, x, y, maxW)) return; if (on()) R.forwarded('fillText'); maxW === undefined ? real.fillText(str, x, y) : real.fillText(str, x, y, maxW); };
  sh.strokeText = (str, x, y, maxW) => { if (text(true, str, x, y, maxW)) return; if (on()) R.forwarded('strokeText'); maxW === undefined ? real.strokeText(str, x, y) : real.strokeText(str, x, y, maxW); };
  sh.strokeRect = (x, y, w, h) => { sh.beginPath(); sh.rect(x, y, w, h); sh.stroke(); };
  sh.putImageData = (...a) => { if (on()) R.forwarded('putImageData'); real.putImageData(...a); };
  Object.defineProperty(sh, 'canvas', { get: () => real.canvas });
  sh.__sprite = true;
  for (const k of ['isPointInPath', 'isPointInStroke']) if (typeof real[k] === 'function') sh[k] = (...a) => { if (!(a[0] && typeof a[0] === 'object')) flushRealPath(); return real[k](...a); };
  sh.__matrix = () => m;
  /* P6 segment 3: paint one entity on another 2D context (the scratch canvas) through the same calls: every operation goes
     straight to that context (pass-through); the shim's own matrix/path/dash state is restored afterwards. */
  let redirected = false;
  sh.__paintOn = (g, fn) => {
    const saved = [real, m, stack.slice(), clipDepth, path, lines, cur, complex, dashed, dash, dashStack.slice()], savedRp = rp, savedRpN = rpN; rp = []; rpN = 0;
    real = g; redirected = true; m = [1, 0, 0, 1, 0, 0]; stack.length = 0; clipDepth = -1;
    try { fn(); } finally { [real, m] = saved; stack.length = 0; stack.push(...saved[2]); [, , , clipDepth, path, lines, cur, complex, dashed, dash] = saved; dashStack.length = 0; dashStack.push(...saved[10]); rp = savedRp; rpN = savedRpN; redirected = false; }
  };
  return sh;
}
