# 《边境王国》目标规模与架构路线图

本文是架构层面的权威文档。所有 AI（Claude、Codex 等）在做影响性能、联机、数据结构和渲染的改动前，都必须先读本文，并遵守第 2 节的预算。

## 1. 目标规模（项目负责人 2026-11-17 确定）

| 项目 | 目标 |
|---|---|
| 玩家数 | 最多 8 人（真人和电脑任意组合） |
| 单位规模 | 全图最多 1000 个单位（含村民、军队、船） |
| 对局时长 | 跟人数和地图挂钩：2 人小图约 10 分钟，8 人最大图约 90 分钟 |
| 平台 | 电脑浏览器（包括 32 寸大屏）、iPhone、iPad；以后打包上 Steam 和 App Store |
| 联机 | 朋友之间联机，操作手感接近单机，掉线可以重连 |

地图尺寸按人数分档（像素尺寸只是建议，以资源密度和行军时间为准）：

| 人数 | 地图档位 | 建议尺寸 | 目标时长 |
|---|---|---|---|
| 2 | 小 | 约 4800×3456（现有） | 10–20 分钟 |
| 3–4 | 中 | 约 7200×5000（现有最大） | 25–40 分钟 |
| 5–6 | 大 | 约 9600×6600 | 45–60 分钟 |
| 7–8 | 特大 | 约 12000×8400 | 60–90 分钟 |

时长靠资源总量、行军距离和时代推进节奏来控制，不靠人为拖延。

## 2. 性能预算（每次发布前用 release-check 检查）

| 指标 | 预算 |
|---|---|
| 模拟频率 | 固定每秒 20 步（每步 50 ms 游戏时间） |
| 模拟每步耗时（1000 单位、8 方，中端电脑） | 平均 ≤ 8 ms，p95 ≤ 16 ms |
| 渲染 | 电脑 60 帧（每帧 ≤ 16 ms），手机和 iPad ≥ 30 帧；同屏 300 个单位时仍满足 |
| 内存 | 电脑 ≤ 400 MB，手机 ≤ 300 MB |
| 首次加载 | ≤ 10 秒（素材按需加载） |
| 联机操作延迟 | 指令到单位动起来 ≤ 200 ms（同城网络） |
| 联机带宽 | 每个玩家 ≤ 2 KB/s（只传指令） |
| 服务器 | 每局只做转发和存档，CPU 不随单位数增长 |

现状（2026-11-17，`feature/late-game-perf`）：400 单位时模拟每步平均 8.3 ms、p95 18.5 ms；内存约 800 MB；联机是 HTTP 轮询，服务器每次请求都从存档重建整局。**现有架构达不到 1000 单位和 8 人的目标**，需要按第 4 节分阶段改造。

P0 结果（2026-11-17，`feature/p0-spread-spikes`，见 `docs/p0-spread-spikes.md`）：电脑 AI 按座位错开、寻路每步预算、索敌和迷雾按 id/队伍错开、网格增量重建。400 单位后期场景（本机，交替测量）每步均值 8.7 → 8.3 ms，p95 19.3 → 15.6 ms，最大 101–118 → 36–48 ms（只在开局 1 s 的 JIT 预热里），第 20 步之后 > 40 ms 的步 4–7 次 → 0 次；按机器速度换算到基线机器 p95 13.4 ms。P0 验收达成；电脑对电脑强度与改前接近。

