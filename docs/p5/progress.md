# P5 第一阶段进展与确定性修复报告（`codex/p5-review-main-a9b8721`）

基线：`main` `6019b3b`（已包含 P4 `9dd10ce` 及 Codex P4 审查修复）→ P5 第一阶段 cherry-pick `f4620f5` → Codex 审查 `dde9da7`（`docs/p5/review-a9b8721.md`）→ 本次确定性修复与完整实测。

---

## 1. 针对 Codex 审查（`dde9da7`）两项 P1 确定性问题的修复

### 1.1 寻路缓存冷热一致性（`public/engine.js`、`src/core/flow-field.js`）
- **问题根因**：原 `findPath()` 在热缓存达到 16 次查询后从 `findPathAStar` 切换到 `FlowFieldCache` 逆向 Dijkstra；两者在等代价斜向路径上平局规则不同，且缓存热度不进存档/快照，导致相同序列化状态下冷、热实例生成不同路点（`check-p5-review.cjs` 复现：热 `(840, 888)` vs 冷 `(840, 840)`）。
- **修复**：
  - 移除 `engine.js` `findPath()` 按缓存热度切换寻路算法的分支，改为**纯结果缓存**：以不可变静态导航网格 `g` 为键的 `WeakMap(g -> Map)`（上限 4,096 条，开放目标格用整数键 `start * total + end`，阻塞目标格用 `start + ':' + tx + ',' + ty`），仅缓存 `findPathAStar()` 的精确返回结果；同时保留与 `findPathAStar()` 一致的 `pathRegions()` 不可达快速返回。
  - `src/core/flow-field.js` 升级为精确整数八向代价（`ORTHO = 100000`, `DIAG = 141421`）与规范 `min(fwdDir)` 平局规则，供独立模块测试与未来 P5 第二阶段若引入显式版本化寻路算法时复用，但在本阶段不介入 `engine.js` 运行期路径选择。
  - **保证**：缓存只影响速度、绝不改变路点；冷/热缓存与存档/锁步快照恢复后路径及状态校验和逐位一致，全部 4 份 60 s 标准录像与 3 份 `/consistency.html` 设备一致性录像零修改通过。

### 1.2 空间索引在卸载、装载、传送与原地替换后的有效性（`src/core/spatial.js`、`public/engine.js`、`public/empires.js`、`public/siege.js`、`public/campaign.js`）
- **问题根因**：原 `unitGrid()` 仅检查 `_ticks` 与 `s.units.length`。命令队列（`drainCommands`）在 `wildlife`/`monsters` 之前、`engine.clock` 增加 `_ticks` 之前执行；运输船/飞艇卸载只修改 `embarkedOn` 与坐标、不改变数组长度与 `_ticks`，导致热索引漏掉刚卸载的单位（`check-p5-review.cjs` 复现：热 `null` vs 冷 `42`）。
- **修复**：
  - `UnitSpatialGrid` 新增 `id` / `cell` 列数组与 `ensure(units, defs, worldW, worldH, force)`：复用前在单次 TypedArray 循环中校验 `units` 引用、长度、世界尺寸及每个单位的活跃状态（`hp > 0 && !embarkedOn`）、`id` 与 128 px 网格格索引，任一变化立即重建。因此无论通过命令队列、`unload()`、`board()`、`freeSpawn()`、碰撞分离跨格推进还是外部直接修改状态，热索引都与同状态重建的冷索引 100% 一致。
  - 同步在 `drainCommands`、`freeSpawn`、`board`、`unload`、`loadPassenger` 中调用 `invalidateUnitGrid()` 显式标记 `_unitGridDirty` 与 `_rosterGridDirty`。
  - `BuildingSpatialGrid.ensure()` 增加建筑 `id / x / y / kind` 校验，覆盖同长度原地移动或替换建筑的边界。
  - `RosterSpatialGrid.ensure()` 保持按步/名册版本/显式失效重建（保留 `AUTO_SCAN_SLACK = 64` 避免 `sysUnits` 内 96 次/步重复重建）。

### 1.3 补充回归测试（`check-p5-spatial-flow.cjs`，不改动 `check-p5-review.cjs`）
- `check-p5-review.cjs` 保持原样未改，作为独立审查复现测试直接通过。
- `check-p5-spatial-flow.cjs` 新增：
  - `coast_l` 24 次预热 vs 冷实例 20 组随机起点 `findPath()` 逐路点一致断言；
  - 80 单位同目标群体 `NetworkSim` 锁步快照（`networkPersistent` → `networkHydrate`）热/冷对等体连续推进 80 步逐 20 步校验和与路径一致，以及单机 `serialize()` → `new K.Sim()` 热/冷一致性；
  - 直接修改卸载、命令队列 `unload`（`drainCommands` 在 `engine.clock` 前执行）、装载（`board`）、传送（`+500 px`）、同长度原地单位替换与建筑替换后的空间索引及后续 30 步校验和一致。

