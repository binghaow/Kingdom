/* P5-1: Unified TypedArray SoA spatial indices (units, auto-target roster, buildings).
   Pure deterministic data structures (no DOM, no clock, no randomness).
   Inserting in reverse index order keeps every cell's linked list in strictly ascending entity index order, so
   spatial queries reproduce exact full-scan tie-breaking and pair-evaluation order with zero per-step Map/Array allocations. */

export class UnitSpatialGrid {
  constructor(cellSize = 128) {
    this.cellSize = cellSize;
    this.cap = 0;
    this.count = 0;
    this.cols = 0;
    this.rows = 0;
    this.worldW = 0;
    this.worldH = 0;
    this.ref = null;
    this.maxRadius = 0;
    this.x = null;
    this.y = null;
    this.r = null;
    this.id = null;
    this.cell = null;
    this.team = null;
    this.alive = null;
    this.next = null;
    this.cand = null;
    this.head = null;
  }

  ensureCap(n) {
    if (n <= this.cap) return;
    let cap = this.cap || 256;
    while (cap < n) cap <<= 1;
    this.cap = cap;
    this.x = new Float64Array(cap);
    this.y = new Float64Array(cap);
    this.r = new Float32Array(cap);
    this.id = new Int32Array(cap);
    this.cell = new Int32Array(cap);
    this.team = new Int8Array(cap);
    this.alive = new Uint8Array(cap);
    this.next = new Int32Array(cap);
    this.cand = new Int32Array(cap);
  }

  ensureGrid(worldW, worldH) {
    const cs = this.cellSize;
    const cols = Math.ceil(worldW / cs) + 2;
    const rows = Math.ceil(worldH / cs) + 2;
    const need = cols * rows;
    if (!this.head || this.head.length < need) this.head = new Int32Array(need);
    this.cols = cols;
    this.rows = rows;
    this.worldW = worldW;
    this.worldH = worldH;
  }

  /* Builds the flat SoA columns and cell linked lists from `units` in O(N), zero allocations in steady state. */
  rebuild(units, defs, worldW, worldH) {
    const n = units.length;
    this.ensureCap(n);
    this.ensureGrid(worldW, worldH);
    const cols = this.cols, rows = this.rows, total = cols * rows, cs = this.cellSize;
    const head = this.head, next = this.next, x = this.x, y = this.y, r = this.r, id = this.id, cell = this.cell, team = this.team, alive = this.alive;
    head.fill(-1, 0, total);
    let maxR = 0;
    // Reverse order -> every cell list is strictly ascending by unit index.
    for (let i = n - 1; i >= 0; i--) {
      const u = units[i];
      if (!u || u.hp <= 0 || u.embarkedOn) { alive[i] = 0; cell[i] = -1; continue; }
      const rad = defs[u.kind]?.r || 0;
      if (rad > maxR) maxR = rad;
      alive[i] = 1;
      const ux = u.x, uy = u.y;
      x[i] = ux; y[i] = uy; r[i] = rad; id[i] = u.id; team[i] = u.team;
      let cx = Math.floor(ux / cs) + 1;
      let cy = Math.floor(uy / cs) + 1;
      if (cx < 0) cx = 0; else if (cx >= cols) cx = cols - 1;
      if (cy < 0) cy = 0; else if (cy >= rows) cy = rows - 1;
      const ci = cy * cols + cx;
      cell[i] = ci;
      next[i] = head[ci];
      head[ci] = i;
    }
    this.ref = units;
    this.count = n;
    this.maxRadius = maxR;
  }

  /* Ensures bucket membership matches live `units` state (including unload/board/teleport/death/in-place replacement).
     Guarantees identical query results to a freshly rebuilt cold grid from the same serialized state. */
  ensure(units, defs, worldW, worldH, force = false) {
    const n = units.length;
    if (force || !this.head || this.ref !== units || this.count !== n || this.worldW !== worldW || this.worldH !== worldH) {
      this.rebuild(units, defs, worldW, worldH);
      return this;
    }
    const cols = this.cols, rows = this.rows, cs = this.cellSize;
    const alive = this.alive, ids = this.id, cells = this.cell;
    for (let i = 0; i < n; i++) {
      const u = units[i];
      const act = (u && u.hp > 0 && !u.embarkedOn) ? 1 : 0;
      if (act !== alive[i]) { this.rebuild(units, defs, worldW, worldH); return this; }
      if (!act) continue;
      if (u.id !== ids[i]) { this.rebuild(units, defs, worldW, worldH); return this; }
      let cx = Math.floor(u.x / cs) + 1;
      let cy = Math.floor(u.y / cs) + 1;
      if (cx < 0) cx = 0; else if (cx >= cols) cx = cols - 1;
      if (cy < 0) cy = 0; else if (cy >= rows) cy = rows - 1;
      if (cy * cols + cx !== cells[i]) { this.rebuild(units, defs, worldW, worldH); return this; }
    }
    return this;
  }

