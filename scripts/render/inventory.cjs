#!/usr/bin/env node
'use strict';
/* P6 render inventory (static): in production script order (public/index.html), which file wraps which KingdomArt entry
   point (A.unit / A.building / A.node and the other draw hooks) and what kind of Canvas 2D work it does (sprites via
   drawImage, vector paths, text, ctx.filter, private caches). Output: JSON (--json) or a markdown table (default).
   Used by docs/p6/render-inventory.md and by check-render-registry.cjs (the wrapper allowlist).
   usage: node scripts/render/inventory.cjs [--json] */
const fs = require('node:fs'), path = require('node:path');
const ROOT = path.resolve(__dirname, '../..'), PUB = path.join(ROOT, 'public');
const HOOKS = ['unit', 'building', 'node', 'worldEffect', 'drawShadows', 'drawOccluded', 'atmosphere', 'landmarks', 'fog', 'drawRally', 'traceEntity', 'groundDecals', 'drawBuildingCollapse'];
function scripts() { const html = fs.readFileSync(path.join(PUB, 'index.html'), 'utf8'); return [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]).filter((f) => fs.existsSync(path.join(PUB, f))); }
function count(s, re) { return (s.match(re) || []).length; }
function inventory() {
  const rows = [];
  for (const f of scripts()) {
    if (/^kingdom-|^sim-worker/.test(f)) continue;
    const s = fs.readFileSync(path.join(PUB, f), 'utf8');
    const wraps = {};
    for (const h of HOOKS) { const n = count(s, new RegExp(`\\b(?:A|KingdomArt|art)\\.${h}\\s*=(?!=)`, 'g')); if (n) wraps[h] = n; }
    if (!Object.keys(wraps).length) continue;
    rows.push({ file: f, wraps, header: (s.match(/^\s*\/\*([\s\S]*?)\*\//) || [, ''])[1].replace(/\s+/g, ' ').trim().slice(0, 160),
      ops: { drawImage: count(s, /\.drawImage\(/g), paths: count(s, /\.(?:ellipse|arc|lineTo|bezierCurveTo|quadraticCurveTo)\(/g), fill: count(s, /\.fill\(/g), stroke: count(s, /\.stroke\(/g), text: count(s, /\.fillText\(/g), filter: count(s, /\.filter=(?!=)/g), gradient: count(s, /create(?:Linear|Radial)Gradient/g), composite: count(s, /globalCompositeOperation=/g), privateCanvas: count(s, /createElement\('canvas'\)|canvasCache\?\.\(|canvasCache\(/g) } });
  }
  const totals = {}; for (const r of rows) for (const [k, v] of Object.entries(r.wraps)) totals[k] = (totals[k] || 0) + v;
  return { rows, totals };
}
module.exports = { inventory, HOOKS };
if (require.main === module) {
  const inv = inventory();
  if (process.argv.includes('--json')) { console.log(JSON.stringify(inv, null, 1)); return; }
  console.log('| # | 文件（生产加载顺序） | 包装的入口 | drawImage | 路径/fill/stroke | 文字 | filter | 渐变 | 私有画布 |');
  console.log('|---|---|---|---|---|---|---|---|---|');
  inv.rows.forEach((r, i) => console.log(`| ${i + 1} | ${r.file} | ${Object.entries(r.wraps).map(([k, v]) => k + (v > 1 ? '×' + v : '')).join(' ')} | ${r.ops.drawImage} | ${r.ops.paths}/${r.ops.fill}/${r.ops.stroke} | ${r.ops.text} | ${r.ops.filter} | ${r.ops.gradient} | ${r.ops.privateCanvas} |`));
  console.log('\n合计：' + Object.entries(inv.totals).map(([k, v]) => `A.${k} ${v} 层`).join('，'));
}
