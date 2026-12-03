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
    pages: opts.pages ?? (lowMem ? 2 : touch ? 4 : 8),
    standaloneBytes: opts.standaloneBytes ?? (lowMem ? 40 : touch ? 72 : 160) * 1048576,
  };
  const status = { mode: 'webgl', version, reason: null, losses: 0, lost: false };
  const stats = { frames: 0, drawCalls: 0, quads: 0, forwarded: 0, uploads: 0, uploadBytes: 0, pageEvictions: 0, standaloneEvictions: 0, lastFrame: null };
  let prog, vbo, ibo, loc, pages = [], standalone = new Map(), cells = new WeakMap(), dead = false;
  let verts = new Float32Array(MAXQ * 4 * FLOATS), nq = 0, slots = [], blendAdd = false, frame = 0, pageSize = PAGE, maxTex = 4096;
  let frameDraws = 0, frameQuads = 0, frameForwarded = 0, restoreTimer = null;
  const scratch = doc.createElement('canvas'); scratch.width = scratch.height = 1;
  const sg = scratch.getContext('2d');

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
    pages = []; standalone = new Map(); cells = new WeakMap(); slots = []; nq = 0;
    newPage(); // page 0 also holds the white texel and the soft disc
    const p0 = pages[0];
    scratch.width = 2; scratch.height = 2; sg.fillStyle = '#fff'; sg.fillRect(0, 0, 2, 2); upload(p0, 0, 0, scratch, 2, 2);
    scratch.width = 64; scratch.height = 64; const g = sg.createRadialGradient(32, 32, 0, 32, 32, 32); g.addColorStop(0, '#fff'); g.addColorStop(.94, '#fff'); g.addColorStop(1, 'rgba(255,255,255,0)'); sg.fillStyle = g; sg.fillRect(0, 0, 64, 64); upload(p0, 4, 0, scratch, 64, 64);
    scratch.width = scratch.height = 1;
    p0.x = 72; p0.shelfH = 64;
  }
  function newPage() {
    const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, pageSize, pageSize, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const p = { tex, x: 0, y: 0, shelfH: 0, used: frame, gen: 0, w: pageSize, h: pageSize, index: pages.length };
    pages.push(p); slots.length = 0; // binding changed under the slot table
    return p;
  }
  function upload(target, x, y, src, w, h) {
    gl.bindTexture(gl.TEXTURE_2D, target.tex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, gl.RGBA, gl.UNSIGNED_BYTE, src);
    stats.uploads++; stats.uploadBytes += w * h * 4; slots.length = 0;
  }
  function resetPage(p) { p.x = 0; p.y = 0; p.shelfH = 0; p.gen++; stats.pageEvictions++; if (p.index === 0) { p.x = 72; p.shelfH = 64; } }
  function place(w, h) {
    const W = w + 2, H = h + 2;
    for (const p of pages) {
      if (p.x + W > p.w) { p.y += p.shelfH; p.x = 0; p.shelfH = 0; }
      if (p.y + H <= p.h && p.x + W <= p.w) { const at = { page: p, x: p.x + 1, y: p.y + 1 }; p.x += W; if (H > p.shelfH) p.shelfH = H; return at; }
    }
    let p;
    if (pages.length < budget.pages) p = newPage();
    else { flush(); p = pages.slice().sort((a, b) => a.used - b.used)[0]; resetPage(p); }
    const at = { page: p, x: p.x + 1, y: p.y + 1 }; p.x += W; if (H > p.shelfH) p.shelfH = H;
    return at;
  }
  /* atlas cell for img[sx,sy,sw,sh] (integer rect), re-uploaded when the source canvas changed */
  function cellFor(img, sx, sy, sw, sh, keyExtra) {
    let m = cells.get(img); if (!m) { m = new Map(); cells.set(img, m); }
    const key = keyExtra || (sx + ',' + sy + ',' + sw + ',' + sh), ver = versionOf(img);
    let c = m.get(key);
    if (c && c.page.gen === c.gen && c.ver === ver) { c.page.used = frame; return c; }
    const at = c && c.page.gen === c.gen && c.w === sw && c.h === sh ? c : place(sw, sh);
    scratch.width = sw; scratch.height = sh; sg.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
    flushIfSlotted(at.page); upload(at.page, at.x, at.y, scratch, sw, sh);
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
    if (e && e.ver === ver && e.W === W && e.H === H) { e.used = frame; return e; }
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
      tiles.push({ tex, x, y, w, h, page: { tex, used: frame, w, h } });
    }
    scratch.width = scratch.height = 1; slots.length = 0;
    e = { tiles, ver, W, H, used: frame, bytes: W * H * 4 };
    standalone.set(img, e);
    let total = 0; for (const v of standalone.values()) total += v.bytes;
    if (total > budget.standaloneBytes) for (const [k, v] of [...standalone].sort((a, b) => a[1].used - b[1].used)) { if (total <= budget.standaloneBytes || v === e) break; total -= v.bytes; dropStandalone(k, v); stats.standaloneEvictions++; }
    return e;
  }
  function dropStandalone(k, e) { for (const t of e.tiles) gl.deleteTexture(t.tex); standalone.delete(k); slots.length = 0; }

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
  }
  function flush() {
    if (!nq || dead || status.lost) { nq = 0; return; }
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
    forwarded() { frameForwarded++; },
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
    /* a picture made once by `paint(g)` on the scratch canvas (w x h) and kept in the atlas under (owner, key) */
    impostor(owner, key, w, h, paint) {
      let m = cells.get(owner); if (!m) { m = new Map(); cells.set(owner, m); }
      let c = m.get(key);
      if (c && c.page.gen === c.gen) { c.page.used = frame; return c; }
      const at = place(w, h);
      scratch.width = w; scratch.height = h; paint(sg);
      flushIfSlotted(at.page); upload(at.page, at.x, at.y, scratch, w, h);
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
  const on = () => R.active;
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
  sh.clip = (...a) => { clipDepth = stack.length; real.clip(...a); };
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
    if (on()) R.forwarded();
    if (a5 !== undefined) real.drawImage(img, a1, a2, a3, a4, a5, a6, a7, a8);
    else if (a3 !== undefined) real.drawImage(img, a1, a2, a3, a4);
    else real.drawImage(img, a1, a2);
  };
  sh.fillRect = (x, y, w, h) => {
    if (on() && plain() && noFilter()) {
      const b = blend(), c = parseColor(real.fillStyle, colors);
      if (b >= 0 && c) { R.solid(x, y, x + w, y + h, m, c, real.globalAlpha, false, b === 1); return; }
    }
    if (on()) R.forwarded();
    real.fillRect(x, y, w, h);
  };
  sh.clearRect = (x, y, w, h) => {
    real.clearRect(x, y, w, h);
    // the frame starts with a full clear at the device transform (expansion.js draw): clear the GL canvas as well
    if (on() && x <= 0 && y <= 0 && m[1] === 0 && m[2] === 0 && x * m[0] + m[4] <= 0 && y * m[3] + m[5] <= 0 && (x + w) * m[0] + m[4] >= real.canvas.width && (y + h) * m[3] + m[5] >= real.canvas.height) R.clear(0, 0, 0);
  };
  sh.beginPath = () => { path = []; complex = false; real.beginPath(); };
  for (const k of ['moveTo', 'lineTo', 'closePath', 'rect', 'roundRect', 'quadraticCurveTo', 'bezierCurveTo', 'arcTo']) if (typeof real[k] === 'function') sh[k] = (...a) => { if (k !== 'closePath' || path.length !== 1) complex = true; real[k](...a); };
  const FULL = Math.PI * 2 - 1e-3;
  sh.ellipse = (x, y, rx, ry, rot, a0, a1, ccw) => { if (Math.abs(a1 - a0) >= FULL && !path.length) path.push([x, y, rx, ry, rot || 0]); else complex = true; real.ellipse(x, y, rx, ry, rot, a0, a1, ccw); };
  sh.arc = (x, y, r, a0, a1, ccw) => { if (Math.abs(a1 - a0) >= FULL && !path.length) path.push([x, y, r, r, 0]); else complex = true; real.arc(x, y, r, a0, a1, ccw); };
  sh.fill = (...a) => {
    if (!a.length && on() && !complex && path.length === 1 && plain() && noFilter()) {
      const b = blend(), c = parseColor(real.fillStyle, colors);
      if (b >= 0 && c) {
        const [x, y, rx, ry, rot] = path[0];
        if (rot) { const saved = m; mul(1, 0, 0, 1, x, y); const cs = Math.cos(rot), sn = Math.sin(rot); mul(cs, sn, -sn, cs, 0, 0); R.solid(-rx, -ry, rx, ry, m, c, real.globalAlpha, true, b === 1); m = saved; }
        else R.solid(x - rx, y - ry, x + rx, y + ry, m, c, real.globalAlpha, true, b === 1);
        return;
      }
    }
    if (on()) R.forwarded();
    real.fill(...a);
  };
  for (const k of ['stroke', 'fillText', 'strokeText', 'strokeRect', 'putImageData']) sh[k] = (...a) => { if (on()) R.forwarded(); real[k](...a); };
  Object.defineProperty(sh, 'canvas', { get: () => real.canvas });
  sh.__sprite = true;
  sh.__matrix = () => m;
  return sh;
}
