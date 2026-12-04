/* P6 renderer selection + the page-facing API (window.KingdomCore.render).
   Mode: ?renderer=webgl | canvas2d, else the stored chat switch "显卡渲染" (default WebGL; localStorage 'kingdom-renderer' = 'canvas2d' turns it off),
   else Canvas 2D (the default does not change during P6's first segment).
   attach(canvas) returns the context expansion.js draws with: the real 2D context (Canvas 2D mode, zero overhead) or the
   sprite shim (WebGL mode, src/render/webgl.js). A WebGL start failure, context loss without restore or a GL error keeps
   the game on Canvas 2D; the shim then forwards every call, so the battlefield is never left blank.
   lod(): far-zoom unit impostors (one atlas cell per kind/team/facing/cargo, drawn as a single quad) in WebGL mode. */
import { createRenderRegistry, LAYERS } from './registry.js';
import { createSpriteRenderer, createSpriteContext, installRecordingPath2D } from './webgl.js';

export const LOD_ZOOM = 0.72; // below this camera zoom ordinary units are drawn as cached impostors (WebGL mode only)

export function rendererPreference(q, stored) {
  if (q === 'webgl' || q === 'canvas2d') return q;
  return stored === 'canvas2d' ? 'canvas2d' : 'webgl';
}

export function createRender(root, query) {
  let stored = null; try { stored = root.localStorage?.getItem('kingdom-renderer') ?? null; } catch { /* default */ }
  const wanted = rendererPreference(query.get('renderer'), stored);
  const registry = createRenderRegistry();
  let R = null, real = null, ctx = null, reason = null;
  const api = {
    LAYERS, LOD_ZOOM, registry, wanted,
    get mode() { return R && R.active ? 'webgl' : 'canvas2d'; },
    get reason() { return reason || R?.status.reason || null; },
    get renderer() { return R; },
    attach(canvas) {
      real = canvas.getContext('2d');
      if (wanted !== 'webgl') return (ctx = real);
      try {
        R = createSpriteRenderer(root, canvas, { webgl1: query.get('webgl') === '1', preserve: query.has('renderShots'), nullDraw: query.has('perf') && query.get('glnull') === '1', onFallback: (r) => { reason = r; try { root.KingdomArt?.canvasBudget?.setLimit?.('canvas2d'); } catch { /* ignore */ } try { root.console?.warn?.('renderer fallback to Canvas 2D:', r); } catch { /* ignore */ } } });
        installRecordingPath2D(root);
        return (ctx = createSpriteContext(real, R));
      } catch (e) {
        try { R?.destroy(); } catch { /* ignore */ }
        R = null;
        reason = 'WebGL start failed: ' + (e?.message || e);
        try { root.KingdomArt?.canvasBudget?.setLimit?.('canvas2d'); } catch { /* ignore */ }
        try { root.console?.warn?.(reason); } catch { /* ignore */ }
        return (ctx = real);
      }
    },
    /* expansion.js frame hooks (no-ops in Canvas 2D mode) */
    begin() { return R ? R.begin() : false; },
    end() { if (R) R.end(); },
    get lodActive() { return !!R && R.active; },
    /* far zoom: draw an idle impostor of u (picture made once with the full art chain) instead of the animated chain */
    impostor(A, u, time) {
      if (!R || !R.active) return false;
      const F = root.KingdomDirection, dir = (F?.resolve?.(u)) || (u.facing < 0 ? 'left' : 'right');
      const key = u.kind + '|' + u.team + '|' + dir + '|' + (u.cargo ? (u.cargo.resource || u.cargo.type || 1) : '') + '|' + (u.embarkedOn ? 1 : 0) + '|' + artEpoch(A); // re-made when more art finished decoding (attack/direction atlases load per unit type) and every ~2 s
      const owner = impostorOwner(u.kind);
      const S = 0.75, W = 160, H = 160, AX = 80, AY = 128; // picture scale and the ground anchor inside the cell
      try {
        const c = R.impostor(owner, key, W, H, (g) => {
          // the unit object itself (art wrappers key caches and poses on it), placed by the transform; no hit flash baked in
          g.setTransform(S, 0, 0, S, AX - u.x * S, AY - u.y * S);
          const flash = u.flash; u.flash = 0;
          try { A.unit(g, u, time, false); } finally { u.flash = flash; }
          g.setTransform(1, 0, 0, 1, 0, 0);
        });
        ctx.save(); ctx.translate(u.x, u.y);
        const m = ctx.__matrix ? ctx.__matrix() : null;
        ctx.restore();
        if (!m) return false;
        R.cell(c, -AX / S, -AY / S, W / S, H / S, m, real.globalAlpha);
        return true;
      } catch (e) { return false; }
    },
    /* P6 segment 2: data-driven entity drawing. The first time an entity (or a whole pass) is drawn with a given visual
       key, the quads the art chain emits are recorded as data; while the key is unchanged and the record is younger than
       maxAgeMs, the record is replayed (moved with the camera and the entity's interpolated position) and the ~25-layer
       art chain is not run at all. Records containing anything the GPU path cannot draw are not kept. */
    /* bounds(): world rectangle {x, y, w, h} that contains everything draw() paints. When given and the recording turns
       out to contain operations the GPU path cannot draw (clip + pattern ore textures, Path2D ...), the entity is painted
       once on the scratch canvas through the same art code and kept as one atlas picture (P6 segment 3), so those
       operations stop reaching the 2D overlay; such pictures live 8x longer (static rocks, buildings). */
    cached(id, key, x, y, maxAgeMs, draw, bounds) {
      if (!R || !R.active || R.recording || !ctx.__matrix) return draw();
      const C = ctx.__matrix(), now = root.performance.now(), al = real.globalAlpha, r = recs.get(id);
      if (r && r.raster && r.key === key && now - r.at < maxAgeMs * 8 && r.cell.page.gen === r.cell.gen) {
        R.cell(r.cell, x + r.bx, y + r.by, r.w, r.h, C, al); cache.hits++; cache.rasterHits++; return;
      }
      if (r && !r.raster && r.key === key && r.alpha === al && now - r.at < maxAgeMs) {
        const [a, b, c, d, e, f] = r.inv, tx = x - r.x, ty = y - r.y, i4 = e + tx, i5 = f + ty;
        const M = [C[0] * a + C[2] * b, C[1] * a + C[3] * b, C[0] * c + C[2] * d, C[1] * c + C[3] * d, C[0] * i4 + C[2] * i5 + C[4], C[1] * i4 + C[3] * i5 + C[5]];
        if (R.replay(r.list, M)) { cache.hits++; return; }
      }
      R.beginRecord();
      try { draw(); } finally {
        const o = R.endRecord(), det = C[0] * C[3] - C[1] * C[2];
        if (!o.impure && o.list.length && Math.abs(det) > 1e-9) recs.set(id, { key, alpha: al, at: now, x, y, list: o.list, inv: [C[3] / det, -C[1] / det, -C[2] / det, C[0] / det, (C[2] * C[5] - C[3] * C[4]) / det, (C[1] * C[4] - C[0] * C[5]) / det] });
        else if (o.impure && bounds && Math.abs(det) > 1e-9) {
          cache.impure++;
          const b = bounds(), sb = Math.max(0.5, Math.min(3, Math.round(Math.sqrt(Math.abs(det)) * 4) / 4)), W = Math.ceil(b.w * sb), H = Math.ceil(b.h * sb);
          if (W > 0 && H > 0 && W <= 1024 && H <= 1024) {
            const cell = R.impostor(rasterOwner, id + '|' + key + '|' + sb, W, H, (g) => { g.setTransform(sb, 0, 0, sb, -b.x * sb, -b.y * sb); ctx.__paintOn(g, draw); });
            recs.set(id, { key, at: now, raster: true, cell, bx: b.x - x, by: b.y - y, w: b.w, h: b.h });
            cache.rasters++;
          } else recs.delete(id);
        }
        else { recs.delete(id); if (o.impure) cache.impure++; }
        cache.misses++;
        if (++cache.sinceSweep > 4000) { cache.sinceSweep = 0; for (const [k, v] of recs) if (now - v.at > 5000) recs.delete(k); }
      }
    },
    cacheStats() { return { ...cache, records: recs.size }; },
    memory() { return R ? R.memory() : null; },
    stats() { return R ? { ...R.stats, status: { ...R.status }, memory: R.memory() } : { status: { mode: 'canvas2d', reason } }; },
  };
  const owners = new Map(), recs = new Map(), cache = { hits: 0, misses: 0, impure: 0, rasters: 0, rasterHits: 0, sinceSweep: 0 }, rasterOwner = {};
  let artStamp = -1, artAt = 0, artSeq = 0;
  function artEpoch(A) {
    const n = (A.attackStatus?.()?.loaded?.length | 0) + (A.loaded ? 1 : 0);
    if (n !== artStamp || R.frame - artAt > 120) { artStamp = n; artAt = R.frame; artSeq++; }
    return artSeq;
  }
  function impostorOwner(kind) { let o = owners.get(kind); if (!o) { o = { kind }; owners.set(kind, o); } return o; }
  return api;
}