  /* Exact replacement for engine.js separateCrowd(): visits every overlapping pair (i < j) in strict ascending (i, j) order. */
  separateCrowd(sim, units, defs, worldW, worldH) {
    this.rebuild(units, defs, worldW, worldH);
    const n = this.count, cols = this.cols, rows = this.rows, cs = this.cellSize;
    const head = this.head, next = this.next, x = this.x, y = this.y, r = this.r, alive = this.alive, cand = this.cand;
    const reach = Math.ceil((this.maxRadius * 1.6) / cs);
    const noWalls = !sim.wallList?.().length;
    const landFc = noWalls && sim.terrainClassReady ? sim.terrainClassReady(false) : null;
    const bg = landFc && sim.buildingGrid ? sim.buildingGrid() : null;
    const fcCells = landFc ? landFc.cells : null;
    const fcCols = landFc ? landFc.cols : 0;
    const fcRows = landFc ? landFc.rows : 0;
    const isFree = (px, py, u) => {
      if (fcCells) {
        const d = defs[u.kind];
        if (d && d.domain !== 'sea' && d.domain !== 'air' && u.kind !== 'ant' && u.kind !== 'carrier') {
          const fx = Math.floor(px / 48), fy = Math.floor(py / 48);
          if (fx >= 0 && fy >= 0 && fx < fcCols && fy < fcRows && fcCells[fy * fcCols + fx] === 0 && !bg.at(px, py)) {
            return true;
          }
        }
      }
      return !sim.blocked(px, py, u);
    };
    let tested = 0;

    for (let i = 0; i < n; i++) {
      if (!alive[i]) continue;
      let ax = x[i], ay = y[i];
      const ar = r[i], a = units[i];
      let cx = Math.floor(ax / cs) + 1;
      let cy = Math.floor(ay / cs) + 1;
      if (cx < 0) cx = 0; else if (cx >= cols) cx = cols - 1;
      if (cy < 0) cy = 0; else if (cy >= rows) cy = rows - 1;

      const x0 = cx > reach ? cx - reach : 0;
      const x1 = cx + reach < cols ? cx + reach : cols - 1;
      const y0 = cy > reach ? cy - reach : 0;
      const y1 = cy + reach < rows ? cy + reach : rows - 1;

      let cnt = 0;
      for (let gy = y0; gy <= y1; gy++) {
        const rowOff = gy * cols;
        for (let gx = x0; gx <= x1; gx++) {
          for (let j = head[rowOff + gx]; j !== -1; j = next[j]) {
            if (j > i) cand[cnt++] = j;
          }
        }
      }
      if (cnt === 0) continue;
      // Insertion sort cand[0..cnt-1] (tiny array, zero allocation) to preserve strict ascending j order.
      for (let k = 1; k < cnt; k++) {
        const v = cand[k];
        let m = k - 1;
        while (m >= 0 && cand[m] > v) { cand[m + 1] = cand[m]; m--; }
        cand[m + 1] = v;
      }

      for (let k = 0; k < cnt; k++) {
        const j = cand[k];
        tested++;
        const min = (ar + r[j]) * 0.8;
        const dx = x[j] - ax;
        if (dx >= min || dx <= -min) continue;
        const dy = y[j] - ay;
        if (dy >= min || dy <= -min) continue;
        const d2 = dx * dx + dy * dy;
        if (d2 >= min * min || d2 <= 0.0001) continue;
        const d = Math.hypot(dx, dy);
        if (d < min && d > 0.01) {
          const p = (min - d) * 0.2;
          const nax = ax - dx / d * p, nay = ay - dy / d * p;
          const nbx = x[j] + dx / d * p, nby = y[j] + dy / d * p;
          if (isFree(nax, nay, a)) { ax = nax; ay = nay; x[i] = nax; y[i] = nay; a.x = nax; a.y = nay; }
          const b = units[j];
          if (isFree(nbx, nby, b)) { x[j] = nbx; y[j] = nby; b.x = nbx; b.y = nby; }
        }
      }
    }
    return tested;
  }

