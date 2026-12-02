#!/usr/bin/env node
'use strict';
/* P6 visual comparison: the SAME paused game state and camera rendered with ?renderer=canvas2d and ?renderer=webgl.
   1. page A (Canvas 2D, main-thread simulation) starts a game, builds a busy battle next to the town (same scene as the
      release-check render section: ~200 mixed units), runs 2 s, pauses and saves (localStorage, with the camera);
   2. both renderers load that save (paused) in fresh pages at 1280x720 and wait for every attack atlas to decode;
   3. full-page screenshots, plus a per-pixel diff over the battlefield (HUD regions excluded): share of pixels whose
      max channel difference exceeds 48, mean absolute difference, and the screen position of 20 units / buildings
      (from the camera, identical by construction: a check that both pages show the same frame).
   Shots: docs/p6/shots/{canvas2d,webgl,diff}-<scene>.png for the art director. headless Chromium with SwiftShader WebGL.
   usage: node scripts/render/compare.cjs [--out docs/p6/shots] [--zoom 1.1] [--scene battle|far] [--json out.json] */
const fs = require('node:fs'), path = require('node:path');
const ROOT = path.resolve(__dirname, '../..'); process.env.KINGDOM_ROOT = ROOT;
const { serve } = require(path.join(ROOT, 'scripts/release/render-cost.cjs'));
const argv = process.argv.slice(2), get = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const OUT = path.resolve(ROOT, get('out', 'docs/p6/shots')), SCENE = get('scene', 'battle'), ZOOM = +get('zoom', SCENE === 'far' ? 0.6 : 1.1);
const KINDS = ['infantry', 'archer', 'cavalry', 'musketeer', 'cannon', 'halberd', 'longbow', 'grenadier', 'villager'];
const SAVE = 'frontier-kingdom-v7';

