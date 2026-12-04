# 发布前常规检查 2026-12-04 · e238dec

## 结论：**WARN**

- 模式 full，分支 `feature/p6-render`，基线 fb70bd1（2026-11-11，full），耗时 225 秒，Node v22.23.4，2 核；机器速度校准 50.03 ms（基线 32.78 ms，耗时项按系数 1.53 校正后再比较）。
- 19 项门槛：PASS 14 · INFO 4 · WARN 1 · FAIL 0。任何 FAIL 都不得发布（AGENTS.md）。
- **WARN** 后期 · 397 单位 >40 ms 尖峰（第 20 步后，P0 验收：0）：1 vs 基线 0 — 有少量 >40 ms 步（可能是本机负载，复测）

## 后期 400+ 单位（v44）

Node：四国 coast_l，约 397 单位，AI 开，固定指令，600 步 × 3 次中位数：每步均值 5.68 ms，p50 4.33，p95 12.4，max 61.2，>40 ms 步 2 次（第 20 步后 1 次，最大 46.4 ms）（状态指纹 45df25f4）。

浏览器默认路径（P6-A：模拟在 Web Worker，headless 无 GPU，1920x1080，412 单位，四军同屏交战）：FPS 11，帧间隔 p50/p95 91.7/141.7 ms，主线程 JS/帧 37 ms，HUD render p50/p95 28.9/50.8 ms，update 0.3/0.8 ms，每帧 drawImage 629.8、save 1224.8、getImageData 0；Worker 每秒 21 步、每步 11.85 ms、组帧 4.91 ms、帧应用 0.81 ms；回退 无。

对照 ?simWorker=0（主线程模拟）：FPS 12，帧间隔 p50/p95 83.4/133.3 ms，主线程 JS/帧 34.9 ms，sim.tick p50/p95 4.9/8.3 ms，HUD render p50 21.4 ms，update 9.5 ms。本机 2 核，Worker 与渲染/光栅线程争用 CPU。

浏览器未运行：undefined

## 全部门槛

| 状态 | 类别 | 项目 | 当前 | 基线 | 说明 |
|---|---|---|---|---|---|
| PASS | 后期 | 397 单位 每步均值 | 5.68ms | 7.16ms |  |
| PASS | 后期 | 397 单位 每步 p50 | 4.33ms | 6.29ms |  |
| PASS | 后期 | 397 单位 每步 p95 | 12.4ms | 13.38ms |  |
| WARN | 后期 | 397 单位 >40 ms 尖峰（第 20 步后，P0 验收：0） | 1 | 0 | 有少量 >40 ms 步（可能是本机负载，复测） |
| PASS | 后期 | 397 单位 每步最大值（第 20 步后） | 46.4ms | 23.54ms |  |
| PASS | 后期 | 浏览器 帧间隔 p50 | 91.7ms | 64.14ms |  |
| PASS | 后期 | 浏览器 帧间隔 p95 | 141.7ms | 96.13ms |  |
| PASS | 后期 | 浏览器 sim.tick p95 | 8.3ms | 10.69ms |  |
| PASS | 后期 | 浏览器 HUD render p50 | 28.9ms | 14.84ms |  |
| PASS | 后期 | 浏览器 HUD update p50 | 0.3ms | 8.77ms |  |
| PASS | 后期 | drawImage/帧 | 629.8 | 656 |  |
| PASS | 后期 | save/帧 | 1224.8 | 1268.5 |  |
| PASS | 后期 | getImageData/帧 | 0 | 0.5 |  |
| INFO | 后期 | 默认路径 | Worker | — | P6-A 起默认在 Web Worker 里模拟；上面的帧间隔/HUD/绘制次数取自默认页面，sim.tick p95 取自 ?simWorker=0 对照 |
| INFO | 后期 | 主线程 JS/帧（默认 Worker） | 37ms | 34.9ms | update 0.3 ms，帧应用 0.81 ms；Worker 每秒 21 步，每步 11.85 ms，组帧 4.91 ms |
| INFO | 后期 | 主线程 JS/帧（?simWorker=0 对照） | 34.9ms | —ms | 帧间隔 p50 83.4 / p95 133.3 ms，update 9.5 ms，render 21.4 ms |
| PASS | 后期 | Worker 回退/页面错误 | 0 | 0 | Worker 全程运行，无错误 |
| INFO | 后期 | WebGL（只算 JS，不光栅化）帧间隔 p50/p95（默认 Worker + ?renderer=webgl&glnull=1） | 58.3/108.4ms | 91.7/141.7ms | 主线程 JS/帧 49.1 ms（Canvas 2D 37）；render p50 37.1 ms（28.9）；每帧 draw call 12.9（Canvas 2D drawImage 629.8），四边形 5283.4，转交叠加层 0 |
| PASS | 后期 | WebGL 回退/页面错误 | 0 | 0 | WebGL 全程运行 |

## 仍需真机验证（本检查不能代替）

- iPhone 17 / iPad 实机 `?perf=1` 帧率、render/scene、发热与降频（headless 无 GPU，数字只用于提交之间比较）。
- Safari/WebKit 上的渲染与内存（这里只测 Chromium）。
- Cloudflare Worker / D1 实际 CPU、isolate 复用率、D1 往返和真实冲突率；跨设备、弱网、丢包、后台恢复。
- 触控操作、HUD 布局与双语文本（Frontier UI audit 另行执行）。
