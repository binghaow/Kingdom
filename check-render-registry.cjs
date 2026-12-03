#!/usr/bin/env node
'use strict';
/* P6 render pass registry:
   1. no new "wrap a KingdomArt draw hook" patch: every A.unit / A.building / A.node / ... assignment in the production
      scripts is on the frozen allowlist below (2026-12-02 inventory, docs/p6/render-inventory.md); a new effect must
      register a pass in the render registry (src/render/registry.js) instead.
   2. the registry orders passes by layer then registration (before/after anchors), rejects duplicates / unknown layers,
      and expansion.js registers the battlefield frame as the 16 passes in the original draw order plus 3 entity drawers.
   3. renderer selection: default Canvas 2D; ?renderer=webgl or the stored chat switch (显卡渲染) selects WebGL.
   usage: node check-render-registry.cjs */
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict'), { pathToFileURL } = require('node:url');
const { inventory } = require('./scripts/render/inventory.cjs');
const ALLOW = {"visuals.js":{"unit":1,"building":1,"node":1,"atmosphere":1},"maritime-art.js":{"unit":2,"building":2,"atmosphere":1,"landmarks":1},"dynasty-art.js":{"unit":1,"building":1},"world-art.js":{"unit":1,"building":1,"node":1,"worldEffect":1,"landmarks":1,"fog":1},"frontier-art.js":{"unit":1,"building":1},"siege-art.js":{"unit":1,"building":1},"companion-art.js":{"unit":1,"worldEffect":1},"immersion-art.js":{"worldEffect":1},"architecture-art.js":{"building":1},"troop-art.js":{"unit":1},"painted-troops.js":{"unit":1},"painted-architecture.js":{"building":1},"interaction-art.js":{"unit":1,"node":1,"worldEffect":1,"drawRally":1},"national-idle.js":{"unit":1},"wall-art.js":{"building":1},"landmark-art.js":{"building":1},"campaign-art.js":{"unit":1,"building":1,"worldEffect":1},"spell-sprites.js":{"worldEffect":1},"terrain-art.js":{"node":1,"groundDecals":1},"clarity-art.js":{"unit":1,"node":1,"landmarks":1},"guardian-art.js":{"unit":1,"node":1,"worldEffect":1},"war-art.js":{"node":1,"worldEffect":1},"economy-art.js":{"unit":1,"worldEffect":1,"landmarks":1},"detail-art.js":{"unit":1,"node":1,"worldEffect":1,"atmosphere":1},"guardian-motion-art.js":{"unit":1},"building-damage-art.js":{"building":1,"drawBuildingCollapse":1},"direction-art.js":{"unit":1,"node":1},"attack-art.js":{"unit":1},"carrier-art.js":{"unit":1},"unit-scale.js":{"unit":1},"precision-picking.js":{"building":1,"drawOccluded":1,"traceEntity":1},"ground-shadows.js":{"drawShadows":1},"animation-v37.js":{"unit":1},"panda-art.js":{"unit":1},"ant-art.js":{"unit":1}};
(async () => {
  const inv = inventory(), bad = [];
  for (const r of inv.rows) for (const [hook, n] of Object.entries(r.wraps)) { const ok = ALLOW[r.file]?.[hook] || 0; if (n > ok) bad.push(r.file + ' A.' + hook + ' ' + n + ' > ' + ok); }
  assert.deepEqual(bad, [], 'new KingdomArt wrapper(s) — register a render pass instead (src/render/registry.js): ' + bad.join('; '));
  console.log('  wrappers frozen: ' + Object.entries(inv.totals).map(([k, v]) => k + ' ' + v).join(', '));
  const { createRenderRegistry, LAYERS } = await import(pathToFileURL(path.join(__dirname, 'src/render/registry.js')).href);
  const R = createRenderRegistry(), seen = [];
  R.register({ id: 'o', layer: 'overlay', draw: () => seen.push('o') }).register({ id: 't', layer: 'terrain', draw: () => seen.push('t') })
   .register({ id: 'u', layer: 'units', draw: () => seen.push('u') }).register({ id: 'b', layer: 'buildings', draw: () => seen.push('b') })
   .register({ id: 't0', layer: 'terrain', before: 't', draw: () => seen.push('t0') }).register({ id: 'u2', layer: 'units', draw: () => seen.push('u2') })
   .register({ id: 'u1', layer: 'units', after: 'u', draw: () => seen.push('u1') }).register({ id: 'x', layer: 'effects', enabled: () => false, draw: () => seen.push('x') });
  R.run({});
  assert.deepEqual(seen, ['t0', 't', 'b', 'u', 'u1', 'u2', 'o']);
  assert.throws(() => R.register({ id: 'o', layer: 'overlay', draw() {} }), /duplicate/);
  assert.throws(() => R.register({ id: 'z', layer: 'sky', draw() {} }), /unknown layer/);
  assert.deepEqual(LAYERS, ['terrain', 'buildings', 'units', 'effects', 'overlay']);
  const exp = fs.readFileSync(path.join(__dirname, 'public/expansion.js'), 'utf8');
  const ids = [...exp.slice(exp.indexOf('const PASSES=['), exp.indexOf('if(REG)for(const [layer,id,fn]of PASSES)')).matchAll(/\['(\w+)','([\w.]+)',/g)].map((m) => m[1] + ':' + m[2]);
  assert.deepEqual(ids, ['terrain:terrain.camera', 'terrain:terrain.ground', 'terrain:terrain.atmosphere', 'terrain:terrain.landmarks', 'terrain:terrain.groundEffects', 'buildings:buildings.shadows', 'units:units.entities', 'units:units.occluded', 'effects:effects.rally', 'effects:effects.targets', 'effects:effects.air', 'overlay:overlay.feedback', 'overlay:overlay.placement', 'overlay:overlay.fog', 'overlay:overlay.selectionBox', 'overlay:overlay.minimap']);
  assert.match(exp, /registerEntity\('node','buildings'[^;]*registerEntity\('building','buildings'[^;]*registerEntity\('unit','units'/);
  console.log('  registry order + expansion.js passes ok (' + ids.length + ' passes, 3 entity drawers)');
  const { rendererPreference } = await import(pathToFileURL(path.join(__dirname, 'src/render/index.js')).href);
  assert.equal(rendererPreference(null, null), 'webgl'); assert.equal(rendererPreference(null, 'canvas2d'), 'canvas2d'); assert.equal(rendererPreference(null, 'webgl'), 'webgl');
  assert.equal(rendererPreference('canvas2d', 'webgl'), 'canvas2d'); assert.equal(rendererPreference('webgl', null), 'webgl');
  assert.match(fs.readFileSync(path.join(__dirname, 'public/chat-ui.js'), 'utf8'), /显卡渲染[\s\S]*kingdom-renderer/);
  console.log('PASS render registry (no new wrappers, pass order, renderer switch)');
})().catch((e) => { console.error('FAIL', e.stack || e); process.exit(1); });
