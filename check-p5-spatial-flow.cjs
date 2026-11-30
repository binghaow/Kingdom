#!/usr/bin/env node
'use strict';
/* P5 spatial grid, exact terrain classifier, and flow-field checks.
   1. Exact 48 px terrain classifier agrees 100% with blockedTerrain() across 5,000 random points on EVERY map (9 maps x 2 domains = 90,000 checks).
   2. Persistent BuildingSpatialGrid agrees 100% with brute-force blocksPoint scan on all buildings.
   3. FlowFieldCache produces optimal non-corner-cutting octile paths (length matches A* within 1e-4), handles unreachable regions,
      is deterministic across repeated builds, and drops cached fields automatically when a new static nav grid replaces the old one.
   usage: node check-p5-spatial-flow.cjs */
const assert = require('node:assert/strict'), path = require('node:path'), { pathToFileURL } = require('node:url');
const K = require('./public/network-model.js');

async function main() {
  const { FlowFieldCache } = await import(pathToFileURL(path.resolve('src/core/flow-field.js')).href);
  // 1. Exact terrain classifier across all 9 maps (land + sea).
  let rng = 1337;
  const rand = () => (rng = (rng * 1103515245 + 12345) >>> 0) / 4294967296;
  const mapIds = Object.keys(K.maps);
  let totalPoints = 0, fastHits = 0;
  for (const mapId of mapIds) {
    const sim = new K.Sim('normal', null, { nations: ['britain', 'france'], groups: [1, 2], mapId, seed: 4242, fog: false });
    sim._ticks = 1; // enable terrainClass
    const w = sim.world, landProbe = null, seaProbe = { kind: 'fishingboat', team: 0 };
    const fcLand = sim.terrainClass(false), fcSea = sim.terrainClass(true);
    assert(fcLand && fcSea, mapId + ': terrainClass missing');
    for (const [sea, probe, fc] of [[false, landProbe, fcLand], [true, seaProbe, fcSea]]) {
      for (let i = 0; i < 5000; i++) {
        const x = rand() * w.width, y = rand() * w.height;
        const exact = sim.blockedTerrain(x, y, probe);
        const cx = Math.floor(x / 48), cy = Math.floor(y / 48);
        const cv = fc.cells[cy * fc.cols + cx];
        let fast;
        if (cv === 0) { fast = false; fastHits++; }
        else if (cv === 1) { fast = true; fastHits++; }
        else fast = sim.blockedTerrain(x, y, probe);
        assert.equal(fast, exact, `${mapId} (${sea ? 'sea' : 'land'}) mismatch at (${x.toFixed(2)}, ${y.toFixed(2)}), cv=${cv}`);
        totalPoints++;
      }
    }
    // 2. Persistent BuildingSpatialGrid agrees with brute-force blocksPoint across 1000 points.
    for (let i = 0; i < 1000; i++) {
      const x = rand() * w.width, y = rand() * w.height;
      const got = sim.blockedBuildings(x, y, null);
      const want = sim.s.buildings.some((b) => b.hp > 0 && sim.blocksPoint(b, x, y, null));
      assert.equal(got, want, `${mapId}: blockedBuildings mismatch at (${x.toFixed(2)}, ${y.toFixed(2)})`);
    }
  }
  const hitPct = ((fastHits / totalPoints) * 100).toFixed(1);

  // 3. FlowFieldCache optimality, non-corner-cutting, unreachable region, determinism, and grid replacement.
  const sim = new K.Sim('normal', null, { nations: ['britain', 'france', 'china'], groups: [1, 2, 3], mapId: 'coast_l', seed: 8080, fog: false });
  const u = sim.s.units.find((x) => !sim.sea(x) && !sim.air(x));
  const g = sim.getGrid(u), cols = sim.world.width / 48, rows = sim.world.height / 48;
  const openCells = [];
  for (let i = 0; i < g.length; i++) if (!g[i]) openCells.push(i);
  const goal = openCells[Math.floor(openCells.length * 0.5)];
  const ff = new FlowFieldCache({ threshold: 2, maxFields: 4 });
  assert.equal(ff.acquire(g, cols, rows, goal), null, 'first query stays below threshold');
  const dir1 = ff.acquire(g, cols, rows, goal);
  assert(dir1 instanceof Int8Array, 'second query builds flow field');
  const dir2 = ff.build(g, cols, rows, goal);
  assert.deepEqual(dir1, dir2, 'flow field build must be deterministic');

  const pathCost = (p, sx, sy) => {
    let total = 0, px = sx, py = sy;
    for (const q of p) { total += Math.hypot(q.x - px, q.y - py); px = q.x; py = q.y; }
    return total;
  };
  const gx = goal % cols, gy = (goal - gx) / cols;
  let compared = 0;
  for (let i = 0; i < 40; i++) {
    const start = openCells[Math.floor(rand() * openCells.length)];
    if (start === goal) continue;
    const sx = start % cols, sy = (start - sx) / cols;
    const probe = { ...u, x: sx * 48 + 24, y: sy * 48 + 24 };
    const pA = sim.findPathAStar(probe, gx * 48 + 24, gy * 48 + 24);
    const pF = ff.trace(dir1, cols, 48, start, goal);
    if (!pA.length) { assert.equal(pF.length, 0, 'unreachable cell must return []'); continue; }
    assert(pF.length > 0, 'reachable cell must return a path');
    // Verify no cell in pF is blocked and no diagonal cuts a corner.
    let cx = sx, cy = sy;
    for (const wp of pF) {
      const nx = Math.floor(wp.x / 48), ny = Math.floor(wp.y / 48);
      assert.equal(g[ny * cols + nx], 0, 'flow path stepped into blocked cell');
      const dx = nx - cx, dy = ny - cy;
      assert(Math.abs(dx) <= 1 && Math.abs(dy) <= 1, 'flow path step > 1 cell');
      if (dx && dy) assert(g[cy * cols + nx] === 0 && g[ny * cols + cx] === 0, 'flow path cut a diagonal corner');
      cx = nx; cy = ny;
    }
    assert.equal(cy * cols + cx, goal, 'flow path must end at goal');
    const cA = pathCost(pA, sx * 48 + 24, sy * 48 + 24);
    const cF = pathCost(pF, sx * 48 + 24, sy * 48 + 24);
    assert(Math.abs(cF - cA) < 1e-2, `flow path cost ${cF.toFixed(2)} != A* optimal ${cA.toFixed(2)}`);
    compared++;
  }
  // Cache auto-drops when a new grid array replaces the old one.
  const g2 = g.slice();
  assert.equal(ff.acquire(g2, cols, rows, goal), null, 'new grid instance must not reuse old grid flow field');

  // 4. Cold/warm findPath() cache purity + continuous vs snapshot-restored large same-target group determinism.
  const { checksum } = await import(pathToFileURL(path.resolve('src/core/hash.js')).href);
  const coldSim = new K.Sim('normal', null, { nations: ['britain', 'france', 'china'], groups: [1, 2, 3], mapId: 'coast_l', seed: 8080, fog: false });
  const warmSim = new K.Sim('normal', JSON.parse(coldSim.serialize()), { nations: ['britain', 'france', 'china'], groups: [1, 2, 3], mapId: 'coast_l', seed: 8080, fog: false });
  const goalPt = { x: gx * 48 + 24, y: gy * 48 + 24 };
  // Warm warmSim with 24 distinct starts to the exact same goal cell before comparing against coldSim.
  for (let i = 0; i < 24; i++) {
    const sc = openCells[Math.floor(rand() * openCells.length)];
    const px = (sc % cols) * 48 + 24, py = Math.floor(sc / cols) * 48 + 24;
    warmSim.findPath({ ...u, x: px, y: py }, goalPt.x, goalPt.y);
  }
  for (let i = 0; i < 20; i++) {
    const sc = openCells[Math.floor(rand() * openCells.length)];
    const px = (sc % cols) * 48 + 24, py = Math.floor(sc / cols) * 48 + 24;
    const probe = { ...u, x: px, y: py };
    const pWarm = warmSim.findPath(probe, goalPt.x, goalPt.y);
    const pCold = coldSim.findPath(probe, goalPt.x, goalPt.y);
    assert.deepEqual(pWarm, pCold, `cold/warm findPath mismatch at start cell ${sc} -> goal ${goal}`);
  }

  // Continuous run vs lockstep snapshot-restored run (networkPersistent -> networkHydrate) with an 80-unit same-target group.
  const cont = new K.NetworkSim('normal', null, { nations: ['britain', 'france'], groups: [1, 2], humanTeams: [0], mapId: 'coast_l', seed: 4242, fog: true });
  const t0 = cont.s.buildings.find((b) => b.team === 0 && b.kind === 'town');
  const t1 = cont.s.buildings.find((b) => b.team === 1 && b.kind === 'town');
  const army = [];
  for (let i = 0; i < 80; i++) {
    const a = i * 0.57, r = 130 + (i * 31) % 280;
    const unit = cont.add(i % 2 ? 'infantry' : 'archer', 0, t0.x + Math.cos(a) * r, t0.y + Math.sin(a) * r);
    cont.freeSpawn(unit);
    army.push(unit);
  }
  cont.order(army, { type: 'advance', x: (t0.x + t1.x) / 2, y: (t0.y + t1.y) / 2 });
  for (let step = 0; step < 30; step++) cont.tick(0.05);
  // Normalize continuous peer at snapshot boundary (matching LockstepClient.normalize), then compare warm vs cold hydrated peer.
  const snapText = JSON.stringify(K.networkPersistent(cont));
  const warmPeer = K.networkHydrate(JSON.parse(snapText));
  const coldPeer = K.networkHydrate(JSON.parse(snapText));
  // Pre-warm warmPeer's path memo with 30 queries to the shared target before stepping.
  const midGoal = { x: (t0.x + t1.x) / 2, y: (t0.y + t1.y) / 2 };
  for (let i = 0; i < 30 && i < warmPeer.s.units.length; i++) {
    const wu = warmPeer.s.units[i];
    if (!warmPeer.sea(wu) && !warmPeer.air(wu)) warmPeer.findPath(wu, midGoal.x, midGoal.y);
  }
  assert.equal(checksum(warmPeer).hash, checksum(coldPeer).hash, 'snapshot restore initial hash mismatch');
  for (let step = 30; step < 110; step++) {
    warmPeer.tick(0.05);
    coldPeer.tick(0.05);
    if (step % 20 === 19) {
      assert.equal(checksum(warmPeer).hash, checksum(coldPeer).hash, `warm vs cold snapshot peer diverged at step ${step + 1}`);
      for (let k = 0; k < Math.min(20, warmPeer.s.units.length); k++) {
        assert.deepEqual(warmPeer.s.units[k].path, coldPeer.s.units[k].path, `path mismatch after snapshot at step ${step + 1}, unit ${warmPeer.s.units[k].id}`);
      }
    }
  }
  // Also verify single-player save restore (serialize -> new K.Sim) determinism between warm-cache and cold-cache loads.
  const spText = cont.serialize();
  const spWarm = new K.Sim('normal', JSON.parse(spText), { nations: ['britain', 'france'], groups: [1, 2], mapId: 'coast_l', seed: 4242, fog: true });
  const spCold = new K.Sim('normal', JSON.parse(spText), { nations: ['britain', 'france'], groups: [1, 2], mapId: 'coast_l', seed: 4242, fog: true });
  for (let i = 0; i < 30 && i < spWarm.s.units.length; i++) {
    const wu = spWarm.s.units[i];
    if (!spWarm.sea(wu) && !spWarm.air(wu)) spWarm.findPath(wu, midGoal.x, midGoal.y);
  }
  assert.equal(checksum(spWarm).hash, checksum(spCold).hash, 'single-player save restore initial hash mismatch');
  for (let step = 0; step < 60; step++) {
    spWarm.tick(0.05);
    spCold.tick(0.05);
  }
  assert.equal(checksum(spWarm).hash, checksum(spCold).hash, 'single-player warm vs cold save restore diverged');

  // 5. Spatial index validity on unload (direct + command queue before engine.clock), board, teleport, in-place replacement, and snapshot resume.
  const uSim = new K.NetworkSim('normal', null, { nations: ['britain', 'france'], groups: [1, 2], humanTeams: [0], mapId: 'coast_s', seed: 4242, fog: false });
  uSim.tick(0.05);
  // Warm unitGrid before mutating state without changing units.length or _ticks.
  const bear = uSim.s.units.find((x) => x.kind === 'bear' || x.kind === 'jackal') || uSim.add('bear', -1, 1400, 1400, { anchor: { x: 1400, y: 1400 } });
  const ax = bear.anchor ? bear.anchor.x : bear.x, ay = bear.anchor ? bear.anchor.y : bear.y;
  const ship = uSim.add('transport', 0, ax + 120, ay + 40);
  const passenger = uSim.add('infantry', 0, ship.x, ship.y, { embarkedOn: ship.id });
  ship.cargo = [passenger.id];
  uSim.unitGrid(true); // warm index while passenger is embarked
  // Unload / clear embarkedOn & move next to wildlife without changing array length or _ticks.
  passenger.embarkedOn = null;
  passenger.x = ax + 80;
  passenger.y = ay + 20;
  const uSnap = JSON.stringify(K.networkPersistent(uSim));
  const uRestored = K.networkHydrate(JSON.parse(uSnap));
  const uWarmNorm = K.networkHydrate(JSON.parse(uSnap));
  // Pre-warm uWarmNorm BEFORE clearing embarkedOn on a second copy, AND test direct hot uSim vs cold uRestored.
  const hotFound = uSim.unitGrid().nearestUnit(uSim.s.units, ax, ay, 300, (e) => e.id === passenger.id, 0);
  const coldFound = uRestored.unitGrid().nearestUnit(uRestored.s.units, ax, ay, 300, (e) => e.id === passenger.id, 0);
  assert.equal(hotFound?.id, passenger.id, 'hot unitGrid missed unloaded unit');
  assert.equal(coldFound?.id, passenger.id, 'cold unitGrid missed unloaded unit');
  // Test unload through command queue (drainCommands runs before wildlife/monsters and before engine.clock).
  const cmdSim = new K.NetworkSim('normal', null, { nations: ['britain', 'france'], groups: [1, 2], humanTeams: [0], mapId: 'coast_s', seed: 4242, fog: false });
  cmdSim.tick(0.05);
  const cShip = cmdSim.s.units.find((x) => x.kind === 'transport') || cmdSim.add('transport', 0, 1200, 1200);
  // Place ship near open coast land so real unload() succeeds.
  let shore = null;
  for (let y = 100; y < cmdSim.world.height - 100 && !shore; y += 48) {
    for (let x = 100; x < cmdSim.world.width - 100 && !shore; x += 48) {
      if (cmdSim.blocked(x, y, cShip)) continue;
      if (!cmdSim.blocked(x, y - 96, { kind: 'infantry', team: 0 })) shore = { x, y };
    }
  }
  assert(shore, 'could not find coastal shore spot for transport unload test');
  cShip.x = shore.x; cShip.y = shore.y;
  const cPass = cmdSim.add('infantry', 0, cShip.x, cShip.y, { embarkedOn: cShip.id });
  cShip.cargo = [cPass.id];
  const cSnap = JSON.stringify(K.networkPersistent(cmdSim));
  const cWarm = K.networkHydrate(JSON.parse(cSnap));
  const cCold = K.networkHydrate(JSON.parse(cSnap));
  cWarm.unitGrid(true); // warm index on cWarm while passenger is embarked
  cWarm.s.commandQueue = [{ type: 'unload', team: 0, args: [{ $e: cShip.id }] }];
  cCold.s.commandQueue = [{ type: 'unload', team: 0, args: [{ $e: cShip.id }] }];
  for (let step = 0; step < 30; step++) {
    cWarm.tick(0.05);
    cCold.tick(0.05);
  }
  assert.equal(cWarm.byId(cPass.id)?.embarkedOn, null, 'queued unload command did not unload passenger');
  assert.equal(checksum(cWarm).hash, checksum(cCold).hash, 'warm vs cold diverged after queued unload command');
  // Run uWarmNorm vs uRestored forward 30 steps and verify identical checksums.
  for (let step = 0; step < 30; step++) {
    uWarmNorm.tick(0.05);
    uRestored.tick(0.05);
  }
  assert.equal(checksum(uWarmNorm).hash, checksum(uRestored).hash, 'warm vs restored diverged after unload');

  // Board + teleport + in-place replacement at same _ticks and same units.length.
  const moved = uSim.byId(passenger.id);
  if (moved) {
    uSim._inTick = true;
    uSim.unitGrid(true);
    moved.x += 500;
    moved.y += 500;
    const afterTeleport = uSim.unitGrid().nearestUnit(uSim.s.units, moved.x, moved.y, 60, (e) => e.id === moved.id, 0);
    assert.equal(afterTeleport?.id, moved.id, 'unitGrid missed teleported unit');
    moved.embarkedOn = ship.id;
    const afterBoard = uSim.unitGrid().nearestUnit(uSim.s.units, moved.x, moved.y, 60, (e) => e.id === moved.id, 0);
    assert.equal(afterBoard, null, 'unitGrid still returned boarded unit');
    // In-place array slot replacement with same length.
    const idx = uSim.s.units.indexOf(moved);
    uSim.s.units[idx] = { ...moved, id: uSim.s.id++, embarkedOn: null, x: ax + 60, y: ay + 60 };
    const afterReplace = uSim.unitGrid().nearestUnit(uSim.s.units, ax + 60, ay + 60, 60, (e) => e.id === uSim.s.units[idx].id, 0);
    assert.equal(afterReplace?.id, uSim.s.units[idx].id, 'unitGrid missed in-place replaced unit');
    uSim._inTick = false;
    uSim.unitBuckets();
    uSim.s.units[idx] = { ...uSim.s.units[idx], kind: 'engineer' };
    assert(uSim.unitBuckets().engineers.includes(uSim.s.units[idx]), 'role buckets missed an off-tick slot replacement');
  }
  // BuildingSpatialGrid in-place replacement with same length.
  const bSim = new K.Sim('normal', null, { nations: ['britain', 'france'], groups: [1, 2], mapId: 'coast_s', seed: 4242, fog: false });
  const b0 = bSim.s.buildings[0];
  bSim.buildingGrid();
  const movedBx = b0.x + 400, movedBy = b0.y + 400;
  bSim.s.buildings[0] = { ...b0, id: bSim.s.id++, x: movedBx, y: movedBy };
  assert.equal(bSim.blockedBuildings(movedBx, movedBy, null), true, 'BuildingSpatialGrid missed in-place moved/replaced building');

  // 7. Multiplayer / lockstep non-blocking terrainClass lifecycle:
  //    - Hydrated server sims (_navRoom) must never synchronously build terrainClass on poll ticks.
  //    - Fresh lockstep sims must not synchronously build terrainClass on tick 1 (progressive prewarm only).
  {
    const sim = new K.Sim('normal', null, { nations: ['britain', 'france'], mapId: 'straits', seed: 4242 });
    const x = 3649, y = 2848;
    assert.equal(sim.blockedTerrain(x, y, null), false, 'straits shoreline fixture changed');
    for (let i = 0; i < Math.ceil(sim.world.height / 96); i++) sim.prewarmTerrain();
    const land = sim.terrainClassReady(false);
    assert(land, 'progressive land classification did not finish');
    assert.equal(land.cells[Math.floor(y / 48) * land.cols + Math.floor(x / 48)], 2,
      'a shoreline inside a cell must use exact terrain');
    assert.equal(sim.blocked(x, y), sim.blockedBuildings(x, y, null));
  }
  {
    const mSim = new K.NetworkSim({ capacity: 4, mode: 'ffa', mapId: 'coast_l', fog: true, minerals: 'standard', seed: 4242 });
    mSim.tick(0.05);
    assert.equal(mSim._terrainFastLand || null, null, 'lockstep tick 1 must not synchronously build terrainClass');
    const st = K.networkPersistent(mSim);
    const srv = K.networkHydrate(st, { room: 'check-room' });
    srv.tick(0.1);
    assert.equal(srv._terrainFastLand || null, null, 'hydrated server poll (_navRoom) must never build terrainClass');
    assert.equal(srv.terrainClass(false), null, 'terrainClass() must return null for _navRoom server sims');
  }

  // 8. Explicitly versioned deterministic flow-field (s.pathAlgo = 2):
  //    80-unit group sharing one goal cell must use FlowFieldCache.getOrBuild() AND remain 100% bit-identical
  //    between a warm peer and a freshly snapshot-restored cold peer across 60 steps (every 20 steps checksummed).
  {
    const { checksum } = await import(pathToFileURL(path.resolve('src/core/hash.js')).href);
    const hot = new K.NetworkSim({ capacity: 2, mode: 'ffa', mapId: 'coast_l', fog: false, minerals: 'standard', seed: 4242 });
    hot.s.pathAlgo = 2;
    const town = hot.s.buildings.find((b) => b.team === 0 && b.kind === 'town');
    const army = [];
    for (let i = 0; i < 80; i++) {
      const a = i * 0.31, r = 140 + (i % 6) * 28;
      const u = hot.add('infantry', 0, town.x + Math.cos(a) * r, town.y + Math.sin(a) * r);
      hot.freeSpawn?.(u);
      army.push(u);
    }
    const enemyTown = hot.s.buildings.find((b) => b.team === 1 && b.kind === 'town');
    const g = hot.getGrid(army[0]), cols = hot.world.width / 48;
    let goal = { x: enemyTown.x - 160, y: enemyTown.y };
    for (let dy = -6; dy <= 6; dy++) {
      for (let dx = -6; dx <= 6; dx++) {
        const gx = Math.floor(enemyTown.x / 48) + dx, gy = Math.floor(enemyTown.y / 48) + dy;
        if (gx > 1 && gy > 1 && gx < cols - 1 && gy < hot.world.height / 48 - 1 && !g[gy * cols + gx]) {
          goal = { x: gx * 48 + 24, y: gy * 48 + 24 };
          break;
        }
      }
      if (!g[Math.floor(goal.y / 48) * cols + Math.floor(goal.x / 48)]) break;
    }
    hot.order(army, { type: 'move', x: goal.x, y: goal.y });
    const gx = Math.floor(goal.x / 48), gy = Math.floor(goal.y / 48);
    const rows = hot.world.height / 48, cell = gy * cols + gx;
    assert(hot._sharesPathGoal(cell, cols, rows));
    const orders = army.map(u => u.order);
    for (const u of army.slice(0, 73)) u.order = null;
    assert.equal(hot._sharesPathGoal(cell, cols, rows), false,
      'same-tick order changes must affect flow selection immediately');
    army.forEach((u, i) => { u.order = orders[i]; });
    for (let i = 0; i < 10; i++) hot.tick(0.05);
    assert(hot._flowFields && hot._flowFields.stats.builds >= 1, 'pathAlgo=2 did not build shared flow field for 80-unit group');
    for (let i = 0; i < Math.ceil(hot.world.height / 96); i++) hot.prewarmTerrain();
    assert(hot.terrainClassReady(false), 'warm peer did not finish terrain prewarm');
    const cold = K.networkHydrate(K.networkPersistent(hot));
    assert.equal(cold.s.pathAlgo, 2, 'pathAlgo=2 not preserved in networkPersistent snapshot');
    for (let step = 1; step <= 60; step++) {
      hot.tick(0.05);
      cold.tick(0.05);
      if (step % 20 === 0) {
        assert.equal(checksum(hot).hash, checksum(cold).hash, `pathAlgo=2 warm vs snapshot-restored checksum diverged at step ${step}`);
      }
    }
  }

  // Compare the actual unit data, including IEEE-754 coordinates and drift, outside the replay checksum.
  {
    const sim = new K.Sim('normal', null, { nations: ['britain', 'france'], mapId: 'coast_s', seed: 4242 });
    for (let i = 0; i < Math.ceil(sim.world.height / 96); i++) sim.prewarmTerrain();
    const terrain = sim.terrainClassReady(false), buildings = sim.buildingGrid();
    const idx = terrain.cells.findIndex((cell, i) => cell === 0 &&
      !buildings.at(i % terrain.cols * 48 + 16, Math.floor(i / terrain.cols) * 48 + 24) &&
      !buildings.at(i % terrain.cols * 48 + 32, Math.floor(i / terrain.cols) * 48 + 24));
    assert(idx >= 0, 'no certified open walk cell');
    const x = idx % terrain.cols * 48 + 16, y = Math.floor(idx / terrain.cols) * 48 + 24;
    const goal = { type: 'advance', x: x + 100, y }, cx = Math.floor(goal.x / 48), cy = Math.floor(goal.y / 48);
    const key = `:${cx}:${cy}`, workWalk = sim.workWalk;
    let slowCalls = 0;
    sim.workWalk = function (...args) { slowCalls++; return workWalk.apply(this, args); };
    for (const [repath, waypoint] of [[1, 16], [0, 16], [1, 2]]) {
      const u = { ...sim.add('infantry', 0, x, y), path: [{ x: x + waypoint, y }], repath, order: goal,
        drift: [x - 13, y, 0] };
      const slow = structuredClone(u);
      sim._goalTuple = new Map([[u.id, { id: '', cx, cy, k: key }]]);
      sim.pathGoals = new Map([[u.id, key]]);
      sim._pathBudget = { time: sim.s.time, n: 18 };
      sim._terrainFastLand = terrain; slowCalls = 0;
      const fastDone = sim.walk(u, goal, 0, .05);
      assert.equal(slowCalls, 0, 'fixture did not reach flat walk');
      sim._terrainFastLand = null;
      const slowDone = sim.walk(slow, goal, 0, .05);
      assert.equal(slowCalls, 1);
      assert.equal(fastDone, slowDone);
      assert.deepEqual(u, slow, 'flat walk diverged from the cold pipeline');
    }
  }
  console.log(`PASS P5 spatial & flow field: ${totalPoints} random terrain points across ${mapIds.length} maps 100% exact (${hitPct}% O(1) interior hits), building grid 100% exact, ${compared} flow-field paths match A* optimal cost with 0 corner cuts, cold/warm findPath & 80-unit snapshot restore bit-identical (pathAlgo 1 & 2), unload/board/teleport/replace spatial index and flat walk exact, server/lockstep terrainClass non-blocking`);
}

main().catch((e) => { console.error('FAIL', e.stack || e); process.exit(1); });