  /* Fast O(1) crowd check for walk() stall sidestep: checks live positions in the 3x3 cell neighborhood.
     Because unit displacement per 0.05 s step is < 10 px and cellSize = 128 px, a 3x3 query never misses a neighbor. */
  isCrowded(units, defs, selfId, selfR, qx, qy) {
    const cols = this.cols, rows = this.rows, cs = this.cellSize;
    if (!cols) return false;
    const head = this.head, next = this.next;
    let cx = Math.floor(qx / cs) + 1;
    let cy = Math.floor(qy / cs) + 1;
    if (cx < 0) cx = 0; else if (cx >= cols) cx = cols - 1;
    if (cy < 0) cy = 0; else if (cy >= rows) cy = rows - 1;
    const x0 = cx > 0 ? cx - 1 : 0, x1 = cx + 1 < cols ? cx + 1 : cols - 1;
    const y0 = cy > 0 ? cy - 1 : 0, y1 = cy + 1 < rows ? cy + 1 : rows - 1;
    for (let gy = y0; gy <= y1; gy++) {
      const rowOff = gy * cols;
      for (let gx = x0; gx <= x1; gx++) {
        for (let j = head[rowOff + gx]; j !== -1; j = next[j]) {
          const other = units[j];
          if (!other || other.id === selfId || other.hp <= 0 || other.embarkedOn) continue;
          const dx = other.x - qx, dy = other.y - qy;
          const lim = ((defs[other.kind]?.r || 0) + selfR) * 0.9;
          if (dx * dx + dy * dy < lim * lim) return true;
        }
      }
    }
    return false;
  }

  /* Nearest unit matching predicate within radius (using live coordinates inside the cell window + slack).
     Preserves exact first-min tie-breaking by ascending unit index. */
  nearestUnit(units, px, py, radius, pred, slack = 24) {
    const cols = this.cols, rows = this.rows, cs = this.cellSize;
    if (!cols) return null;
    const head = this.head, next = this.next;
    const rr = radius + slack, r2 = radius * radius;
    const x0 = Math.max(0, Math.floor((px - rr) / cs) + 1);
    const x1 = Math.min(cols - 1, Math.floor((px + rr) / cs) + 1);
    const y0 = Math.max(0, Math.floor((py - rr) / cs) + 1);
    const y1 = Math.min(rows - 1, Math.floor((py + rr) / cs) + 1);
    let best = null, bestD2 = r2, bestIdx = Infinity;
    for (let gy = y0; gy <= y1; gy++) {
      const rowOff = gy * cols;
      for (let gx = x0; gx <= x1; gx++) {
        for (let j = head[rowOff + gx]; j !== -1; j = next[j]) {
          const u = units[j];
          if (!u || u.hp <= 0 || u.embarkedOn) continue;
          const dx = u.x - px, dy = u.y - py, d2 = dx * dx + dy * dy;
          if (d2 >= bestD2 && (d2 > bestD2 || j >= bestIdx)) continue;
          if (!pred(u)) continue;
          best = u; bestD2 = d2; bestIdx = j;
        }
      }
    }
    return best;
  }
}

/* Flat TypedArray spatial index for autoTargetRoster (rebuilt only when roster refreshes, every ~0.3 s). */
export class RosterSpatialGrid {
  constructor(cellSize = 256) {
    this.cellSize = cellSize;
    this.cap = 0;
    this.cols = 0;
    this.rows = 0;
    this.worldW = 0;
    this.worldH = 0;
    this.count = 0;
    this.ref = null;
    this.x = null;
    this.y = null;
    this.id = null;
    this.cell = null;
    this.team = null;
    this.next = null;
    this.cand = null;
    this.head = null;
    this.time = -1;
    this.gen = -1;
    this.n = -1;
  }

  ensureCap(n) {
    if (n <= this.cap) return;
    let cap = this.cap || 256;
    while (cap < n) cap <<= 1;
    this.cap = cap;
    this.x = new Float64Array(cap);
    this.y = new Float64Array(cap);
    this.id = new Int32Array(cap);
    this.cell = new Int32Array(cap);
    this.team = new Int8Array(cap);
    this.next = new Int32Array(cap);
    this.cand = new Int32Array(cap);
  }

  ensureGrid(worldW, worldH) {
    const cs = this.cellSize;
    const cols = Math.ceil(worldW / cs) + 2;
    const rows = Math.ceil(worldH / cs) + 2;
    const need = cols * rows;
    if (!this.head || this.head.length < need) this.head = new Int32Array(need);
    this.cols = cols;
    this.rows = rows;
    this.worldW = worldW;
    this.worldH = worldH;
  }