async function run() {
  const { chromium } = require('playwright');
  const server = await serve(), port = server.address().port;
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const errors = [];
  const open = async (renderer, init) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } }), p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(renderer + ': ' + e.message));
    await ctx.addInitScript(() => { let v; Object.defineProperty(window, 'NavalUI', { configurable: true, get() { return v; }, set(x) { const b = x.bind; x.bind = (a) => { window.__api = a; return b.call(x, a); }; v = x; } }); });
    if (init) await ctx.addInitScript(([k, v]) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } }, init);
    await p.goto(`http://127.0.0.1:${port}/?simWorker=0&renderer=${renderer}&renderShots=1`);
    await p.waitForFunction(() => window.KingdomArt && KingdomArt.loaded && !document.getElementById('start').disabled, null, { timeout: 120000 });
    return { ctx, p };
  };
  try {
    // 1. the scene
    const A = await open('canvas2d');
    await A.p.click('#start'); await A.p.waitForFunction(() => window.__api && window.frontier.state.time > 0.3, null, { timeout: 60000 }); await A.p.waitForTimeout(500);
    await A.p.evaluate(({ kinds }) => {
      const sim = window.__api.getSim(), s = sim.s; sim.ai = () => {}; sim.raids = () => {};
      const base = s.buildings.find((b) => b.team === 0 && b.kind === 'town'), cx = base.x + 260, cy = base.y + 120;
      for (let i = 0; i < 100; i++) { const row = Math.floor(i / 10), col = i % 10; for (const [team, dir] of [[0, -1], [1, 1]]) { const u = sim.add(kinds[(i + (team ? 3 : 0)) % kinds.length], team, cx + dir * (120 + row * 26), cy - 170 + col * 38 + ((row & 1) * 10)); u.hp = u.maxhp = 6000; } }
      const a = s.units.filter((u) => u.team === 0 && u.kind !== 'villager'), b = s.units.filter((u) => u.team === 1);
      sim.order(a, { type: 'advance', x: cx + 200, y: cy }); sim.order(b, { type: 'advance', x: cx - 200, y: cy }); sim.grid = null;
      window.__cmpCenter = { x: cx, y: cy };
    }, { kinds: KINDS });
    await A.p.waitForTimeout(2500);
    const saved = await A.p.evaluate((z) => { document.getElementById('pause').click(); const c = window.__cmpCenter; window.__api.zoom(z); window.__api.focusPoint(c); return window.frontier.camera; }, ZOOM);
    await A.p.waitForTimeout(300);
    await A.p.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    const text = await A.p.evaluate((k) => localStorage.getItem(k), SAVE);
    await A.ctx.close();
    if (!text || !saved) throw new Error('no save from the scene page');
    // 2. both renderers load the same save
    const shots = {}, info = {};
    fs.mkdirSync(OUT, { recursive: true });
    for (const r of ['canvas2d', 'webgl']) {
      const B = await open(r, [SAVE, text]);
      await B.p.evaluate(() => { KingdomSim.Sim.prototype.tick = function () {}; }); // frozen: both pages draw the saved state
      await B.p.click('#start');
      await B.p.waitForFunction(() => window.frontier && window.frontier.state.units.length > 150, null, { timeout: 60000 });
      await B.p.waitForFunction(() => !(KingdomArt.attackStatus?.().pending > 0), null, { timeout: 120000, polling: 250 }).catch(() => {});
      await B.p.evaluate(() => { const d = document.getElementById('pause-screen'); if (d) d.hidden = true; });
      await B.p.waitForTimeout(1500);
      // freeze idle animation time so both pages draw the same animation phase
      await B.p.evaluate(() => { const A = window.KingdomArt; Object.defineProperty(A, 'renderTime', { get: () => 100, set() {}, configurable: true }); });
      await B.p.waitForTimeout(600);
      const file = path.join(OUT, `${r}-${SCENE}.png`);
      shots[r] = await B.p.screenshot({ path: file });
      info[r] = await B.p.evaluate(() => {
        const s = window.frontier.state, c = document.getElementById('world'), rect = c.getBoundingClientRect(), cam = window.frontier.camera;
        const pts = [...s.buildings.slice(0, 5), ...s.units.filter((u) => u.hp > 0).slice(0, 15)].map((e) => [e.id, Math.round(rect.left + (e.x - cam.x) * cam.z + rect.width / 2), Math.round(rect.top + (e.y - cam.y) * cam.z + rect.height / 2)]);
        return { mode: KingdomCore.render.mode, reason: KingdomCore.render.reason, stats: KingdomCore.render.stats().lastFrame || null, camera: { ...cam }, units: s.units.length, time: s.time, pts };
      });
      await B.ctx.close();
    }
    // 3. pixel diff in a blank page (battlefield only: below the top bar, above the command panel, right of the minimap column)
    const P = await (await browser.newContext()).newPage();
    const diff = await P.evaluate(async ({ a, b }) => {
      const load = (d) => new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.src = 'data:image/png;base64,' + d; });
      const [ia, ib] = await Promise.all([load(a), load(b)]), w = ia.width, h = ia.height;
      const ca = document.createElement('canvas'); ca.width = w; ca.height = h; const ga = ca.getContext('2d'); ga.drawImage(ia, 0, 0); const da = ga.getImageData(0, 0, w, h).data;
      const cb = document.createElement('canvas'); cb.width = w; cb.height = h; const gb = cb.getContext('2d'); gb.drawImage(ib, 0, 0); const db = gb.getImageData(0, 0, w, h).data;
      const out = gb.createImageData(w, h); let n = 0, big = 0, sum = 0;
      const x0 = 220, x1 = w - 60, y0 = 70, y1 = h - 160;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4, d = Math.max(Math.abs(da[i] - db[i]), Math.abs(da[i + 1] - db[i + 1]), Math.abs(da[i + 2] - db[i + 2]));
        const g = (da[i] + da[i + 1] + da[i + 2]) / 9;
        out.data[i] = d > 48 ? 255 : g; out.data[i + 1] = d > 48 ? 40 : g; out.data[i + 2] = d > 48 ? 40 : g; out.data[i + 3] = 255;
        if (x >= x0 && x < x1 && y >= y0 && y < y1) { n++; sum += d; if (d > 48) big++; }
      }
      gb.putImageData(out, 0, 0);
      return { pixels: n, over48: big, over48Pct: +(big / n * 100).toFixed(2), meanAbs: +(sum / n).toFixed(2), png: cb.toDataURL('image/png').split(',')[1] };
    }, { a: shots.canvas2d.toString('base64'), b: shots.webgl.toString('base64') });
    fs.writeFileSync(path.join(OUT, `diff-${SCENE}.png`), Buffer.from(diff.png, 'base64')); delete diff.png;
    const samePositions = JSON.stringify(info.canvas2d.pts) === JSON.stringify(info.webgl.pts);
    return { scene: SCENE, zoom: ZOOM, diff, samePositions, canvas2d: { ...info.canvas2d, pts: undefined }, webgl: { ...info.webgl, pts: undefined }, positions: info.webgl.pts.length, errors };
  } finally { await browser.close(); server.close(); }
}
module.exports = { run };
if (require.main === module) run().then((r) => { const j = get('json', null); if (j) fs.writeFileSync(j, JSON.stringify(r, null, 1)); console.log(JSON.stringify(r, null, 1)); }).catch((e) => { console.error(e); process.exit(1); });
