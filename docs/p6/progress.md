# P6 进度（分支 `feature/p6-render`，基于 main `ec27a25`）

## A. 多线程（模拟 Web Worker）默认打开 —— 可单独发布

提交：代码 `40544c2`，文档与发布报告见本节末尾的提交。**玩法、数值、存档格式、模拟代码均未改**（确定性检查与录像校验值照过）。

### 改了什么
- **默认值**（`src/index.js` `simWorkerPreference`）：未设置 = 开；`?simWorker=0` 或聊天输入“多线程”存下的关闭（`localStorage['kingdom-sim-worker']='0'`）= 关；`?simWorker=1` 优先于存储的关闭。`?replay=1`（调试录像，页面自己录制并带校验值）不带 `simWorker=1` 时仍走主线程。
- **聊天开关“多线程”**：现在是“关 ↔ 开”切换，提示改为“多线程计算已开启（默认）：单机和新联机都在后台线程计算……”/“多线程计算已关闭：……再输入‘多线程’可重新开启”，并显示这次打开时是否真的在用。
- **单机退回主线程**（P4 已有，未改）：没有 `Worker`、Worker 构造失败、运行中报错、开局校验值不同 → 用最近一帧继续在主线程跑。
- **联机（锁步）退回主线程**（新增，`src/net/browser.js`、`src/net/worker-lockstep.js`）：
  - 没有 `Worker` / 构造失败 → 直接主线程（以前就有）；
  - **运行中 Worker 报错或崩溃** → 以前是“联机错误”结束本局；现在同一个联机对象（network-ui 持有的引用不变）改由主线程 `LockstepClient` 接手，按“刷新页面”的方式追帧（从 0 回合或中继最新的已校验快照），其他玩家看到的是一次短暂重连而不是不同步；
  - **开局校验值不一致**（新局，第 0 回合）：页面在主线程按同样的 `buildSim` 造一份开局状态算校验值，与 Worker 的 `lsReady` 比对，不同 → 同上退回主线程。恢复的房间由快照校验值把关（以前就有）。
- **关页面丢存档**（P4 遗留“最坏丢 8 秒”）：Worker 每次回答存档请求时页面保留最新的存档文本；对局进行中每 2 秒请求一次（只缓存，不写 localStorage；localStorage 仍每 8 秒写一次）；`pagehide` 和切到后台（`visibilitychange` hidden，同时暂停）时**同步**写入这份缓存，再异步请求一份最新的。**最坏丢约 2 秒游戏时间**（缓存刷新间隔 2 秒 + Worker 序列化一次的时间，正常 < 50 ms；暂停时为 0）；页面在后台还能活一会儿时异步那份会覆盖成 0 丢失。实测（headless）：`pagehide` 写入的存档比画面时间早 0.65 s。
- 测试页面里直接改模拟状态当夹具的脚本（鼠标操作检查、渲染/内存测量）固定 `?simWorker=0`；`late-render` 的主线程对照也显式 `simWorker=0`。`browser-duel` 默认不带开关（= Worker），`--sim-worker off` 才是主线程。
- `release-check` 后期节：门槛数值（帧间隔、HUD render/update、drawImage/save/getImageData 每帧）取自**默认页面（Worker）**；`?simWorker=0` 同场景记为 INFO（`sim.tick p95` 仍取自这一组，因为 Worker 模式下页面不跑 sim.tick）。
- `sw.js` VERSION 加后缀 `-p6a-worker-default`。

### 检查（本机 linux，2 核，Node v22.23.4）
- 新增 `check-p6-worker-default.cjs`（已进 check-all）：偏好真值表；联机 Worker 崩溃 / 开局校验值不同 / 没有 Worker / 构造失败 → 同一对象在主线程继续、不报致命错误；校验值相同 → 留在 Worker；单机 `saveSync` 同步写出缓存存档。
- `scripts/sim-worker/play-smoke.cjs`（check-sim-worker 的浏览器部分）改为**不带开关**打开页面：Worker 默认接管；建造/训练/升时代/小蚂蚁/小熊猫/攻击；`pagehide` 同步存档；暂停存档；刷新续玩；页面 Worker 回放 `coast_s-2p` 60/60 校验值与录像一致；`?simWorker=0`、存储关闭 → 无 Worker，`?simWorker=1` + 存储关闭 → 有 Worker。
- `check-mouse-controls.cjs`：触屏编队那一步在本机 Chromium 上 CDP 长按后的第一次点击会被吞掉（`ec27a25` 上同样失败），改为“编队栏没打开才再点一次”。
- 结果见下方“验收记录”。

