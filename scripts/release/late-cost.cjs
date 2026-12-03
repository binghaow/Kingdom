#!/usr/bin/env node
'use strict';
/* Release check (e, v44): late-game load, about 400-440 units. (1) Node: scripts/perf/late-game.cjs (four nations x ~110 units on
   coast_l, AI on, fixed command script) step mean/p50/p95 over 600 steps, median of several runs. (2) Browser: scripts/perf/late-render.cjs
   (real game, 1920x1080, four armies fighting on screen) frame interval, sim.tick per step, ?perf=1 HUD render/update and per-frame Canvas
   counts (drawImage, save, getImageData). Headless Chromium has no GPU: browser numbers compare commits on this machine only.
   usage: node scripts/release/late-cost.cjs [--quick] [--json out.json] */
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{ROOT,node,median,r1,r2,args}=require('./lib.cjs');
async function run({quick=false}={}){const reps=quick?2:3,steps=quick?400:600,runs=[];
  for(let i=0;i<reps;i++){const out=path.join(os.tmpdir(),`kingdom-late-${process.pid}-${i}.json`);node(path.join(ROOT,'scripts/perf/late-game.cjs'),[String(steps),out]);runs.push(JSON.parse(fs.readFileSync(out,'utf8')));fs.rmSync(out,{force:true})}
  const m=k=>r2(median(runs.map(r=>r[k]))),sim={units:runs[0].prints[0]?.units??runs[0].units,steps,reps,meanMs:m('meanMs'),p50:m('p50'),p95:m('p95'),max:m('max'),over40:m('over40'),over40Steady:m('over40Steady'),maxSteady:m('maxSteady'),over25:m('over25'),fingerprint:runs[0].prints.at(-1)?.hash};
  /* P6-A: the simulation worker is the default, so the gated browser numbers (`browser`) come from the default page (worker);
     the same scene with ?simWorker=0 is recorded next to it as `main` (INFO, plus sim.tick p95 which only exists there).
     main-thread JS per frame = CDP ScriptDuration / frames. A fallback to the main thread or a page error is a FAIL. */
  const pack=rows=>{const b=k=>r1(median(rows.map(r=>r[k]))),h=(k,j)=>r1(median(rows.map(r=>r[k][j]).filter(Number.isFinite)));
    return {viewport:rows[0].viewport,units:rows[0].setup.units,unitsAlive:b('unitsAlive'),frames:rows.map(r=>r.frames),fps:b('fps'),mainJsPerFrame:b('mainJsPerFrame'),mainTaskPerFrame:b('mainTaskPerFrame'),frameP50:b('frameP50'),frameP95:b('frameP95'),simP50:b('simP50'),simP95:b('simP95'),renderP50:h('hudRender',0),renderP95:h('hudRender',1),updateP50:h('hudUpdate',0),updateP95:h('hudUpdate',1),drawImagePerFrame:b('drawImagePerFrame'),savePerFrame:b('savePerFrame'),getImageDataPerFrame:b('getImageDataPerFrame'),errors:rows.flatMap(r=>r.errors)}};
  let browser,main;
  try{const {run:render}=require(path.join(ROOT,'scripts/perf/late-render.cjs')),rows=[];for(let i=0;i<(quick?1:2);i++)rows.push(await render({secs:quick?8:10,worker:true}));
    if(rows[0].skipped)browser={skipped:rows[0].skipped};else{const w=k=>r2(median(rows.map(r=>r.worker[k])));
      browser={...pack(rows),path:'worker',stepsPerSec:w('stepsPerSec'),workerTickMs:w('tickMeanMs'),frameBuildMs:w('frameBuildMeanMs'),applyMs:w('applyMeanMs'),owedDropped:w('owedDropped'),fallback:rows.map(r=>r.fallback).find(Boolean)||null}}}
  catch(e){browser={skipped:String(e.message||e).slice(0,300)}}
  try{if(browser&&!browser.skipped){const {run:render}=require(path.join(ROOT,'scripts/perf/late-render.cjs')),rows=[];for(let i=0;i<(quick?1:2);i++)rows.push(await render({secs:quick?8:10,worker:false}));
      main={...pack(rows),path:'main'}}}
  catch(e){main={skipped:String(e.message||e).slice(0,300)}}
  /* P6 (INFO): the default page with ?renderer=webgl and glnull=1 (?perf=1 only): the WebGL path's JS cost without any
     rasterising. With SwiftShader the 1920x1080 late scene runs at 2-4 fps and the scene setup can time out; the render
     section keeps the real SwiftShader numbers. */
  let webgl;try{if(browser&&!browser.skipped){const {run:render}=require(path.join(ROOT,'scripts/perf/late-render.cjs')),rows=[];for(let i=0;i<(quick?1:2);i++)rows.push(await render({secs:quick?8:10,worker:true,renderer:'webgl&glnull=1'}));
      webgl={...pack(rows),path:'worker',renderer:'webgl',gl:rows.at(-1).gl,fallback:rows.map(r=>r.fallback).find(Boolean)||null}}}
  catch(e){webgl={skipped:String(e.message||e).slice(0,300)}}
  return {sim,browser,main,webgl}}
module.exports={run};
if(require.main===module){const a=args();run({quick:!!a.quick}).then(r=>{if(a.json)fs.writeFileSync(a.json,JSON.stringify(r,null,1));console.log(JSON.stringify(r,null,1))}).catch(e=>{console.error(e);process.exit(1)})}