  rebuild(roster, worldW, worldH, time, gen) {
    const n = roster.length;
    this.ensureCap(n);
    this.ensureGrid(worldW, worldH);
    const cols = this.cols, rows = this.rows, cs = this.cellSize;
    const head = this.head, next = this.next, x = this.x, y = this.y, id = this.id, cell = this.cell, team = this.team;
    head.fill(-1, 0, cols * rows);
    for (let i = n - 1; i >= 0; i--) {
      const c = roster[i];
      const cx0 = c.x, cy0 = c.y;
      x[i] = cx0; y[i] = cy0; id[i] = c.id; team[i] = c.team;
      let gx = Math.floor(cx0 / cs) + 1;
      let gy = Math.floor(cy0 / cs) + 1;
      if (gx < 0) gx = 0; else if (gx >= cols) gx = cols - 1;
      if (gy < 0) gy = 0; else if (gy >= rows) gy = rows - 1;
      const ci = gy * cols + gx;
      cell[i] = ci;
      next[i] = head[ci];
      head[ci] = i;
    }
    this.ref = roster;
    this.count = n;
    this.time = time;
    this.gen = gen;
    this.n = n;
  }

  ensure(roster, worldW, worldH, time, gen, force = false) {
    const n = roster.length;
    if (force || !this.head || this.ref !== roster || this.time !== time || this.gen !== gen || this.n !== n || this.worldW !== worldW || this.worldH !== worldH) {
      this.rebuild(roster, worldW, worldH, time, gen);
    }
    return this;
  }

  /* Returns matching roster entries sorted in ascending roster order (compatible with autoTargetNear callers). */
  querySorted(roster, px, py, radius) {
    const cols = this.cols, rows = this.rows, cs = this.cellSize;
    const head = this.head, next = this.next, cand = this.cand;
    const x0 = Math.max(0, Math.floor((px - radius) / cs) + 1);
    const x1 = Math.min(cols - 1, Math.floor((px + radius) / cs) + 1);
    const y0 = Math.max(0, Math.floor((py - radius) / cs) + 1);
    const y1 = Math.min(rows - 1, Math.floor((py + radius) / cs) + 1);
    let cnt = 0;
    for (let gy = y0; gy <= y1; gy++) {
      const rowOff = gy * cols;
      for (let gx = x0; gx <= x1; gx++) {
        for (let j = head[rowOff + gx]; j !== -1; j = next[j]) cand[cnt++] = j;
      }
    }
    if (cnt === 0) return [];
    const slice = Array.from(cand.subarray(0, cnt)).sort((a, b) => a - b);
    const out = new Array(cnt);
    for (let i = 0; i < cnt; i++) out[i] = roster[slice[i]];
    return out;
  }

  /* Zero-allocation best-target scan for acquireAutoTarget(). Preserves exact roster-order tie-breaking. */
  findBestTarget(roster, sim, u, state, radius, radius2, slack) {
    const cols = this.cols, rows = this.rows, cs = this.cellSize;
    const head = this.head, next = this.next, team = this.team;
    const ux = u.x, uy = u.y, uId = u.id, uTeam = u.team, r = radius + slack;
    const x0 = Math.max(0, Math.floor((ux - r) / cs) + 1);
    const x1 = Math.min(cols - 1, Math.floor((ux + r) / cs) + 1);
    const y0 = Math.max(0, Math.floor((uy - r) / cs) + 1);
    const y1 = Math.min(rows - 1, Math.floor((uy + r) / cs) + 1);
    const hasCanTarget = typeof sim.canTarget === 'function';
    const ignId = state.ignoredId, ignA = state.ignoredAnchor;
    let best = null, bestPriority = Infinity, bestDist = radius2, bestIdx = Infinity;

    for (let gy = y0; gy <= y1; gy++) {
      const rowOff = gy * cols;
      for (let gx = x0; gx <= x1; gx++) {
        for (let k = head[rowOff + gx]; k !== -1; k = next[k]) {
          if (team[k] === uTeam) continue;
          const c = roster[k];
          if (c.id === uId || c.hp <= 0 || c.embarkedOn) continue;
          const dx = c.x - ux, dy = c.y - uy, gap2 = dx * dx + dy * dy;
          if (gap2 > radius2) continue;
          const priority = sim.autoTargetPriority(c);
          if (priority > bestPriority) continue;
          if (priority === bestPriority && (gap2 > bestDist || (gap2 === bestDist && k >= bestIdx))) continue;
          if (hasCanTarget && !sim.canTarget(u, c)) continue;
          if (c.id === ignId) {
            if (ignA) {
              const ax = c.x - ignA.x, ay = c.y - ignA.y;
              if (ax * ax + ay * ay > radius2 * 0.8) continue;
            }
            state.ignoredId = null; state.ignoredAnchor = null;
          }
          if (!sim.autoTargetReachable(u, c)) continue;
          best = c; bestPriority = priority; bestDist = gap2; bestIdx = k;
        }
      }
    }
    return best;
  }
}

