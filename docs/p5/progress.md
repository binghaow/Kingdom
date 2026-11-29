# P5 千兵规模进展（`gemini/p5-thousand-units`）

基线提交：`9dd10ce`（`gemini/p4-lockstep-worker`，含 `main d1dfb30` + `codex/android-playtest 314672c` + P4 4c-2）。

本阶段在不改变现有玩法、不新增 `index.html` `<script>` 标签、不破坏 4 份标准录像校验值与存档兼容性的前提下，完成 P5 核心数据结构、空间索引、同目标流场寻路、AI 计算预算与热路径去分配改造。

---

## 1. 已完成改造

### 1.1 TypedArray SoA 空间网格统一服务（`src/core/spatial.js`，打包进 `public/kingdom-commands.js`）
- **`UnitSpatialGrid`（128 px 均匀网格）**：采用平铺 `Int32Array` 计数链表与 `Float64Array` 位置/半径列数组（按逆序插入保持严格升序单位索引）；取代原先每步分配大量临时数组与 Map 桶的碰撞/邻近查询，覆盖：
  - `engine.js` `separateCrowd()`（逐对顺序与浮点结果 100% 逐位一致，`check-collision-grid.cjs` 100 场景通过）
  - `engine.js` `walk()` 拥堵侧移判定（`isCrowded`）与 `sysBuildings()` 箭塔/要塞索敌（`nearestUnit`）
  - `worlds.js` `sysMonsters()` / `sysWorlds()` 主城遇袭预警、`wildlands.js` `sysWildlife()`
- **`RosterSpatialGrid`（256 px 均匀网格）**：`Float64Array` 坐标列 + `Int8Array` 阵营列 + `Int32Array` 链表，`findBestTarget()` 零临时对象、零排序扫描并严格保留原名册索引平局规则（`engine.js` `acquireAutoTarget()` / `autoTargetNear()`）。
- **`BuildingSpatialGrid`（192 px 持久建筑空间网格）**：仅在 `s.buildings` 引用或长度变化时重建，缓存按建筑类型计算的包络半径（`siege.js` `buildingGrid()` / `buildingClear()` / `blockedBuildings()`）。

### 1.2 同目标群体流场寻路（`src/core/flow-field.js` + `public/engine.js`）
- **`FlowFieldCache`（`threshold: 16`, `window: 2 s`, `maxFields: 16`）**：
  - 使用 `WeakMap` 绑定静态 `Uint8Array` 导航网格实例：建筑增删更换网格时自动失效，单位移动永不失效。
  - 仅在 2 秒窗口内达到 16 次以上不同起点对同一目标格查询（高于全图逆向 Dijkstra 与单次 A* 的盈亏平衡点）时构建紧凑 `Int8Array` 方向场（每格 1 字节，严格遵守与 `engine.js` A* 相同的禁止斜穿墙角规则），后续任意起点以 `O(pathLength)` 零扩展回溯最优路径。
  - 小股部队和 60 s 标准录像不触发多余全图搜索；1,005 单位 8 路推进场景仅构建 **7 张流场即命中 670 次路径追踪**。
- **`engine.js` A* 堆优化**：`Heap` 改为可扩容 `Int32Array` / `Float64Array` 二叉堆，消除寻路过程中的数组分配与 GC。

### 1.3 确定性地形分类器与步进快速通道（`public/siege.js` + `public/fortification.js` + `public/worlds.js`）
- **`terrainClass(sea)`**：48 px 精确地形格分类（`0 = 内陆/内水完全通行`、`1 = 完全阻挡`、`2 = 边界回退精确 blockedTerrain`），在 9 张地图 × 10,000 随机点（共 90,000 点，含陆地与水域）上 100% 逐点一致，91.5% 点 O(1) 命中。
- **`segmentInteriorFree()` 与无城墙快速通道**：在无城墙且步进起止外包矩形内所有 48 px 格均为 `0` 且覆盖的 192 px 建筑格为空时，数学保证整段无阻挡，跳过每 2 px 一次的 `blocked()` 采样循环；`fortification.js` 在无城墙时直接走 `workWalk()`，避免每步分配与刷新。
- **`worlds.js`**：消除地形几何函数（`insideXY` / `island` / `bridge` / `water` / `rocky` / `sightBlockedXY`）中的 `{x, y}` 临时对象和 `Math.hypot`；`updateFog()` 避免每 0.5 s 重复拷贝未变化可见资源点；`view(team)` 改直循环减少 `.filter()` 与展开拷贝。

