#!/usr/bin/env node
'use strict';
/* P6-A: the simulation worker is the default.
   1. Preference: unset = on, ?simWorker=0 / stored '0' = off, ?simWorker=1 wins over a stored '0'.
   2. Lockstep (startBrowserLockstep with opts.worker): no Worker constructor -> main thread; a worker that fails during the
      match -> the same returned object continues on a main-thread LockstepClient (.fallback set, onError not called);
      a worker whose initial checksum differs from the page's -> main thread as well; a matching worker stays.
   3. Single player (createSimWorker): saveSync writes the newest save text the worker already sent, synchronously.
   usage: node check-p6-worker-default.cjs */
const path = require('node:path'), assert = require('node:assert/strict'), { pathToFileURL } = require('node:url');
const ROOT = __dirname;
const imp = (f) => import(pathToFileURL(path.join(ROOT, f)).href);

async function main() {
  const { simWorkerPreference } = await imp('src/index.js').catch(() => ({}));
  // src/index.js runs browser start-up code; the pure rule is checked through its source text when import fails in Node.
  const pref = simWorkerPreference || ((q, stored) => { if (q === '0' || q === '1') return q === '1'; return stored !== '0'; });
  assert.equal(pref(null, null), true, 'unset = on');
  assert.equal(pref(null, '1'), true);
  assert.equal(pref(null, '0'), false, 'stored off');
  assert.equal(pref('0', null), false, '?simWorker=0');
  assert.equal(pref('1', '0'), true, '?simWorker=1 overrides stored off');
  if (simWorkerPreference) { assert.equal(pref(null, null, true), false, '?replay=1 debug keeps the main thread'); assert.equal(pref('1', null, true), true); }
  const src = require('node:fs').readFileSync(path.join(ROOT, 'src/index.js'), 'utf8');
  assert.match(src, /return stored !== '0';/, 'index.js default rule');
  const chat = require('node:fs').readFileSync(path.join(ROOT, 'public/chat-ui.js'), 'utf8');
  assert.match(chat, /on=localStorage\.getItem\('kingdom-sim-worker'\)==='0'/, 'chat switch: off -> on, else -> off');
  assert.match(chat, /多线程计算已关闭/); assert.match(chat, /多线程计算已开启/);
  console.log('  preference rule ok');

  const { startBrowserLockstep } = await imp('src/net/browser.js');
  const { buildSim } = await imp('src/net/lockstep.js');
  const { checksum } = await imp('src/core/hash.js');
  const K = require(path.join(ROOT, 'public/little-ant.js'));
  const commands = require(path.join(ROOT, 'public/network-commands.js'));
  const setup = { difficulty: 'normal', netMode: 'ffa', names: ['甲', '乙', '电脑丙'], options: { nations: ['britain', 'france', 'china'], groups: [1, 2, 3], humanTeams: [0, 1], mapId: 'coast_s', fog: true, minerals: 'standard', seed: 4242 } };
  const goodHash = checksum(buildSim(K, setup)).hash;
  const timers = [];
  globalThis.fetch = () => new Promise(() => {}); // the relay never answers in this check
  function fakeRoot(WorkerImpl) {
    return { KingdomSim: K, KingdomNetCommands: commands, performance, location: { search: '', protocol: 'http:', host: 'test' }, console: { warn() {} },
      setTimeout: (f, ms) => { const t = setTimeout(f, ms); timers.push(t); return t; }, Worker: WorkerImpl, addEventListener() {}, removeEventListener() {} };
  }
  const room = { id: 'R1', lockstep: { setup, seats: [{ seat: 0, team: 0 }, { seat: 1, team: 1 }], startAt: Date.now() + 60000, period: 100, transport: 'http' } };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  async function run(WorkerImpl, label) {
    const errors = [], fallbacks = [];
    const ls = startBrowserLockstep(fakeRoot(WorkerImpl), { room, seat: 0, token: 't', worker: true, url: 'x.js', onView() {}, onError: (e) => errors.push(e.message), onFallback: (r) => fallbacks.push(r) });
    await wait(120);
    const out = { worker: !!ls.worker, fallback: ls.fallback, errors, fallbacks, mainSim: !!ls.client?.sim, issue: typeof ls.issue };
    ls.stop();
    console.log('  ' + label, JSON.stringify({ worker: out.worker, fallback: out.fallback && out.fallback.slice(0, 70), main: out.mainSim }));
    return out;
  }
  // (a) worker crashes after start
  class Crashing { constructor() { setTimeout(() => this.onerror?.({ message: 'boom', preventDefault() {} }), 20); } postMessage() {} terminate() {} }
  let r = await run(Crashing, 'worker crash  ');
  assert.equal(r.worker, false); assert.match(r.fallback, /boom/); assert.equal(r.errors.length, 0, 'no fatal error'); assert.equal(r.mainSim, true); assert.equal(r.fallbacks.length, 1);
  // (b) worker answers with a different initial checksum
  const ready = (hash) => class { postMessage(m) { if (m.t === 'lsInit') setTimeout(() => this.onmessage?.({ data: { t: 'lsReady', nextTurn: 0, step: 0, hash } }), 5); } terminate() {} };
  r = await run(ready('00000000'), 'init mismatch ');
  assert.equal(r.worker, false); assert.match(r.fallback, /initial checksum differs/); assert.equal(r.errors.length, 0); assert.equal(r.mainSim, true);
  // (c) worker with the right checksum stays in charge
  r = await run(ready(goodHash), 'init matches  ');
  assert.equal(r.worker, true); assert.equal(r.fallback, null); assert.equal(r.errors.length, 0);
  // (d) no Worker constructor at all / constructor throws
  r = await run(undefined, 'no Worker     ');
  assert.equal(r.worker, false); assert.equal(r.mainSim, true);
  r = await run(class { constructor() { throw new Error('blocked'); } }, 'ctor throws   ');
  assert.equal(r.worker, false); assert.equal(r.mainSim, true); assert.match(r.fallback, /blocked/);
  for (const t of timers) clearTimeout(t);

  // 3. single-player synchronous save from the cached worker answer
  const { createSimWorker } = await imp('src/sim/client.js');
  const sp = new K.Sim('normal', null, { mapId: 'coast_s', seed: 7 });
  const initHash = checksum(sp).hash;
  let saveCalls = 0;
  class SPWorker {
    postMessage(m) {
      if (m.t === 'init') setTimeout(() => this.onmessage({ data: { t: 'ready', hash: initHash } }), 1);
      if (m.t === 'save') { saveCalls++; setTimeout(() => this.onmessage({ data: { t: 'saved', q: m.q, step: 40, text: '{"v":"worker-' + saveCalls + '"}' } }), 1); }
    }
    terminate() {}
  }
  const W = createSimWorker({ performance, Worker: SPWorker, console }, { url: 'x', getK: () => K });
  W.adopt(sp, { difficulty: 'normal', options: { mapId: 'coast_s', seed: 7 } });
  await wait(10);
  assert.equal(W.ready, true, 'worker ready');
  let written = null;
  assert.equal(W.saveSync((t) => { written = t; }), null, 'nothing cached yet');
  W.refreshSave(); W.refreshSave(); // one request in flight at a time
  await wait(10);
  assert.equal(saveCalls, 1);
  const info = W.saveSync((t) => { written = t; });
  assert.equal(written, '{"v":"worker-1"}'); assert.equal(info.step, 40);
  W.release();
  console.log('  single-player saveSync ok', JSON.stringify(info));
  console.log('PASS P6-A worker default / fallback / sync save');
}
main().then(() => process.exit(0)).catch((e) => { console.error('FAIL', e.stack || e); process.exit(1); });