/* Persistent spatial grid over standing buildings (rebuilt only when s.buildings identity or length changes). */
export class BuildingSpatialGrid {
  constructor(cellSize = 192) {
    this.cellSize = cellSize;
    this.cols = 0;
    this.rows = 0;
    this.worldW = 0;
    this.worldH = 0;
    this.ref = null;
    this.len = -1;
    this.profile = null;
    this.cells = null;
    this.snapId = null;
    this.snapX = null;
    this.snapY = null;
    this.snapKind = null;
    this.bbByKind = new Map();
  }

  ensure(buildings, defs, profiles, worldW, worldH) {
    const n = buildings.length;
    if (this.ref === buildings && this.len === n && this.profile === profiles && this.worldW === worldW && this.worldH === worldH && this.cells) {
      let same = true;
      const sid = this.snapId, sx = this.snapX, sy = this.snapY, sk = this.snapKind;
      for (let i = 0; i < n; i++) {
        const b = buildings[i];
        if (b.id !== sid[i] || b.x !== sx[i] || b.y !== sy[i] || b.kind !== sk[i]) { same = false; break; }
      }
      if (same) return this;
    }
    this.ref = buildings;
    this.len = n;
    this.worldW = worldW;
    this.worldH = worldH;
    if (this.profile !== profiles) { this.profile = profiles; this.bbByKind.clear(); }
    const cs = this.cellSize;
    const cols = Math.ceil(worldW / cs) + 2;
    const rows = Math.ceil(worldH / cs) + 2;
    this.cols = cols;
    this.rows = rows;
    const sid = (!this.snapId || this.snapId.length < n) ? (this.snapId = new Int32Array(Math.max(64, n))) : this.snapId;
    const sx = (!this.snapX || this.snapX.length < n) ? (this.snapX = new Float64Array(Math.max(64, n))) : this.snapX;
    const sy = (!this.snapY || this.snapY.length < n) ? (this.snapY = new Float64Array(Math.max(64, n))) : this.snapY;
    const sk = (this.snapKind = new Array(n));
    const cells = new Map();
    for (let i = 0; i < n; i++) {
      const b = buildings[i];
      sid[i] = b.id; sx[i] = b.x; sy[i] = b.y; sk[i] = b.kind;
      const bb = this.bound(b.kind, defs, profiles);
      const x0 = Math.max(0, Math.floor((b.x - bb) / cs) + 1);
      const x1 = Math.min(cols - 1, Math.floor((b.x + bb) / cs) + 1);
      const y0 = Math.max(0, Math.floor((b.y - bb) / cs) + 1);
      const y1 = Math.min(rows - 1, Math.floor((b.y + bb) / cs) + 1);
      for (let gy = y0; gy <= y1; gy++) {
        const rowOff = gy * cols;
        for (let gx = x0; gx <= x1; gx++) {
          const key = rowOff + gx;
          let arr = cells.get(key);
          if (!arr) cells.set(key, arr = []);
          arr.push(b);
        }
      }
    }
    this.cells = cells;
    return this;
  }

  bound(kind, defs, profiles) {
    let bb = this.bbByKind.get(kind);
    if (bb === undefined) {
      const k = defs[kind], kw = profiles?.sizes[kind]?.[0] || k.r * 2;
      bb = Math.max(57, k.r + 18, kw * 0.4 + 18) + 1;
      this.bbByKind.set(kind, bb);
    }
    return bb;
  }

  at(x, y) {
    const cs = this.cellSize;
    let cx = Math.floor(x / cs) + 1;
    let cy = Math.floor(y / cs) + 1;
    if (cx < 0) cx = 0; else if (cx >= this.cols) cx = this.cols - 1;
    if (cy < 0) cy = 0; else if (cy >= this.rows) cy = this.rows - 1;
    return this.cells.get(cy * this.cols + cx) || null;
  }
}