### 1.4 确定性 AI 计算预算与热路径去分配
- **`ai-humanlike.js`**：
  - `aiHumanTurn()` 增加确定性每步 AI 预算：每步最多 1 个电脑座位执行 `aiDefend`、最多 1 个座位执行 `aiMicro`（同一步到期的其余座位自动顺延到 0.05 s 后的下一步执行），避免多方混战时所有 AI 同帧扫描。
  - `aiLocalPower()` / `aiMicro()` / `aiDefend()` 增加包围盒与平方距离剪枝（行为逐位不变）。
- **扁平化 `stat()` 与零无效重建**：
  - `frontier-v40.js` 对 `speed` / `range` / `damage` / `armor` 四个高频键提供单层扁平快路径（经测试在 2,700 组 `(兵种 × 阵营 × 键)` 上与原 9 层 `super.stat()` 链 100% 一致，含国家/科技/学说/光环/气球/宝藏/buff/负重），并加 `O(1)` 英雄光环与气球存在标记。
  - `engine.js` `sysCleanup()` 与 `empires.js` `sysEmpires()` 仅在实际存在死亡/耗尽实体时才替换 `s.units` / `s.buildings` / `s.nodes`，避免每步无意义重建 1,800+ 项 `byId()` Map 与 `BuildingSpatialGrid`。
  - `commander.js` `sysFacingCapture` / `sysFacing` 改为复用 `Int32Array` / `Float64Array` 双指针归并；`direction.js` / `tactics.js` / `campaign.js` / `dynasties.js` 消除每步每单位的数组与对象分配。

---

## 2. 实测数据与环境说明

> **环境诚实标注**：以下均为**本机 Windows Node.js（v24.19.0）沙盒无渲染实测**。本机沙盒下持续高 CPU 会触发系统/沙盒调度限流，导致单进程 `hrtime` 墙钟时间比实际 CPU 耗时放大 5–10×；因此下面同时给出**不受调度暂停干扰的进程 CPU 耗时（`process.cpuUsage()` 总 CPU ÷ 步数）**，用于精确衡量 BEFORE（`9dd10ce`）与 AFTER（`gemini/p5-thousand-units`）的真实计算开销变化。**尚未在未限流参考 Linux 主机上跑完整 `release-check`，亦未做真机（iPhone / iPad / Safari / Android）验证。**

### 2.1 BEFORE（`9dd10ce`）vs AFTER（P5）跨规模进程 CPU 耗时对比

场景：`scripts/perf/scale-1000.cjs` 同款配置（`coast_l`、5 国、8 路战斗编组对冲、迷雾开、AI 开，20 步 JIT 预热后统计 100 步；1,005 单位档统计 150 步；同进程交替加载基线 JS 与当前代码）：

| 实测单位数 | BEFORE CPU 均值 (ms/步) | AFTER CPU 均值 (ms/步) | CPU 提速 | CPU 降幅 | FlowField（构建 / 命中） |
|---:|---:|---:|---:|---:|---|
| 60 | 17.03 | **5.94** | **2.87×** | -65.1% | 0 / 0 |
| 105 | 28.44 | **14.22** | **2.00×** | -50.0% | 0 / 0 |
| 205 | 38.74 | **22.34** | **1.73×** | -42.3% | 6 / 128 |
| 405 | 66.25 | **32.97** | **2.01×** | -50.2% | 6 / 344 |
| **1,005** | **148.43** | **64.47** | **2.30×** | **-56.6%** | **7 / 670** |

- **规模扩展指数（205 → 1,005 单位，4.90× 单位数）**：CPU 均值 `22.34 → 64.47 ms`（2.89×，次线性约 `O(N^0.67)`）。
- **1,005 单位 3 次独立运行确定性**：校验值 `23d7574a` × 3 **完全一致**。
- **未限流参考机推算（估算，非直接实测）**：对照 `docs/p1-foundations.md` 在未限流参考机上记录的 `scale-1000` 基线均值 `22.0–22.3 ms`，按本次实测 2.30× CPU 降幅折算约 **~9.6 ms/步**（已大幅逼近 `≤ 8 ms` 均值预算；实际达标情况需在未限流主机上实测 `release-check` 确认）。

