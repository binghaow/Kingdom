# P5 a9b8721 review — publication blocked

Reviewer: Codex, 2026-11-28 (America/New_York). No separate agents.

## Scope and isolation

- Original checkout: `frontier-android-playtest`, clean branch `gemini/p5-thousand-units`, HEAD `a9b8721f2cc2a58d96c918e951d8e5505806c68a`; left unchanged.
- Remote main fetched and verified `6019b3b3ec14589b53c75db1e4a0eda103968fa5`. It already contains the cherry-pick of P4 `9dd10ce` and its review fixes; reapplying the original P4 would be inappropriate. The previous P4 findings/fixes are recorded in `docs/p4/review-9dd10ce.md`.
- Independent candidate: branch `codex/p5-review-main-a9b8721` in the existing `frontier-p4-release` worktree, commit `f4620f5b247a2d6946488eb67c3dc4ca69d39e42`. Only P5 `a9b8721` was newly cherry-picked with `-x`. The check-all conflict was resolved by retaining all main checks plus `check-p5-spatial-flow.cjs`; generated packages were rebuilt from source.
- `314672c` is NOT an ancestor. P4 frame/prediction/save source files have no diff from main (`src/sim/frames.js`, `src/sim/host.js`, `src/net/worker-lockstep.js`, `src/net/saves.js`, `public/network-ui.js`). No Android/dashboard ancestry was merged.
- main and the public Site have not been changed for this P5 review. Site remains the previously published P4 release.

## P1 — flow-field activation makes paths depend on unsaved cache history

Locations: `public/engine.js` `findPath()`, `src/core/flow-field.js` `FlowFieldCache.acquire()/build()/trace()`.

The first queries use A*, but after 16 cache misses for a goal the code uses reverse-Dijkstra directions. Equal cost does not imply the same waypoint sequence. `_flowFields`/its query counts are not serialized in snapshots or saves. A running peer and a freshly restored peer can therefore choose different future paths from identical serialized state and commands.

Reproduced against the actual P5 `Sim.prototype.findPath`, on an open 20×20 navigation grid (48 px cells), simulation time 1. Warm one instance with 16 distinct start cells to goal (18,18), then query start (1,2); query the same path on a cold instance. Serialized state is identical. At waypoint index 15:

- Warm: `(840, 888)`.
- Cold: `(840, 840)`.

Both reach `(888,888)`, but subsequent positions/state checksums can differ. The existing test comparing optimal costs does not establish cache purity or snapshot compatibility. Three uninterrupted runs with the same cache history also do not test this boundary.

Required before release: make route selection independent of optimization-cache history, or introduce an explicitly versioned, persisted algorithm decision with legacy replay/save support. Add cold/warm and uninterrupted-vs-snapshot tests with large same-target groups. Do not merely re-record the four short fixtures or serialize an arbitrary warm cache as a substitute for specifying the deterministic algorithm.

## P1 — unit-grid validity misses unload/position changes before engine.clock

Locations: `public/engine.js` `unitGrid()`, `public/wildlands.js` `sysWildlife()`, `public/worlds.js` `sysMonsters()`, `public/empires.js` `unload()`.

Grid reuse checks only `_ticks` and unit count. Commands execute before wildlife/monster systems and before `engine.clock` increments `_ticks`. Unloading changes `embarkedOn` and coordinates without changing array length; the previous collision grid can still omit the newly unloaded unit. A restored instance builds a fresh index and sees it.

Minimal reproduction using the real `unitGrid()` and `nearestUnit()`: warm a grid at `_ticks=3` with infantry #42 embarked; clear `embarkedOn` as unload does, retaining tick and array length. Compare with a cold instance made from the now-identical serialized state. At the unit's coordinates, radius 100:

- Warm grid target: `null`.
- Cold/restored grid target: `42`.

Required before release: rebuild/invalidate at a well-defined point after command application and before the first query, and cover unload/load/teleport/replacement, not only count changes. Test both indices and the resulting simulation decisions after snapshot resume.

## Evidence and validation status

- `npm run build`: PASS. Rebuilt commands 28.5 KiB, core 108.2 KiB, Worker 733.9 KiB; dist completed. Source P4 review fixes were retained.
- Failed cache-purity reproduction and raw results: `check-p5-review.cjs`, `.local/p5-cache-purity.cjs`, `.local/p5-review/cache-purity.json`. Two identical-state cache-history discrepancies were actually observed; these are not hypothetical findings. `node check-p5-review.cjs` reports both boundaries and is expected to fail on this candidate until the implementation is corrected.
- Independent short CPU scheduling probe (100 million integer operations, three repeats): wall 332.70/310.09/319.03 ms; CPU 328/328/297 ms; CPU/wall ratios 0.986/1.058/0.931. This does not prove absence of sustained throttling.
- A sequential evidence runner was started at 2026-11-29T01:59:12Z, PID 12348, initially running the original `node scripts/perf/scale-1000.cjs 600` in PID 15896. It did not return a result while basic process/status reads also became unresponsive. The ordinary-priority benchmark process had accumulated only 30.5 CPU seconds (working set 94 MB) when observed. Both PID 15896 and runner PID 12348 were explicitly terminated, with successful termination confirmed; terminal exited 1. Do not interpret stale `running` JSON as progress or a completed measurement. Logs/status: `.local/p5-review/`. The machine had approximately 2.6 GB free physical RAM out of 15.6 GB; scheduling/I/O conditions were not a reliable sustained-unthrottled reference environment.
- **No completed 600-step mean/p95 or subsystem profile has been obtained yet.** The proposed `~9.6 ms` in the P5 author's progress document is an estimate from a different machine, not this review's direct measurement and not an 8 ms acceptance result.
- Full `node check-all.cjs`, `scripts/sim-worker/play-smoke.cjs`, artifact check and full release-check are **not claimed completed or passed** by this note. The evidence runner stops authorizing nothing even if individual old checks pass; both review defects independently block publication.
- GitHub CLI is unavailable on this machine. A sustained-unthrottled reference host/CI entry point has been requested from the owner; do not fabricate remote results or estimated absolute timings while that input is missing.

## Performance acceptance and next step

Use a reliably responsive, sustained-unthrottled runner, record machine/Node/power/load, run the original 600-step benchmark, and separately profile the same scene (with instrumentation overhead disclosed). Report wall-clock mean/p95 directly; never divide CPU or wall time by another machine's speedup to invent an 8 ms result. If mean remains above 8 ms, provide named-system and movement/path/collision/fog/AI cost breakdowns before choosing the next ECS/SoA work.

Repair cache purity and snapshot-resume correctness before approving P5 or advancing an unverified result as a released optimization. Source review found no new dependencies, permissions, assets, analytics or network collection. Physical Safari/iPhone/iPad checks remain unverified.