### 验收记录（代码 `40544c2`，本机 linux 2 核，全部实跑）
| 检查 | 结果 |
|---|---|
| `check-all`（74 项，含新 `check-p6-worker-default`；分段 `.resumable-checkall.cjs`） | **ALL PASS** |
| `check-lockstep-resilience`（单独跑，Node 无头 LockstepClient，即 Worker 里跑的同一份 `src/net/lockstep.js`） | **PASS**（14 项：长局 ws+D1、断网接管、冻结页、楔住的 socket、不同步多数决、刷新追帧、快照恢复、存档恢复） |
| `check-lockstep-long`（20.5 游戏分钟，4 倍速） | **PASS**：1230 对校验值相同，录像回放 `1ebaf87f` 一致，第 12000 回合 socket 楔住 6.5 s 自愈（376 s） |
| 联机冒烟 `browser-duel --ai --perf --save`（2 人 + 电脑座位，**不带开关 = 默认 Worker**） | **PASS**：两个标签页都在 Worker（`workerActive A/B = true`），105 个校验值全部相同（末步 2100 `72e78add`），0 页面错误、0 非 2xx，`?perf=1` HUD 显示 Worker 分项，联机存档合法（714 回合）；`docs/p6/duel-a-default.json` |
| `check-sim-worker`（含默认开启的真实页面冒烟、pagehide 同步存档、开关真值） | **PASS** |
| `npm run release-check`（完整） | **123 PASS / 1 WARN / 0 FAIL**（`docs/release-reports/2026-12-02-40544c2.md`）。WARN 为千兵 >40 ms 步 1 次（P5 前已知，只记录）。后期节门槛取默认 Worker 页面：帧间隔 p50/p95 66.8/100.1 ms（基线 64.1/96.1），HUD update p50 0.3 ms（主线程模拟 6.5 ms），HUD render p50 21.1 ms（基线 14.8，规则内），drawImage/帧 629；主线程 JS/帧 Worker 27.1 ms vs `?simWorker=0` 25.5 ms（2 核机器上 Worker 与软件光栅抢核，headless 只作提交间比较） |
| `npm run build`、`node check-artifact.cjs` | PASS（见提交前运行） |

真机仍需验证（headless 测不出）：iPad/iPhone Safari 上默认 Worker 的单机与联机启动、切后台/锁屏后恢复、长局内存与发热；从主屏 App 划掉后重开，存档最多倒退约 2 秒。

## B. P6 渲染重写 · 第一段（`?renderer=webgl`，默认仍是 Canvas 2D）

提交：`dd13637`（注册表 + WebGL 渲染器）→ `2706b55`（描边/曲线批量、装箱改进）→ `1db12ad`（远景替身修正、对比截图）→ 本节文档提交。**模拟代码未动**（check-all 76 项含确定性/录像检查全过）；默认渲染器不变。

### 1. 盘点
`docs/p6/render-inventory.md`：每层包装做什么、纯精灵与矢量/文字的划分、后期每帧最贵的部分（单位链 25 层包装、战斗粒子、草地细节；每帧约 650 drawImage、1266 save、约 750 stroke）。

### 2. 渲染通道注册表（`src/render/registry.js`）
五层：地形、建筑、单位、特效、界面叠加。`expansion.js` 的一帧拆成 16 个命名通道（与原 `draw()` 顺序完全一致）+ 3 个实体绘制器（资源点、建筑归“建筑层”，单位归“单位层”；实体仍在 `units.entities` 里按 y 排序统一绘制，因为遮挡关系要求交错）。新效果只能 `register({id, layer, before/after, draw})`；`check-render-registry.cjs` 冻结了现有 25/14/9… 层包装的允许清单，再加一层就失败。

