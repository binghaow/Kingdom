/* P5-2: Deterministic shared Flow Field pathfinding on the static 48 px navigation grid.
   When a group of >= THRESHOLD units queries paths to the same goal cell on the same static grid, a single reverse
   octile-cost Dijkstra pass from the goal cell builds a compact Int8Array direction field (one byte per cell: 0..7
   pointing toward the optimal next neighbor, -1 unreachable, -2 goal). Subsequent units from ANY start cell on the
   map reconstruct an optimal, non-corner-cutting 8-way path in O(pathLength) with zero A* node expansions.

   Cache lifetime: WeakMap keyed by the Uint8Array grid instance (max MAX_FIELDS LRU per grid). Static grid replacement
   (building completed/destroyed) automatically drops stale fields; unit movement never invalidates them. */

const DX = [1, -1, 0, 0, 1, -1, 1, -1];
const DY = [0, 0, 1, -1, 1, 1, -1, -1];
// Opposite direction index so a reverse step from `cur` to `nb` records the forward direction `nb -> cur`.
const OPP = [1, 0, 3, 2, 7, 6, 5, 4];
// Exact integer octile weights: eliminates float accumulation order sensitivity and allows canonical min(fwdDir) tie-breaking.
const ORTHO = 100000;
const DIAG = 141421;
const INF = 0x7fffffff;

class MinHeap {
  constructor() { this.ids = []; this.ds = []; }
  clear() { this.ids.length = 0; this.ds.length = 0; }
  push(id, d) {
    const ids = this.ids, ds = this.ds;
    let i = ids.length;
    ids.push(id); ds.push(d);
    while (i) {
      const p = (i - 1) >> 1;
      if (ds[p] < d || (ds[p] === d && ids[p] < id)) break;
      ids[i] = ids[p]; ds[i] = ds[p]; i = p;
    }
    ids[i] = id; ds[i] = d;
  }
  pop() {
    const ids = this.ids, ds = this.ds;
    const id = ids[0], lastId = ids.pop(), lastD = ds.pop();
    const len = ids.length;
    if (len) {
      let i = 0;
      while (true) {
        let c = i * 2 + 1;
        if (c >= len) break;
        if (c + 1 < len && (ds[c + 1] < ds[c] || (ds[c + 1] === ds[c] && ids[c + 1] < ids[c]))) c++;
        if (ds[c] > lastD || (ds[c] === lastD && ids[c] >= lastId)) break;
        ids[i] = ids[c]; ds[i] = ds[c]; i = c;
      }
      ids[i] = lastId; ds[i] = lastD;
    }
    return id;
  }
  get size() { return this.ids.length; }
}

export class FlowFieldCache {
  constructor({ threshold = 16, window = 2, maxFields = 16 } = {}) {
    this.threshold = threshold;
    this.window = window;
    this.maxFields = maxFields;
    this.byGrid = new WeakMap();
    this.scratch = null;
    this.heap = new MinHeap();
    this.stats = { builds: 0, hits: 0 };
  }

  _entry(g) {
    let e = this.byGrid.get(g);
    if (!e) { e = { hits: new Map(), fields: new Map() }; this.byGrid.set(g, e); }
    return e;
  }

  /* Pure deterministic cache lookup/build for explicitly versioned pathAlgo=2: NEVER depends on cache history or
     query counts. Caller decides via pure serialized state (e.g. >= 8 units sharing goalCell) whether to use the
     canonical flow field; cold and warm instances always return the exact same direction field. */
  getOrBuild(g, cols, rows, goalCell) {
    const e = this._entry(g);
    const existing = e.fields.get(goalCell);
    if (existing) {
      e.fields.delete(goalCell);
      e.fields.set(goalCell, existing);
      this.stats.hits++;
      return existing;
    }
    const field = this.build(g, cols, rows, goalCell);
    if (e.fields.size >= this.maxFields) {
      const oldest = e.fields.keys().next().value;
      e.fields.delete(oldest);
    }
    e.fields.set(goalCell, field);
    this.stats.builds++;
    return field;
  }