P1 结果（2026-11-17，`feature/p1-foundations`，见 `docs/p1-foundations.md`）：**1000 单位基准（5 国 × 200 单位，座位上限 5，军队分 8 组在 4 条战线对冲，coast_l，AI 开）每步均值 22.0–22.3 ms、p50 20–21 ms、p95 32.7–33.2 ms、最大 67–75 ms，第 20 步后 >40 ms 4–11 次**（本机 Node，600 步 × 3 次中位数，两次完整 release-check）——均值超预算约 2.8 倍、p95 约 2 倍，留给 P5；release-check 只记录（INFO/WARN）。录像回放（4 张地图各 60 s，含玩家指令）3 次一致且与录制时校验值相同；校验值每 20 步一个（FNV-1a，按 id 排序、1/100 量化）。跨引擎：Chromium 与 Node 一致；WebKit/Safari/iPhone 尚未验证（本机没有 WebKit），方法见 p1-foundations.md 第 6 节。
P2 素材流水线结果（2026-11-17，`feature/p2-asset-pipeline`，测法见 `docs/p2-asset-pipeline.md`）：首次加载到可玩（20 Mbit/s、40 ms）43.5 s → 9.8 s；部署包 270 → 76 MB；图集解码像素总量 775 → 447 MB（首屏 207 MB）；后期 412 单位场景渲染进程内存（无头 Chromium）约 1400 → 960 MB，**仍未达到 400 / 300 MB**，剩余主要是逐帧缓存画布（约 310 MB）和解码过程的分配器占用，需 P6 渲染改造继续压。
内存预算与真机一致性（2026-11-17，`feature/memory-and-device-check`，见 `docs/memory-budget.md`、`docs/device-consistency-check.md`）：图集改为 `createImageBitmap` 解码进画布（不再在 Chromium 的可丢弃共享内存里常驻约 2 倍像素的解码缓存），所有运行期派生画布缓存（队伍色、攻击动作集、点选遮罩/幽灵、步态帧、建筑变体等 17 个）纳入一个全局 LRU 字节预算（电脑 160 MB、触屏 96 MB、低内存设备 64 MB）。后期 412 单位场景渲染进程内存（无头 Chromium，同一测法）电脑 **955 → 666 MB**、手机配置 **961 → 629 MB**，渲染耗时未变差（late-render render p50 26 → 22 ms）；**仍未达到 400 / 300 MB**：剩余约 284 MB 渲染进程地板、约 190 MB 启动时切好的常驻帧图和地形烘焙（留给 P6）、约 136 MB 预算内缓存。新增 `/consistency.html`：在任意浏览器里回放 3 段标准录像（战斗/建造/经济，40–60 s），每 1 秒对照 Node 生成的校验值，供 iPhone/iPad/Safari 真机自测；Chromium 全部一致，Safari 待用户真机结果。

P3 锁步联机现状（2026-11-23，`feature/p3e-default`，见 `docs/p3-lockstep-progress.md` 第 9 节）：**新联机（锁步）已是大厅默认**——每台设备运行同一局模拟，服务器（WebSocket + D1，失败自动回退 HTTP）只转发指令、比对校验值，新联机房间在服务器上**不运行模拟**，中继每请求 CPU 与单位数无关（3a 实测 0.57–0.70 ms，60→186 单位不上升）；旧轮询联机保留一个版本作“旧联机（备用）”，下一版按 `docs/p3e/remove-legacy-online.md` 删除服务器模拟代码。带宽：WebSocket 每客户端净荷上行约 0.3 KB/s、下行约 1.1 KB/s（4 人，本机），8 人高 APM 的 HTTP 回退下行约 2.1–2.6 KB/s 略超预算。操作延迟：Node 无头客户端本机直连 p50 188 ms；headless 浏览器 p50 约 250 ms（主线程软件渲染拖慢），**真机未测**。长局：每 5 分钟快照，刷新/掉线追帧和存档恢复都从最近快照开始，30.5 分钟存档恢复到存档点 143 s → 4.8 s（本机，含 3 s 开局等待）。

P4 第一段结果（2026-11-24，`feature/p4-sim-worker`，见 `docs/p4/progress.md`、`docs/p4/sim-dependencies.md`）：模拟层只有 `?perf=1` 诊断读 `window`，无 `Math.random`/时钟/DOM。单机与联机都是固定每秒 20 步（`src/core/clock.js`：一帧最多追 4 步，单帧按 ≤ 0.25 s 计，积压丢弃），渲染在两步之间插值。新增 `?simWorker=1`（默认关）：单机模拟在 Web Worker 里跑，页面上的 Sim 变成读快照的代理；4 段录像主线程与 Worker 校验值序列逐个相同（check-sim-worker，已入 check-all）。后期 397 单位每帧快照 177 KiB（结构化克隆），主线程解码约 1.05 ms、应用 0.4 ms。headless（无 GPU、**2 核**）后期四军同屏：主线程模拟段 13–16 → 0.3 ms/帧，主线程 JS/帧 34–39 → 28–32 ms，帧间隔 p95 117–150 → 100–117 ms；**主线程 ≤ 8 ms 未达到**（headless 软件光栅仅渲染就 18–24 ms，且 Worker 与光栅争 2 个核），多核真机与 Safari/iPad 未测。联机进 Worker（4c-2）、指令统一（4a）、系统管线（4b）已在第二段完成。