### 3. WebGL 渲染器（`src/render/webgl.js`、`src/render/index.js`）
- 开关：`?renderer=webgl`，或聊天输入“**显卡渲染**”（存储在 `localStorage['kingdom-renderer']`，主屏 App 可用；再输入一次关闭，提示里说明这次打开时实际用的是哪种、退回的原因）。`?webgl=1` 强制 WebGL 1。
- 做法（混合方案）：现有美术代码照旧调用 Canvas 2D API，但拿到的是一个“精灵上下文”：自己维护变换栈，把 **drawImage（任何来源）、纯色矩形、整椭圆填充、直线/曲线/圆弧描边、brightness/saturate 滤镜、lighter 叠加** 变成一个顶点缓冲里的四边形；最多同时绑定 8 张纹理，一帧只有几次到几十次 `drawElements`。文字、多边形填充、渐变/图案、虚线、裁剪和其它滤镜转交给原来的 2D 画布（透明地叠在 WebGL 画布之上，所以这些东西会画在所有精灵之上——血条、名字、选择框本来就在上面，影响很小）。
- 地形：烘焙好的地形画布（约 8.5 MP）作为独立纹理按 ≤ 2048 像素切块上传一次；落成建筑画痕迹后最多每 30 帧重传一次。
- 图集：2048 页，按高度分档的货架装箱，懒分配；页数预算电脑 8（128 MB）、触屏 4（64 MB）、低内存 2；满了淘汰最久未用的页。独立纹理（地形、迷雾、> 520² 或边长 > 1024 的来源）另有字节预算（电脑 160 MB、触屏 72 MB、低内存 40 MB），240 帧不用即释放。**不新增常驻画布**（只有一张上传用的临时画布，用完缩回 1×1）。
- 动态画布检测：WebGL 模式下给 2D 绘制方法加一个画布版本计数，缓存画布被重画后自动重传。
- 远景降细节：镜头缩放 < 0.72 时，未选中的单位画成“替身”（按 兵种/队伍/朝向/货物 用完整美术链画一次放进图集，之后一个四边形），绕开整条包装链；美术图集加载完成或每 2 秒重做一次。代价：远景下单位不播放走路/攻击动画（选中的单位保持完整细节）。
- 上下文丢失：`webglcontextlost` 后下一次调用起精灵上下文变成纯转发，2D 画布自己画完整一帧（实测不透明、不空白）；`webglcontextrestored` 后纹理按需重建；丢失 3 次或 5 秒内没恢复、或 GL 出错 → 本次会话改回 Canvas 2D。WebGL 启动失败 → Canvas 2D。
- Safari 纹理上限：页和独立纹理切块都 ≤ 2048（远低于 4096）；需要 8 个纹理单元（iOS 为 16）。

### 4. 视觉对比（`scripts/render/compare.cjs`，截图在 `docs/p6/shots/`）
同一存档、同一镜头、模拟冻结，Canvas 2D 与 WebGL 各截一张，再算战场区域逐像素差（最大通道差 > 48 的像素占比）。20 个单位/建筑的屏幕位置两边完全相同。
| 场景 | 差异像素 | 平均差 | 说明 |
|---|---|---|---|
| 会战（缩放 1.1，约 226 单位） | 1.53% | 5.3 | 差异集中在血条/名字（叠加层在精灵之上）和线条抗锯齿 |
| 远景（缩放 0.6，降细节） | 8.2% | 12.5 | 另外包括替身是静止姿势（不播动作） |
（`compare-battle.json`、`compare-far.json`；`diff-*.png` 里红色为差异像素，供艺术总监目测。）

### 5. 性能数据（`docs/release-reports/2026-12-03-1db12ad.md`，headless，**无 GPU**）
Canvas 2D 行用 `--disable-gpu`（Skia 软件光栅）；WebGL 行用 SwiftShader（CPU 模拟 GPU）。两者都不是真机帧率，**本机测不出 WebGL 在真 GPU 上的收益**，照实记录：

| 场景 | 渲染器 | 帧间隔 p50/p95 ms | HUD render p50 ms | 每帧绘制调用 | 主线程 JS/帧 |
|---|---|---|---|---|---|
| 渲染节 desktop 1280×720，约 200 单位会战 | Canvas 2D | 50 / 66.7 | 10.9 | drawImage 541.5 | — |
| 同上 | WebGL | 175 / 225 | 17.3 | **draw call 64**（四边形 6015，转交 2D 62，剩余 drawImage 43.5） | — |
| 渲染节 phone 393×852@3 | Canvas 2D | 16.7 / 50 | 10.5 | drawImage 397.8 | — |
| 同上 | WebGL | 74.9 / 100 | 20.1 | **draw call 95.6**（四边形 5408，转交 58） | — |
| 后期节 1920×1080，四国约 400 单位，默认 Worker | Canvas 2D | 66.7 / 100 | 17.7 | drawImage 613 | 24.9 |
| 同上 | WebGL | 266.7 / 316.7 | 32.8 | **draw call 37.5**（四边形 5550，转交 77.6） | 39.5 |