---

## 2. 本机实测性能报告（无跨机器估算）

### 2.1 测试环境
- **CPU**：13th Gen Intel(R) Core(TM) i7-13620H（16 逻辑核，2918 MHz 基准）
- **系统**：Windows `win32 x64`（`10.0.26200`），总内存 15.64 GB（测试时可用约 2.93 GB）
- **运行时**：Node.js `v24.19.0`，Playwright 内置 Chromium（`chromium-1255`）
- **说明**：以下全部为本机直接实测的墙钟耗时（ms），未使用跨机器换算或估算替代实测。

### 2.2 1,000 单位规模实测（目标：`mean ≤ 8 ms`、`p95 ≤ 16 ms`）

场景：`scripts/perf/scale-1000.cjs 600`（`coast_l`，5 国 × 200 单位 = 1,005 起始单位，分 8 路战斗编组对冲，迷雾开，AI 开，600 步 = 30 s 游戏时间）：

| 来源 | 样本 | 结束单位数 | mean (ms) | p50 (ms) | p95 (ms) | max (ms) | >40 ms（20 步后） | maxSteady (ms) | 校验和 | 是否达标 |
|---|---|---:|---:|---:|---:|---:|---:|---:|---|---|
| `node scripts/perf/scale-1000.cjs 600` | 单次 600 步 | 842 | **18.69** | 17.49 | **24.55** | 451.83 | 2（全程 4） | 52.00 | `8e81efe5` | **未达标**（mean 超 2.34×，p95 超 1.53×） |
| `npm run release-check`（P1 节） | 600 步 × 3 中位数 | 842 | **19.28** | 18.25 | **25.58** | 453.90 | 4（全程 6） | 54.38 | `8e81efe5`（3 次一致） | **未达标**（mean 超 2.41×，p95 超 1.60×） |

- **400 单位档参考（同次 `release-check` 实测）**：
  - `sim-scaling` 405 单位：`mean 8.63 ms`, `p50 7.53 ms`, `p95 12.32 ms`（55 → 405 单位增长指数 `meanMs 0.50`, `p95 0.35`, `collision 1.32`）。
  - `late-game` 397 单位（600 步 × 3 中位数）：`mean 8.67 ms`, `p50 7.27 ms`, `p95 12.77 ms`, `>40 ms steady: 1`（`45df25f4`）。

### 2.3 1,005 单位各系统与热函数实际耗时分项（供 P5 第二阶段决策）

测试口径：与 `scale-1000.cjs` 完全相同的初始局面（1,005 单位，20 步 JIT 预热后统计 200 步，开启 opt-in `sim.profileSystems(true)` 及 9 个实例方法计时包装；含插桩开销后整步 `instrumentedMeanMs = 17.22 ms`, `instrumentedP50 = 16.19 ms`, `instrumentedP95 = 24.46 ms`，原始 JSON 见 `docs/p5/review-fix-report.json`）：

#### 按管线系统（Top 15）

| 系统 | 均值 (ms/步) | 占比 | 最大 (ms) |
|---|---:|---:|---:|
| `units` | **10.436** | **60.6%** | 21.01 |
| `collision` | **2.180** | **12.7%** | 9.16 |
| `fog` | **0.839** | **4.9%** | 9.34 |
| `buildings` | 0.597 | 3.5% | 2.09 |
| `facing` | 0.382 | 2.2% | 0.85 |
| `ai.turns` | 0.283 | 1.6% | 35.21 |
| `wildlife` | 0.250 | 1.5% | 0.54 |
| `ai.humanlike` | 0.239 | 1.4% | 4.86 |
| `monsters+lastKnown` | 0.232 | 1.3% | 1.00 |
| `work.facing` | 0.207 | 1.2% | 1.35 |
| `boarding+bombs+stats` | 0.151 | 0.9% | 0.77 |
| `trade+relics` | 0.143 | 0.8% | 0.27 |
| `commands` | 0.110 | 0.6% | 11.64 |
| `engineers+medicine+trade` | 0.099 | 0.6% | 0.42 |
| `companions+ai.cooperation` | 0.099 | 0.6% | 2.07 |

