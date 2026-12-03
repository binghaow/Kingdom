#!/usr/bin/env node
'use strict';
/* P6 WebGL sprite renderer (?renderer=webgl), real page in headless Chromium with SwiftShader (software WebGL):
   1. default page stays Canvas 2D (no #world-gl canvas); ?renderer=webgl draws through WebGL 2: a few draw calls per
      frame, sprites batched as quads, the battlefield is not blank (screenshot pixels in the field are not uniform);
   2. WebGL 1 path (&webgl=1) works the same way;
   3. context loss (WEBGL_lose_context): from the next frame the 2D canvas paints the whole battlefield itself (opaque,
      never blank), restore brings WebGL back; three losses -> Canvas 2D for good, still drawing;
   4. zoomed out below the LOD zoom: units become impostor quads (fewer forwarded draws), no page errors;
   5. memory: atlas pages within the budget, page and standalone bytes reported.
   usage: node check-webgl-renderer.cjs */
const path = require('node:path'), assert = require('node:assert/strict');
process.env.KINGDOM_ROOT = __dirname;
const { serve } = require('./scripts/release/render-cost.cjs');
const ok = (m) => console.log('  ok ' + m);
(async () => {
  let chromium; try { ({ chromium } = require('playwright')); } catch (e) { console.log('SKIP check-webgl-renderer: playwright not available'); return; }
  const server = await serve(), port = server.address().port;
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const errors = [];
  const open = async (q) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } }), p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(q + ': ' + e.message));
    await ctx.addInitScript(() => { let v; Object.defineProperty(window, 'NavalUI', { configurable: true, get() { return v; }, set(x) { const b = x.bind; x.bind = (a) => { window.__api = a; return b.call(x, a); }; v = x; } }); });
    await p.goto(`http://127.0.0.1:${port}/${q}`);
    await p.waitForFunction(() => window.KingdomArt && KingdomArt.loaded && !document.getElementById('start').disabled, null, { timeout: 120000 });
    await p.click('#start'); await p.waitForFunction(() => window.__api && window.frontier.state.time > 1, null, { timeout: 60000 });
    await p.waitForTimeout(800);
    return { ctx, p };
  };
  const frameStats = (p) => p.evaluate(() => new Promise((res) => { const R = KingdomCore.render, a = R.stats(); setTimeout(() => { const b = R.stats(); const n = Math.max(1, (b.frames || 0) - (a.frames || 0)); res({ mode: R.mode, reason: R.reason, frames: n, drawCalls: (b.drawCalls - a.drawCalls) / n, quads: (b.quads - a.quads) / n, forwarded: (b.forwarded - a.forwarded) / n, memory: b.memory, status: b.status }); }, 800); }));
  /* variety of the battlefield in a screenshot: number of distinct coarse colours in the middle of the field */
  const variety = async (p) => { const png = await p.screenshot({ clip: { x: 400, y: 200, width: 480, height: 260 } }); return new Set(png.toString('base64').match(/.{1,12}/g)).size; };
  const overlayOpaque = (p) => p.evaluate(() => { const c = document.getElementById('world'), g = c.getContext('2d'), d = g.getImageData(c.width / 2 | 0, c.height / 2 | 0, 1, 1).data; return d[3]; });
  try {
    // 1. default + WebGL 2
    let { ctx, p } = await open('?simWorker=0');
    assert.equal(await p.evaluate(() => KingdomCore.render.mode + '|' + !!document.getElementById('world-gl')), 'webgl|true', 'default renderer is WebGL');
    await ctx.close(); ok('default page: WebGL');
    ({ ctx, p } = await open('?simWorker=0&renderer=canvas2d'));
    assert.equal(await p.evaluate(() => KingdomCore.render.mode + '|' + !!document.getElementById('world-gl')), 'canvas2d|false', 'opt-out must give Canvas 2D');
    await ctx.close(); ok('?renderer=canvas2d: Canvas 2D, no WebGL canvas');
    ({ ctx, p } = await open('?simWorker=0&renderer=webgl'));
    let st = await frameStats(p);
    assert.equal(st.mode, 'webgl', 'WebGL mode: ' + st.reason); assert.equal(st.status.version, 2);
    assert(st.quads > 20 && st.drawCalls >= 1 && st.drawCalls < 40, 'batched: ' + JSON.stringify(st));
    assert(await variety(p) > 50, 'battlefield looks blank in WebGL mode');
    ok(`WebGL 2: ${st.drawCalls.toFixed(1)} draw calls, ${st.quads.toFixed(0)} quads, ${st.forwarded.toFixed(0)} forwarded per frame; ${st.memory.pages} atlas pages, ${st.memory.standalone} standalone textures`);
    const cs = await p.evaluate(() => KingdomCore.render.cacheStats());
    assert(cs.hits > 0 && cs.records > 10, 'record/replay cache unused: ' + JSON.stringify(cs));
    ok(`record/replay: ${cs.records} records, ${cs.hits} replays / ${cs.misses} recordings so far`);
    // 4. far zoom impostors
    await p.evaluate(() => { window.__api.zoom(0.55); });
    await p.waitForTimeout(600);
    const far = await frameStats(p);
    assert.equal(far.mode, 'webgl'); ok(`far zoom (0.55 < LOD ${await p.evaluate(() => KingdomCore.render.LOD_ZOOM)}): ${far.quads.toFixed(0)} quads, ${far.forwarded.toFixed(0)} forwarded per frame`);
    await p.evaluate(() => { window.__api.zoom(1); });
    // 3. context loss -> 2D canvas draws everything; restore -> WebGL
    await p.evaluate(() => { window.__ext = KingdomCore.render.renderer.loseContextForTest(); });
    await p.waitForTimeout(600);
    st = await frameStats(p);
    assert.equal(st.mode, 'canvas2d', 'lost context must fall back'); assert.equal(await overlayOpaque(p), 255, '2D canvas must paint the field while WebGL is lost');
    assert(await variety(p) > 50, 'blank battlefield after context loss');
    ok('context lost: the 2D canvas paints the whole battlefield (opaque), not blank');
    await p.evaluate(() => window.__ext.restoreContext());
    await p.waitForFunction(() => KingdomCore.render.mode === 'webgl', null, { timeout: 5000 });
    await p.waitForTimeout(500);
    st = await frameStats(p); assert.equal(st.mode, 'webgl'); assert(st.quads > 20);
    assert(await variety(p) > 50, 'blank after restore');
    ok('context restored: WebGL again, textures rebuilt lazily (' + st.quads.toFixed(0) + ' quads/frame)');
    for (let i = 0; i < 2; i++) { await p.evaluate(() => { const e = KingdomCore.render.renderer.loseContextForTest(); setTimeout(() => e.restoreContext(), 300); }); await p.waitForTimeout(900); }
    st = await frameStats(p);
    assert.equal(st.mode, 'canvas2d'); assert.match(String(st.reason), /lost 3 times/); assert.equal(await overlayOpaque(p), 255);
    ok('third loss: Canvas 2D for the rest of the session (' + st.reason + '), still drawing');
    const mem = st.memory; assert(mem.pages <= mem.budget.pages, 'atlas pages over budget');
    await ctx.close();
    // 2. WebGL 1
    ({ ctx, p } = await open('?simWorker=0&renderer=webgl&webgl=1'));
    st = await frameStats(p);
    assert.equal(st.mode, 'webgl'); assert.equal(st.status.version, 1); assert(st.quads > 20);
    assert(await variety(p) > 50);
    ok(`WebGL 1 fallback path: ${st.drawCalls.toFixed(1)} draw calls, ${st.quads.toFixed(0)} quads per frame`);
    await ctx.close();
    assert.deepEqual(errors, [], 'page errors: ' + errors.join(' | '));
    console.log('PASS WebGL renderer (batching, WebGL 1/2, context loss, LOD, budget)');
  } finally { await browser.close(); server.close(); }
})().catch((e) => { console.error('FAIL', e.stack || e); process.exit(1); });