  /* Records a query for (g, goalCell) at simulation time `time` (seconds). Builds a shared flow field only when
     >= threshold distinct queries hit the same goalCell within `window` seconds, avoiding Dijkstra overhead for
     small squads or solitary gatherers while amortizing large groups to O(pathLength). */
  acquire(g, cols, rows, goalCell, time = 0) {
    const e = this._entry(g);
    const existing = e.fields.get(goalCell);
    if (existing) {
      // LRU refresh
      e.fields.delete(goalCell);
      e.fields.set(goalCell, existing);
      this.stats.hits++;
      return existing;
    }
    let rec = e.hits.get(goalCell);
    if (!rec || time < rec.t || time - rec.t > this.window) {
      rec = { n: 1, t: time };
      e.hits.set(goalCell, rec);
      if (rec.n < this.threshold) return null;
    } else {
      rec.n++;
      if (rec.n < this.threshold) return null;
    }
    const field = this.build(g, cols, rows, goalCell);
    e.fields.set(goalCell, field);
    while (e.fields.size > this.maxFields) e.fields.delete(e.fields.keys().next().value);
    this.stats.builds++;
    this.stats.hits++;
    return field;
  }

  /* Reverse octile-cost Dijkstra from goalCell. Produces Int8Array(cols*rows): -2 = goal, -1 = unreachable, 0..7 = forward dir. */
  build(g, cols, rows, goalCell) {
    const total = cols * rows;
    if (!this.scratch || this.scratch.dist.length !== total) {
      this.scratch = { dist: new Int32Array(total), closed: new Uint32Array(total), epoch: 0 };
    }
    const sc = this.scratch;
    sc.epoch = sc.epoch >= 0xfffffffe ? 1 : sc.epoch + 1;
    if (sc.epoch === 1) sc.closed.fill(0);
    const epoch = sc.epoch, dist = sc.dist, closed = sc.closed, heap = this.heap;
    const dir = new Int8Array(total);
    dir.fill(-1);
    dist.fill(INF);
    heap.clear();
    if (goalCell < 0 || goalCell >= total || g[goalCell]) return dir;

    dist[goalCell] = 0;
    dir[goalCell] = -2;
    heap.push(goalCell, 0);

    while (heap.size) {
      const cur = heap.pop();
      if (closed[cur] === epoch) continue;
      closed[cur] = epoch;
      const x = cur % cols, y = (cur - x) / cols, base = dist[cur];
      for (let i = 0; i < 8; i++) {
        const dx = DX[i], dy = DY[i], nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
        const nb = ny * cols + nx;
        if (g[nb] || closed[nb] === epoch) continue;
        // Same non-corner-cutting rule as engine.js findPathAStar: both orthogonal side cells must be open.
        if (dx && dy && (g[y * cols + nx] || g[ny * cols + x])) continue;
        const nd = base + (dx && dy ? DIAG : ORTHO);
        const prev = dist[nb], fwd = OPP[i];
        if (nd < prev) {
          dist[nb] = nd;
          dir[nb] = fwd;
          heap.push(nb, nd);
        } else if (nd === prev && fwd < dir[nb]) {
          dir[nb] = fwd;
        }
      }
    }
    return dir;
  }

  /* Traces a path from startCell to goalCell using `dir`. Returns waypoint array [{x, y}, ...] matching findPathAStar format. */
  trace(dir, cols, cell, startCell, goalCell) {
    if (startCell === goalCell) {
      const ex = goalCell % cols, ey = (goalCell - ex) / cols;
      return [{ x: ex * cell + 24, y: ey * cell + 24 }];
    }
    if (dir[startCell] < 0) return [];
    const path = [], maxSteps = dir.length;
    let cur = startCell;
    for (let steps = 0; cur !== goalCell && steps < maxSteps; steps++) {
      const d = dir[cur];
      if (d < 0) return [];
      const x = cur % cols, y = (cur - x) / cols;
      const nx = x + DX[d], ny = y + DY[d];
      cur = ny * cols + nx;
      path.push({ x: nx * cell + 24, y: ny * cell + 24 });
    }
    return cur === goalCell ? path : [];
  }
}