### 2.2 1,005 单位热路径调用次数变化（`profile-1000` 100 步）
- `blocked()` 调用：`2,134 → 891 次/步`（**-58.2%**）
- `findPathAStar()` 调用：`10.3 → 5.0 次/步`（**-51.5%**）
- `gatherTick()` 调用：`1,005 → 165 次/步`（**-83.6%**，仅村民/蚂蚁进入）
- `ai.humanlike`：在 100 步 1,005 单位剖面中已退出前 18 耗时系统（`< 0.68 ms/步`）

### 2.3 寻路与卡住回归（Node `scripts/release/path-analysis.cjs`）
- `battle200`（167 单位，40 s）：`stuck 0`，A* 扩展节点 `p50 = 0 / p95 = 7`
- `siegeEnclosed`（76 单位，30 s）：`stuck 0`
- `formation`（187 单位，70 s）：`stuck 0`
- `opening`（75 单位，120 s）：`stuck 1`（`first-leg-obstructed`，与基线行为一致，无新增退化）

---

## 3. 已通过的自动化验证

| 检查 | 结果 | 说明 |
|---|---|---|
| `npm run build` | PASS | 生成 `public/kingdom-commands.js`（28.5 KiB）、`public/kingdom-core.js`（106.4 KiB）、`public/sim-worker.js`（733.7 KiB）及 `dist/` |
| `check-browser-syntax.cjs` | PASS | 119 个浏览器 JS 语法通过 |
| `check-core-bundle.cjs` | PASS | `public/` 与 `dist/` 包一致，零新增 `<script>` 标签 |
| `check-artifact.cjs` | PASS | Worker 与静态资源、`/consistency.html` 清单通过 |
| `check-p5-spatial-flow.cjs`（新增，已入 `check-all.cjs`） | PASS | 9 地图 90,000 随机点地形分类 100% 精确（91.5% O(1) 命中）、建筑空间网格 100% 精确、39 条流场路径与 A* 同最优代价且 0 穿角、网格失效正确 |
| `check-collision-grid.cjs` | PASS | 100 组随机场景（80–600 单位）碰撞分离逐位一致 |
| `stat()` 2,700 组合对照 | PASS | 全兵种/建筑 × 5 阵营（全科技/学说/宝藏/光环/气球/buff/哀悼）× 5 键逐位一致 |
| `check-unit-intel.cjs` / `check-tech-intel.cjs` | PASS | 兵种克制与科技实测数值面板全部通过 |
| `check-replay.cjs` | PASS | 全部 4 份标准 60 s 录像（`cliff_s-2p` / `coast_s-2p` / `lake_s-3p` / `straits-4p`）3+1 次回放与原录制校验值**逐位一致**，无需重录 fixture |
| `check-stuck-units.cjs` | PASS | 全部 9 项卡住回归通过 |
| `check-pipeline.cjs` | PASS | 43 系统管线无 `tick` 覆盖 |
| `check-ai-commands.cjs` / `check-ai-humanlike.cjs` | PASS | AI 指令隔离、人类化 5 项测试与服务器式 hydrate 确定性全部通过 |
| `check-netcode.cjs` | PASS | 8 项联机/导航缓存/精简视图/预测回归通过 |
| `check-sim-worker.cjs --node-only` | PASS | 4 份录像主线程与 Worker 逐帧一致 |
| `check-lockstep-worker.cjs` | PASS | 3 国 220 轮锁步 Worker 与主线程一致、快照恢复与错 hash 拒绝通过 |

---

## 4. 未验证项与后续留项

1. **未在未限流中端机实测 `scale-1000` 绝对耗时**：需在未限流主机上运行 `node scripts/perf/scale-1000.cjs 600` 与完整 `release-check` 确认是否已直接压进 `mean ≤ 8 ms, p95 ≤ 16 ms`；若未限流主机仍在 `8–10 ms`，下一步热点已定位在 `walk()` 剩余的步进编排（占总 CPU 约 44%，可做完整 ECS/SoA 单位位置与状态数组以彻底消除对象字段随机访问与 GC）。
2. **完整 `check-all.cjs`、真机与跨引擎一致性未测**：Safari / iPhone / iPad / Android 真机（`/consistency.html`）未测；Android 单机试玩静态目录若重新打包 APK 需先执行 `npm run android:prepare`。
3. **合规影响**：无新增权限、无新增第三方依赖、无新增网络请求或数据采集。