P4 第二段（2026-11-24，`feature/p4-commands-pipeline`，见 `docs/p4/progress.md` 第二段）：**4a** 电脑只能下指令（`src/commands/`，AI 阶段的入口调用排进 `s.commandQueue`，下一步执行；AI 阶段前后除 AI 记忆外状态逐字节不变，有检查），电脑对电脑统计（6 种子×4 组）胜负/首攻/主攻/登陆与改前在噪声内；顺带修了电脑把自己基地围死、背货村民永远卡住、运输船返航崩溃三个问题。**4b** 21 层 tick 覆盖改为 43 个命名系统的管线（顺序不变、录像校验值不变），`?perf=1` 可看每个系统耗时；Node 后期 371 单位每步均值 9.0 → 9.5 ms（噪声内）。

P4 第三段（2026-11-27，`gemini/p4-lockstep-worker`，见 `docs/p4/progress.md` 第三段）：**4c-2** 联机锁步模拟进 Web Worker（`src/net/worker-lockstep.js` + `src/sim/host.js` `lsInit/lsStep/lsLoadSnapshot/lsChecksum`，复用 `LockstepClient` 与 `network-commands.js`，传输层 `AutoTransport`、快照 HTTP 传输与渲染副本留主线程，`slim` 视图在 Worker 生成免主线程 JSON 深拷贝）；单机 Worker 帧改为 `units/buildings` 字段级 delta + 零拷贝镜像应用（Node 397 单位后期场景每帧体积 **178 → 41.8 KiB（-76.5%）**，接收解码+应用 **10.05 → 3.31 ms（-67.1%）**，校验值逐位一致）；模拟层清理 `window.PerformanceAudit` 依赖并接入 Worker `?perf=1` 系统分项与 `A*/grid/collision/fog` 诊断（opt-in）。Node `worker_threads` 220 轮 3 国校验/快照加载/回执与主线程一致（`check-lockstep-worker.cjs`），本机 Chrome headless 2 人 + 1 电脑座位全 Worker、主线程对照、Worker/主线程混排与快照恢复均 0 误差通过；**真机（Safari/iPad/iPhone/Android）、完整 `check-all` 与 `release-check` 未测**，开关 `?simWorker=1` 仍保持默认关闭。

P5 第一阶段（2026-11-29，`codex/p5-review-main-a9b8721`，见 `docs/p5/progress.md` 与 `docs/p5/review-fix-report.json`）：TypedArray SoA 空间网格统一服务（`src/core/spatial.js`：`UnitSpatialGrid` / `RosterSpatialGrid` / `BuildingSpatialGrid`，打包进 `public/kingdom-commands.js`，零新增 `<script>`，并在 `UnitSpatialGrid.ensure()` / `BuildingSpatialGrid.ensure()` 实时校验卸载/装载/传送/原地替换）、纯结果 per-grid 寻路缓存（移除按缓存热度切换 FlowField 导致的冷热路点分歧，A* 改用 TypedArray 二叉堆）、48 px 确定性地形分类与凸内格步进快速通道、每步 AI 计算预算、扁平 `stat()` 快路径与零无效数组替换。本机 Windows（13th Gen Intel Core i7-13620H、win32 x64、Node v24.19.0）直接实测：`scale-1000.cjs 600`（1,005 起始单位、5 国 8 组、coast_l）单次 **mean 18.69 ms / p50 17.49 ms / p95 24.55 ms**（`release-check` 600 步 × 3 中位数 **mean 19.28 ms / p95 25.58 ms**，3 次校验和 `8e81efe5` 一致；**尚未达到 ≤ 8 ms / p95 ≤ 16 ms 预算**，主要热点为 `units/walk` 10.44 ms 与 `collision` 2.18 ms，留待 P5 第二阶段继续）；400 单位档（397 单位，600 步 × 3）**mean 8.67 ms / p95 12.77 ms**。`check-p5-review`、`npm run build`、`check-all`（全部 74 项含浏览器冒烟与 `/consistency.html` Chromium）、`play-smoke`、`check-artifact` 与完整 `release-check`（0 FAIL，2 条跨平台基线/规模记录 WARN）均已实跑通过；**真机（Safari/iPad/iPhone/Android）未测**。