#### 按热点子函数（含子调用，inclusive）

| 函数 | 均值 (ms/步) | 调用次数/步 | 说明 |
|---|---:|---:|---|
| `walk` | **7.901** | 712.8 | 含 `findPath`（2.889）与 `blocked`（1.940），其余约 3.07 ms 为多继承派发、步进、漂移/卡住检测与对象属性访问 |
| `findPath` / `findPathAStar` | **2.889 / 2.723** | 8.7 / 7.1 | 纯 A* 寻路，移除非缓存纯流场后的实际寻路成本 |
| `separateCrowd` | **2.176** | 1.0 | `UnitSpatialGrid` 碰撞分离（`collision` 系统主体） |
| `blocked` | **1.940** | 1,097.6 | 靠近建筑/地形边界时的 2 px 步进采样 |
| `acquireAutoTarget` | 0.879 | 834.1 | `RosterSpatialGrid` 索敌 |
| `gatherTick` | 0.866 | 165.0 | 村民采集逻辑（含采集单位 `walk`） |
| `updateFog` | 0.832 | 0.5 | 每步半个周期增量迷雾更新 |
| `unitGrid` | 0.806 | 7.0 | 7 次/步的 `UnitSpatialGrid.ensure()` 实时校验与必要重建 |

- **P5 第二阶段优化方向结论**：当前 1,005 单位单步约 18.7–19.3 ms，距 `≤ 8 ms` 目标仍差约 10–11 ms，核心集中在三块：
  1. `units / walk`（~10.4 ms，占 60.6%）：其中纯 A* 占 ~2.7 ms（若引入**显式版本化的规范寻路算法 + 同目标流场**可压至 <0.5 ms，同时保持冷热一致与旧录像兼容）；其余 ~5 ms 在 `walk()` 多层继承调用（`fortification -> siege -> navigate -> engine`）与单位对象分散字段访问（完整 ECS/SoA 位置/状态列数组可继续压缩）。
  2. `collision`（~2.2 ms，占 12.7%，增长指数 `1.32`）：主要在 `Math.hypot`、密集局部对排序与推挤时反复调用 `sim.blocked()`。
  3. `unitGrid`（~0.8 ms）+ `fog`（~0.84 ms）+ 其余 30+ 管线系统遍历全量 `s.units`（合计 ~2.5 ms）：适合在 P5 第二阶段改用按类型分桶/活跃索引（如仅遍历英雄/工程师/运输船/飞行单位列表）避免每个系统扫 1,000 单位。

---

## 3. 完整门禁验证结果（全部实跑于本机）

| 命令 | 结果 | 摘要 / 报告 |
|---|---|---|
| `node check-p5-review.cjs` | **PASS** | `flow.samePath: true (firstDifferentIndex: -1)`，`unload: hotTarget 42 === coldTarget 42` |
| `npm run build` | **PASS** | `kingdom-commands.js`（32.2 KiB）、`kingdom-core.js`（108.2 KiB）、`sim-worker.js`（738.1 KiB）、Worker 31 模块与 `dist/` |
| `node check-all.cjs` | **PASS** | 全部 74 项回归检查（含 `check-p5-spatial-flow`、`check-p4-review`、`check-sim-worker` 含浏览器冒烟、`check-consistency-page` 手机/桌面 Chromium、`check-lockstep` / `worker` / `resilience` / `restore`）退出码 0 |
| `node scripts/perf/scale-1000.cjs 600` | **完成（未达 8 ms 目标）** | `mean 18.69 ms`, `p50 17.49 ms`, `p95 24.55 ms`, `max 451.83 ms`, `over40Steady 2`, `checksum 8e81efe5` |
| `node scripts/sim-worker/play-smoke.cjs` | **PASS** | `applyMsMean 0.37 ms`, `mismatches 0`, `fallback null`, `coast_s-2p` 浏览器 Worker 回放 `1200:1295b3dc` 一致 |
| `node check-artifact.cjs` | **PASS** | `dist/client`、`consistency.html`、Worker 与 D1 清单、`dist` 核心包一致 |
| `npm run release-check` | **WARN（0 FAIL）** | 5 PASS / 3 INFO / 2 WARN / 0 FAIL（1737 s）；完整报告：[2026-11-29-dde9da7.md](../release-reports/2026-11-29-dde9da7.md) 与 `.json`（2 条 WARN 为跨平台基线 win32/v24 vs linux/v22 与 1,005 单位 >40 ms 步记录项） |

