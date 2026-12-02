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