P6-A（2026-12-02，`feature/p6-render` `40544c2`，见 `docs/p6/progress.md` A 节）：**单机和新联机（锁步）默认在 Web Worker 里模拟**；`?simWorker=0` 或聊天“多线程”可关。联机 Worker 运行中出错或开局校验值不同，同一对象改由主线程按“刷新追帧”接手（以前是联机错误结束）。关页面/切后台时同步写入 Worker 最近一次（≤ 2 秒前）的存档，最坏丢约 2 秒（以前 8 秒）。完整 release-check 123 PASS / 1 WARN / 0 FAIL，后期节门槛改取默认 Worker 页面（headless 2 核：帧间隔 p50/p95 66.8/100.1 ms，HUD update 6.5 → 0.3 ms）；联机冒烟（2 人 + 电脑，默认 Worker）105 个校验值一致。**真机未测**。

P6-B 第一段（2026-12-02，`feature/p6-render` `1db12ad`，见 `docs/p6/progress.md` B 节、`docs/p6/render-inventory.md`）：渲染通道注册表（五层、16 个通道，冻结现有包装）；原生 WebGL 精灵渲染器 `?renderer=webgl` 或聊天“显卡渲染”（**默认仍是 Canvas 2D**）：drawImage、椭圆、纯色矩形、描边批量成四边形，地形切块纹理，图集预算（电脑 128 MB / 触屏 64 MB）+ LRU，上下文丢失退回 2D 不白屏，远景单位替身。headless 每帧绘制调用 400–650 → 38–96；但 SwiftShader 无 GPU，帧时间反而更长（后期 66.7 → 266.7 ms），**是否达到 60/30 帧需真机测**。

P6-B 第二段（2026-12-03，`feature/p6-render` `18b54fb`，见 `docs/p6/progress.md`）：WebGL 模式下实体与草地通道“录制一次、按数据重放”，文字与多边形进 WebGL（转交 2D 叠加层 77 → 9 次/帧）。headless 后期约 400 单位、只算 JS（不光栅化）：WebGL draw call 13.4 次/帧，render p50 23.1 ms（Canvas 2D 25.9），主线程 JS 30.6 ms（32.1）。release-check 两段合计 126 PASS / 1 WARN / 0 FAIL。默认仍 Canvas 2D，**真机未测**。

## 3. 目标架构

```
┌──────────── 浏览器 / Steam 外壳 / iOS 外壳 ────────────┐
│  主线程：输入 → 指令队列 ─────────┐                     │
│          渲染（WebGL 批量绘制，    │                     │
│          在两次模拟之间插值）◄─────┼── 状态快照（只读）   │
│  Web Worker：确定性模拟（固定 20 步/秒）                 │
│     · 数据：按列存的紧凑数组（ECS）                      │
│     · 空间网格：索敌、碰撞、视野                         │
│     · 寻路：分层 A* + 同目标共用流场                     │
│     · 电脑 AI：只能下指令，计算按帧分摊                  │
└────────────────────────────────┬────────────────────────┘
                                 │ 只传“第 N 步、谁、下了什么指令”
                   WebSocket 中继（Cloudflare Durable Object）
                   · 收集各方指令并按步广播
                   · 定期接收状态校验值，发现不同步就报警
                   · 保存指令录像，用于重连和回放
```