---

## 4. 隔离范围、合规与未验证项

- **范围隔离**：仅在 `codex/p5-review-main-a9b8721`（基于 `main 6019b3b`）上修复；保留 `main` 全部 P4 审查修复（`src/sim/frames.js`、`src/sim/host.js`、`src/net/worker-lockstep.js`、`src/net/saves.js`、`public/network-ui.js` 零改动），未合并 `gemini/p5-thousand-units`，未带入 `314672c` 的 Android/dashboard 草稿；未推 `main`、未部署。
- **合规影响**：无新增权限、无新增第三方依赖、无新增网络请求或数据采集。
- **仍未验证项**：真机（iPhone / iPad Safari `/consistency.html` 与 `?perf=1` 帧率/发热/内存）、同机 `main 6019b3b` 重建基线后的完整 `release-check`、`check-lockstep.cjs`（需 loopback 端口）、线上 Cloudflare Worker / D1 实网联机。

---

## 5. 2026-11-29 联机卡顿复盘、系统性整改与 P5 收口交接（供 Claude Code / Codex 审阅与上线测试）

### 5.1 事故根因与门禁堵漏（`f1255c2`）
- **联机反向优化根因**：原 P5 `public/siege.js` `terrainClass(sea)` 在任意 `Sim` 实例 `_ticks > 0` 后的首次 `blocked()` / `walk()` 同步扫描全图 5 采样（5–11 万次 `blockedTerrain`），且仅缓存于当前实例、未排除服务端短命 hydrate 实例（`_navRoom`）。导致联机服务端轮询从 P4 的 39/100 ms 暴涨至 246/466 ms（4.7×–6.3× 退化），锁步开局/快照恢复第 1 步亦卡顿 230 ms。
- **门禁盲区**：`scripts/release/release-check.cjs` 在跨平台基线不匹配时仅报 `WARN` 并跳过全部退化判定输出 `0 FAIL`，掩盖了联机退化。
- **整改措施**：
  1. `public/siege.js` 热路径改用只读 `terrainClassReady(sea)`；`_navRoom` 服务端实例禁用建表；长命实例在 `_ticks >= 5` 后通过 `prewarmTerrain()` 按 4 行/步（mask）+ 2 行/步（class）渐进预热，且仅在海战规模（`seaCount >= 24`）时预热海域。
  2. `public/engine.js` + `public/campaign.js`：`UnitSpatialGrid` 步内管线化 O(1) 复用（步外直接修改仍走 `ensure()` 全校验）；新增按 `(s.units, length)` 缓存的 `unitBuckets()` 消除 8 个管线系统每步全量空扫。
  3. `scripts/release/net-cost.cjs` + `scripts/release/release-check.cjs`：跨平台基线不匹配默认判 **FAIL**；新增 4 项联机绝对红线（锁步 4 人 `coast_l` 开局/快照恢复首步 ≤ 100 ms，2 人/4 人服务端缓存命中首步 ≤ 100 ms）。

### 5.2 第二批低风险 P5 加速与显式版本化流场（`d5624dd`、`8b09c8b`）
- `d5624dd`：`public/fortification.js` 新增开阔地陆军单层平铺 `walk()` 快路径（兼容 `PATH_REFRESH` 耗尽，实测命中率 **66.6%**，稳态 `units` 由 30.92 → 22.20 ms，`-28%`）；`public/frontier-v40.js` 新增每步阵营/学说元数据缓存并令 `heroes()`/`balloons()` 改走 `unitBuckets()`；`public/engine.js` `acquireAutoTarget()` 无目标未到期 O(1) 返回；`src/core/spatial.js` `separateCrowd()` 增加 AABB 预剔除与内格 O(1) 检测。
- `8b09c8b`：`src/core/flow-field.js` 新增无热度依赖的 `getOrBuild()`；`public/engine.js` 支持显式版本化 `s.pathAlgo = 2`（仅依据序列化状态 `s.units` 中共享开放目标格单位数 `>= 8` 决定是否走规范流场，冷热与快照恢复 100% 逐位一致；旧录像与旧存档保持 `pathAlgo !== 2` 走原 A* 零改动）。