解读：绘制调用从每帧 400–650 次 drawImage（外加约 750 次 stroke）降到 38–96 次 draw call，这是 GPU 上省电、省时的部分；但在 SwiftShader 上光栅由 CPU 模拟，大量小四边形反而更慢（`(program)` 占 CPU 86%），并且精灵上下文本身给每次调用加了一点 JS（矩阵、颜色解析、图集查表：render p50 +6–15 ms）。**要判断是否达到“电脑 60 帧 / iPad ≥ 30 帧”，必须在真机或带 GPU 的桌面浏览器上量**（`?renderer=webgl&perf=1` 与不带时对比）。默认渲染器不变，所以这些数字不影响玩家。

release-check：**125 PASS / 2 WARN / 0 FAIL**。WARN：联机 2 人开局 CPU/轮询 p95（单独重跑联机节 45 PASS / 0 WARN，噪声）；千兵 >40 ms 步 1 次（P5 前已知）。check-all 76 项（含 `check-render-registry`、`check-webgl-renderer`）全过；`check-lockstep-resilience` 在 A 上单独跑过且 B 未改 `src/net`/`src/sim`/`server`/模拟脚本（git diff 为空），未重跑。

### 6. 需要玩家真机验证
1. iPad / iPhone Safari（主屏 App 里聊天输入“显卡渲染”，彻底关掉再打开）玩到后期（≥ 8 分钟、≥ 100 人口）：战场和小地图**不白屏**；切后台再回来（可能触发 WebGL 上下文丢失）画面仍在。
2. 同一后期场景 `?perf=1`（或调试）对比两种渲染的帧率、发热和降频；远景（缩到最小）时是否更流畅。
3. 画质：血条/名字/选择框现在画在所有单位之上；远景单位不播放动作；队伍色圈、影子、闪光、火花线是否和原来一致。有问题再输入“显卡渲染”即可关闭。

### 7. P6 剩余工作
- 单位链数据驱动：把 25 层包装的“选哪张图、画在哪”算成精灵描述（数据），WebGL 直接画，去掉每帧的 save/restore 与包装 JS；建筑 14 层、资源 9 层同理。完成后删除对应包装并缩小 `check-render-registry` 允许清单。
- 文字与多边形进 WebGL（字形图集），叠加层只剩 HUD 级元素，恢复血条/名字的遮挡顺序。
- 粒子（combat-fx-v37）和草地细节改成 GPU 侧批量（实例化），地形分块按视野流式加载（大地图档位 P7 需要）。
- 真机数据达标后再讨论把 WebGL 设为默认；内存：WebGL 模式下原 2D 缓存画布仍在，第二段数据驱动后才能释放（目标 400/300 MB）。

## B 第二段（2026-12-03，提交 `b811fab` → `18b54fb`，默认仍是 Canvas 2D）

**只改渲染**：`src/net`、`src/sim`、`src/core`、`src/commands`、`server`、`public/engine.js` 与 A 相比 git diff 为空；check-all 76 项（含录像回放、锁步、Worker 锁步、确定性检查）在 `086a63e` 全过。

### 1. 包装链“数据化”：录制一次、按数据重放（`RENDER.cached`）
- WebGL 模式下，单位、建筑、资源点每次按“视觉键”（单位：兵种/队伍/血量/选中/模拟时刻/缩放/工作标记；建筑：血量/建造进度/选中/生产进度/缩放；资源：剩余量/选中/缩放）第一次绘制时，把美术链输出的四边形**记录成数据**（顶点、纹理页及其版本、uv、颜色）；键不变且记录未过期（单位 120 ms、建筑/资源 250 ms）时，直接按“镜头 + 插值位置”的仿射变换重放，**完全不调用 25/14/9 层包装**。纹理页被淘汰、上下文恢复后记录自动作废重录；含有 GPU 画不了的内容（剪裁、图案、虚线……）的记录不保存。
- 草地/水面细节（atmosphere）整条通道同样录制，镜头不动时 100 ms 内重放。
- 诚实说明：25 层包装仍是“录制来源”，没有被删除（删掉要逐层改写美术代码，风险大，留到第三段）；单位键里含模拟时刻，所以每个模拟步（20 次/秒）至少重录一次——真机 60 帧时约 2/3 的帧走重放，headless 只有 20 帧左右时命中率约 19%。
- 对照开关：`?rcache=0` 关闭重放；`?perf=1&glnull=1` 只跑 JS 不光栅化，用来单独量 JS 开销。