关键原则：
1. **确定性**：模拟只用种子随机数和整数或定点运算，输出只取决于“初始状态 + 指令序列”。这是锁步联机、录像回放和不同步检测的共同基础，任何改动都不能破坏它。
2. **模拟和渲染分离**：模拟在 Worker 里按固定步长运行，渲染只读快照并插值。画面卡不会拖慢游戏，游戏忙也不会让画面掉帧。
3. **玩家和电脑都只能下指令**：AI 和真人走同一个指令接口。这样公平，AI 也可以单独限制计算预算。
4. **服务器不跑游戏**：只做中继、存档和校验，8 人局的服务器成本和 2 人局差不多。
5. **按需加载素材**：只加载本局用到的国家和兵种，图片按实际显示尺寸生成，图集按国家打包。

## 4. 分阶段路线图

> 详细执行计划、成本估算和迁移策略见 `redesign-plan.md`（v1, 2026-11-17），阶段顺序以该文件为准。

每个阶段都要先加上对应的 release-check 场景，再动手改；只有达标后才进入下一阶段。

| 阶段 | 内容 | 验收标准 | 依赖 |
|---|---|---|---|
| P0 | 合并 late-game-perf；电脑 AI 决策和批量寻路按帧分摊，消除周期性卡顿 | 400 单位时模拟 p95 ≤ 16 ms，没有 >40 ms 的尖峰 | 无 |
| P1 | **录像回放 + 状态校验值**：记录指令序列，可逐帧重放；每 N 步算一次状态校验值 | 同一份录像重放 3 次，结果完全一致；release-check 新增“回放一致”检查 | P0 |
| P2 | **素材流水线**：构建时把图片缩到显示尺寸、按国家打包图集、按局按需加载、清理废弃素材 | 内存 ≤ 400 MB，首次加载 ≤ 10 秒，画质由艺术总监目测通过 | 无（可以和 P1 并行） |
| P3 | **联机改为锁步**：WebSocket + Durable Object 中继，只传指令；断线后用录像追帧重连；校验值不一致就报警 | 8 人 1000 单位：带宽 ≤ 2 KB/s/人，操作延迟 ≤ 200 ms，服务器 CPU 不随单位数增长；双设备真机测试通过才能给玩家用 | P1 |
| P4 | **模拟移进 Web Worker + 固定步长 + 渲染插值** | 主线程每帧 JS ≤ 8 ms；模拟卡顿不再造成掉帧 | P1 |
| P5 | **数据改为按列存储（ECS）+ 流场寻路**（同一目标的大批单位共用一张方向图） | 1000 单位时模拟平均 ≤ 8 ms、p95 ≤ 16 ms | P4 |
| P6 | **WebGL 批量渲染**（如 PixiJS），沿用现有素材 | 同屏 300 单位时电脑 60 帧、iPad ≥ 30 帧 | P2 |
| P7 | **8 人地图档位 + 时长平衡**：大和特大地图、资源分档、时代节奏 | 用电脑对电脑的模拟统计对局时长，各档落在第 1 节的目标区间 | P3、P5 |
| P8 | **平台外壳**：Steam（Tauri 或 Electron）、iOS（Capacitor），加真机性能遥测 | 三个平台用同一份核心代码 | P6 |

建议执行顺序：P0 → P1 和 P2 并行 → P3 → P4 → P5 → P6 → P7 → P8。

## 5. 给 AI 的工作规则（补充 AGENTS.md）

- 新功能先说明它属于哪个模块（模拟、渲染、联机、AI、素材、界面），以及会不会违反第 2 节的预算或第 3 节的原则，然后再写代码。
- 模拟层的任何改动都要通过确定性检查（`scripts/perf/late-determinism.cjs`，P1 之后再加录像回放检查）。
- 不允许再新增“层层包装全局函数”式的补丁；新的绘制效果、声音、AI 行为都要通过明确的注册点接入（P4 时建立插件注册表）。
- 每完成一个阶段，更新本文第 2 节的“现状”。重要的技术取舍写进 `docs/architecture/decisions.md`，每条一段：背景、选择、放弃了什么、为什么。