### 5.3 同机前后实测汇总（本地 Node / 内存 SQLite 模拟，非真机/线上）
| 指标 | P4 (`de69e56`) | P5 整改前 (`dde9da7`) | 整改后 (`f1255c2..8b09c8b`) |
|---|---:|---:|---:|
| 2 人开局 服务端 CPU/轮询（缓存首步） | 39.0 ms (0 ms) | 246.1 ms (188 ms) | **35.4 ms (0 ms)** |
| 4 人开局 服务端 CPU/轮询（缓存首步） | 100.0 ms (15 ms) | 466.5 ms (407 ms) | **81.5 ms (0 ms)** |
| 4 人 t~180s 服务端 CPU/轮询（缓存首步） | 177.4 ms (31 ms) | 511.8 ms (453 ms) | **160.4 ms (16 ms)** |
| 4 人并发冲突 每轮同时到达 CPU | 1303.4 ms | 2516.8 ms | **934.8 ms** |
| 4 人 `coast_l` 锁步开局 / 快照恢复第 1 步 | 未测 | 230.0 ms / — | **31.5 ms / 6.5 ms**（红线 ≤100 ms PASS） |
| 1,005 单位 `scale-1000.cjs 600`（同热态 `pathAlgo=1` vs `2`） | 128.89 ms (max 867.7) | 18.69 ms (max 451.8，冷机满频) | `pathAlgo=1`: 36.11 ms / `pathAlgo=2`: **27.63 ms (-23.5%), over40Steady 157→45 (-71%), max 96.88 ms**（降频热态；`pathAlgo=1` 校验和 `8e81efe5` 逐位一致） |

### 5.4 P5 收口架构取舍与交接检查单
- **架构取舍**：见 `docs/architecture/decisions.md`（2026-11-29 条目）——经项目负责人确认，P5 收口于当前 80/20 甜点区，不强行将 21 层 Sim 子类全量重写为 ECS/SoA，后续精力转向联机实测稳定、P4 `?simWorker=1` 默认化与 P6 WebGL 渲染/内存治理。
- **交接定位**：
  - 工作树：`frontier-p4-release`
  - 分支：`codex/p5-review-main-a9b8721`（基于 `main 6019b3b`，未合并 `main`，未部署）
  - 核心提交：`af211d8` → `f1255c2` → `d5624dd` → `8b09c8b` → 本文档提交
- **已通过验证**：`npm run build`、`check-p5-review.cjs`、`check-p5-spatial-flow.cjs`（含 `pathAlgo 1 & 2` 80 单位冷/热快照恢复与 `_navRoom`/锁步非阻塞断言）、`check-replay.cjs`（4 份 60 s 录像 + 重录逐位一致）、`check-lockstep-worker.cjs`（220 轮 + 快照恢复逐位一致）、`check-artifact.cjs`、`release-check --only net --quick`（4 项联机红线全 PASS）。
- **待审阅与上线前必做项（供 Claude Code / Codex）**：
  1. 代码审阅：`git diff 6019b3b..HEAD`（重点核对 `siege.js` `prewarmTerrain`/`terrainClassReady`、`fortification.js` `walk()` 平铺快路径、`engine.js` `pathAlgo=2` 与 `unitGrid` 管线同步、`release-check.cjs` 联机红线）。
  2. 端口放行环境运行完整 `node check-all.cjs`（含需 loopback 端口的 `check-lockstep.cjs`）。
  3. 在目标发版机上先切 `main (6019b3b)` 重建同机 `baseline.json`，再在当前提交跑完整 `npm run release-check`（须 0 FAIL）。
  4. 上线测试验证：真机 Safari/iPhone/iPad `/consistency.html`、双设备实网锁步联机延迟与重连、线上 Cloudflare Worker / D1 实网表现。

### 5.5 交接审阅发现的阻断项

- `straits`（seed 4242，陆地坐标 3649, 2848）在旧采样分类表中被标为不可通行，精确地形检查返回可通行。固定采样会漏掉曲线穿过格子内部的情况。分类现在仅加速能用几何边界证明整格可通行的陆地，水域与其余地带走精确检查。预热继续分行推进，服务端短命实例不建此分类表。
- 步内移动与碰撞推挤后，旧单位索引可能仍按移动前的格子查询。单位查询恢复对当前成员和格子的校验。开阔地平铺步进仅在已有同目标寻路记录时使用，路由预算复用引擎的 `PATH_REFRESH`。
- 同一步中存活、登船、目标位置或命令可变化。流场启用条件现按调用时的状态判断，达到八个匹配单位即停止扫描。只复用规范流场计算结果。国家学说修正也从当前科技状态读取。
- 联机绝对红线对缺失或非有限测量判失败。锁步开局和恢复测量走真实 `LockstepClient` 构造与验哈希的快照加载入口，首步计时与初始化分别记录。同机基线可单独指定路径。