### 2. 文字和多边形进 WebGL
- `fillText/strokeText`：每种（字体、颜色、描边、阴影、缩放档、字符串）画一次进图集，之后是一个四边形，按深度顺序和单位一起画（血条/名字不再被强制压在所有单位之上）。
- 多边形填充（直线/曲线/部分圆弧/矩形组成的路径，≤ 96 个点）用耳切法三角化；更大的轮廓（海岸、面板）仍走 2D 叠加层。`strokeRect` 改走路径描边。
- 后期场景每帧转交 2D 叠加层的操作：77 → **9**（剩下的是石/金矿的剪裁+图案填充、Path2D、虚线）。

### 3. 粒子与草地
- 战斗粒子（combat-fx-v37）本来就是 drawImage 精灵，第一段起已在同一批次里（不单独占 draw call）；草叶曲线是描边 → 线段四边形，第二段再加上整通道录制重放。粒子每帧都在动，不能重放，它们的 JS 更新仍每帧运行。
- 另修了一个批处理问题：上传新图集格子时不再清空待画批次的纹理槽表（之前可能让同一批次里早先的四边形采样到错的纹理），新格子上传也不再强制提前绘制。

### 4. 数据（headless，2 核，本次机器速度校准系数 1.54，比平时慢）
报告：`docs/release-reports/2026-12-03-086a63e-part1-path-sim-render.md`（路径/模拟/渲染：**61 PASS / 0 WARN / 0 FAIL**）+ `2026-12-03-18b54fb-part2-late-net-scale.md`（后期/联机/规模：**65 PASS / 1 WARN / 0 FAIL**，WARN 为千兵 >40 ms 步 2 次，P5 前已知）。两份之间只改了 `scripts/release`，游戏代码相同；因前台 9 分钟限制分两段跑。

| 场景 | 渲染器 | 帧间隔 p50/p95 ms | HUD render p50 ms | 每帧绘制调用 | 主线程 JS/帧 |
|---|---|---|---|---|---|
| 后期 1920×1080 约 400 单位，默认 Worker | Canvas 2D | 91.7 / 116.7 | 25.9 | drawImage 635 | 32.1 |
| 同上，只算 JS（`glnull=1`，不光栅化） | WebGL | **33.4 / 75** | **23.1** | **draw call 13.4**（四边形 4853，转交 14） | **30.6** |
| 同上（第二段前，`rcache=0` 对照，单独测） | WebGL | 49.9 / 66.7 | 26.2 | 24.8 | 33.1 |
| 渲染节 desktop 约 200 单位 | Canvas 2D / WebGL(SwiftShader) | 50.1/91.7 vs 241.7/308.4 | 11.6 vs 25.1 | drawImage 536 vs draw call 58.7 | — |
| 渲染节 phone 393×852@3 | Canvas 2D / WebGL(SwiftShader) | 25/50.1 vs 91.7/141.7 | 13.5 vs 17.3 | drawImage 406 vs draw call 58.2 | — |

解读：去掉光栅化后，WebGL 路径的 JS 已比 Canvas 2D 少（render p50 23.1 vs 25.9 ms；重放让单位 JS 从约 10 ms 降到约 7 ms，单独对照测得 render p50 26.2 → 21.4 ms）。但 SwiftShader 用 CPU 模拟显卡，真画出来反而更慢，**是否达到电脑 60 帧 / iPad 30 帧只能真机测**。

### 5. 视觉对比（`docs/p6/shots/`）
会战（缩放 1.1）差异像素 **3.09%**（第一段 1.53%；增加部分是重放时动作帧最多晚一个模拟步、血条/名字改为按深度遮挡）；远景（0.6，替身）**7.99%**；20 个位置全部一致。

### 6. 需要玩家真机验证（在第一段的基础上新增）
- 输入“显卡渲染”后：名字、血条、伤害数字的清晰度（文字是按缩放档预先画好的图）；单位动作是否顺（重放下动作帧每个模拟步更新一次）；石头/金矿外观。
- 后期发热与帧率：对比“显卡渲染”开/关，`?perf=1` 看 render 一栏。
- 长局（≥ 8 分钟）不白屏、切后台回来正常；内存是否异常增长（记录缓存会定期清理）。

### 7. P6 剩余
- 第三段：把单位/建筑包装真正改写成精灵描述数据（不再需要录制），删掉对应包装，缩小允许清单；粒子更新搬到 GPU（实例化）；大轮廓多边形与图案填充进 WebGL。
- 真机数据达标后再讨论 WebGL 设为默认；之后才能释放 2D 缓存画布，向 400/300 MB 内存目标推进。
