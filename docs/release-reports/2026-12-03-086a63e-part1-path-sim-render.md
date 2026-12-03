# 发布前常规检查 2026-12-03 · 086a63e

## 结论：**PASS**

- 模式 full，分支 `feature/p6-render`，基线 fb70bd1（2026-11-11，full），耗时 305 秒，Node v22.23.4，2 核；机器速度校准 52.4 ms（基线 32.78 ms，耗时项按系数 1.6 校正后再比较）。
- 63 项门槛：PASS 61 · INFO 2 · WARN 0 · FAIL 0。任何 FAIL 都不得发布（AGENTS.md）。

## 卡住单位
规则：有移动意图（路径或远处的移动/攻击/采集目标）、未在战斗或工作、4 秒内位移 < 16 像素；挤在共同终点附近的单位与“目标被围死”的预期情况单列，不计入卡住数。

| 场景 | 卡住 | 终点拥挤 | 预期不可达 | 分类 |
|---|---|---|---|---|
| opening | 1 | 0 | 0 | first-leg-obstructed 1 |
| battle200 | 0 | 0 | 0 | — |
| siegeEnclosed | 0 | 0 | 0 | — |
| formation | 0 | 0 | 0 | — |

样例（最多每场景 8 个，按卡住时长排序）：

| 场景 | 单位 | 位置 | 指令 → 目标（距离） | 卡住 | 原因 |
|---|---|---|---|---|---|
| opening | #9 villager 队0 | (1944, 2266) | gather → (1690, 1987)（378px） | 48s 起 71.5s | route found but first leg obstructed (dropped, retried every 1.8 s) |

## 路径分析

| 场景 | 单位 | 时长 s | A* 次数（/s） | 展开节点 p50/p95/max | 单次 ms p50/p95/max | 失败率 | 重试率 | 不可达缓存命中 | 首段受阻丢弃 | 攻击位置 记忆命中/搜索/A* | 步 ms 均/p95/p99/max | >50ms 步数 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| opening | 75 | 120 | 1541（12.8） | 0/19/170 | 0.01/0.07/14.99 | 0 | 0.01 | 614（0.97） | 19 | 0/0/0 | 1.06/2.85/6/38.8 | 0 |
| battle200 | 145 | 40 | 4426（110.7） | 0/1002/2159 | 0.01/0.29/4.98 | 0 | 0 | 0（0） | 0 | 0/0/0 | 2.58/6.64/14.02/29.4 | 0 |
| siegeEnclosed | 76 | 30 | 1345（44.8） | 0/19/83 | 0.01/0.03/8.38 | 0.27 | 0.12 | 0（0） | 0 | 12327/457/754 | 1.7/6.76/14.25/38.7 | 0 |
| formation | 187 | 70 | 5270（75.3） | 41/453/825 | 0.02/0.16/4.04 | 0 | 0 | 0（0） | 0 | 0/0/0 | 1.58/2.91/6.68/18.9 | 0 |

- opening：开局：2 人脚本对局（采集、建造、训练、首波进攻），NetworkSim 0.1 s 步
- battle200：200 单位会战：coast_s 双方各约 100 混编单位推进对攻
- siegeEnclosed：围攻被围死目标：敌方城镇中心被完整城墙环绕（迷雾关），60 单位对其下达攻击
- formation：大编队一次下令：160 混编单位按界面阵型（每列 √N、间距 25）移动到约 3000 像素外

## 模拟开销（单机，0.05 s 步，3 次取中位数）

| 单位 | 每步均值 | p50 | p95 | max | 碰撞 | 索敌 | 寻路 | 迷雾 | 其他 |
|---|---|---|---|---|---|---|---|---|---|
| 55 | 2.42 | 1.2 | 7.11 | 60.6 | 0.09 | 0.12 | 0.45 | 0.22 | 1.44 |
| 105 | 1.82 | 1.08 | 6.49 | 20.1 | 0.09 | 0.1 | 0.48 | 0.12 | 1.05 |
| 205 | 2.2 | 1.69 | 4.15 | 21.1 | 0.16 | 0.11 | 0.61 | 0.08 | 1.15 |
| 405 | 3.66 | 3.31 | 5.91 | 16.4 | 0.56 | 0.2 | 0.77 | 0.1 | 2.02 |

增长指数（7.36 倍单位，成本∝单位数^k，1=线性，2=平方）：meanMs 0.21，p95 -0.09，collision 0.92，targeting 0.26，pathfinding 0.27，fog -0.39，ai -0.75，other 0.17。

## 渲染帧耗时（无 GPU 的 headless Chromium 上限，不等于真机）

headless Chromium --disable-gpu（CPU 软件光栅，无 GPU），2 个共享 CPU 核：只作提交之间的回退信号，不是真机帧率。

| 视口 | 单位/可见 | DPR 设备/实际 | 帧间隔 p50/p95 ms | FPS | render p50/p95 | scene p50/p95 | update p50/p95 | 每帧 drawImage / 带 filter 绘制 |
|---|---|---|---|---|---|---|---|---|
| desktop 1280x720@1 | 203/251 | 1/0.7224999999999999 | 50.1/91.7 | 20 | 11.6/19.1 | 11.4/18.5 | 2.5/6.7 | 535.8 / 0 |
| phone 393x852@3 | 203/232 | 3/0.903125 | 25/50.1 | 45 | 13.5/20.3 | 13.2/19.9 | 2.8/5.4 | 406 / 0 |

P6 · 同一场景 `?renderer=webgl`（SwiftShader 软件 WebGL，仍无 GPU；Canvas 2D 行用 --disable-gpu）：

| 视口 | 帧间隔 p50/p95 ms | FPS | render p50/p95 | scene p50/p95 | 每帧 draw call | 四边形 | 转交 2D 叠加层 | 剩余 drawImage | 图集页 / 独立纹理 |
|---|---|---|---|---|---|---|---|---|---|
| desktop 1280x720@1 | 241.7/308.4 | 4.2 | 25.1/89.4 | 24.4/88.7 | 58.7 | 6393.7 | 8 | 53 | 7/1 |
| phone 393x852@3 | 91.7/141.7 | 11 | 17.3/27.7 | 16.7/26.3 | 58.2 | 5514.3 | 8.1 | 42.5 | 4/1 |

## 全部门槛

| 状态 | 类别 | 项目 | 当前 | 基线 | 说明 |
|---|---|---|---|---|---|
| PASS | 路径 | opening A* 次数 | 1541 | 1931 |  |
| PASS | 路径 | opening A* 展开节点 p95 | 19 | 876 |  |
| PASS | 路径 | opening 寻路被首段阻挡丢弃 | 19 | 76 |  |
| PASS | 路径 | opening A* 总耗时 | 68.3ms | 327.9ms |  |
| PASS | 路径 | opening 步均耗时 | 1.06ms | 2.1ms |  |
| PASS | 路径 | opening 寻路失败率 | 0 | 0 |  |
| PASS | 卡住单位 | opening 卡住单位数 | 1 | 2 | 基线已知 2 个，见“卡住单位” |
| PASS | 路径 | battle200 A* 次数 | 4426 | 4293 |  |
| PASS | 路径 | battle200 A* 展开节点 p95 | 1002 | 1447 |  |
| PASS | 路径 | battle200 寻路被首段阻挡丢弃 | 0 | 50 |  |
| PASS | 路径 | battle200 A* 总耗时 | 237.6ms | 329.7ms |  |
| PASS | 路径 | battle200 步均耗时 | 2.58ms | 6.2ms |  |
| PASS | 路径 | battle200 寻路失败率 | 0 | 0 |  |
| PASS | 卡住单位 | battle200 卡住单位数 | 0 | 3 |  |
| PASS | 路径 | siegeEnclosed A* 次数 | 1345 | 5524 |  |
| PASS | 路径 | siegeEnclosed A* 展开节点 p95 | 19 | 10608 |  |
| PASS | 路径 | siegeEnclosed 寻路被首段阻挡丢弃 | 0 | 0 |  |
| PASS | 路径 | siegeEnclosed A* 总耗时 | 28.3ms | 8574.6ms |  |
| PASS | 路径 | siegeEnclosed 步均耗时 | 1.7ms | 17.06ms |  |
| PASS | 路径 | siegeEnclosed 寻路失败率 | 0.27 | 0.98 |  |
| PASS | 卡住单位 | siegeEnclosed 卡住单位数 | 0 | 0 |  |
| PASS | 路径 | formation A* 次数 | 5270 | 5344 |  |
| PASS | 路径 | formation A* 展开节点 p95 | 453 | 474 |  |
| PASS | 路径 | formation 寻路被首段阻挡丢弃 | 0 | 15 |  |
| PASS | 路径 | formation A* 总耗时 | 282ms | 157.5ms |  |
| PASS | 路径 | formation 步均耗时 | 1.58ms | 4.36ms |  |
| PASS | 路径 | formation 寻路失败率 | 0 | 0 |  |
| PASS | 卡住单位 | formation 卡住单位数 | 0 | 1 |  |
| PASS | 模拟 | 50 单位 每步均值 | 2.42ms | 2.61ms |  |
| PASS | 模拟 | 50 单位 每步 p95 | 7.11ms | 8.17ms |  |
| PASS | 模拟 | 100 单位 每步均值 | 1.82ms | 3.17ms |  |
| PASS | 模拟 | 100 单位 每步 p95 | 6.49ms | 9.79ms |  |
| PASS | 模拟 | 200 单位 每步均值 | 2.2ms | 6.92ms |  |
| PASS | 模拟 | 200 单位 每步 p95 | 4.15ms | 18.86ms |  |
| PASS | 模拟 | 200 单位 collision | 0.16ms | 0.67ms |  |
| PASS | 模拟 | 200 单位 targeting | 0.11ms | 0.91ms |  |
| PASS | 模拟 | 200 单位 pathfinding | 0.61ms | 0.96ms |  |
| PASS | 模拟 | 200 单位 fog | 0.08ms | 0.98ms |  |
| PASS | 模拟 | 400 单位 每步均值 | 3.66ms | 14.79ms |  |
| PASS | 模拟 | 400 单位 每步 p95 | 5.91ms | 44.53ms |  |
| PASS | 模拟 | 400 单位 collision | 0.56ms | 2.1ms |  |
| PASS | 模拟 | 400 单位 targeting | 0.2ms | 3.03ms |  |
| PASS | 模拟 | 400 单位 pathfinding | 0.77ms | 1.89ms |  |
| PASS | 模拟 | 400 单位 fog | 0.1ms | 1.69ms |  |
| PASS | 模拟 | 增长指数 meanMs（成本∝单位数^k） | 0.21 | 0.87 |  |
| PASS | 模拟 | 增长指数 collision（成本∝单位数^k） | 0.92 | 1.29 |  |
| PASS | 模拟 | 增长指数 targeting（成本∝单位数^k） | 0.26 | 1.44 |  |
| PASS | 模拟 | 增长指数 pathfinding（成本∝单位数^k） | 0.27 | 0.73 |  |
| PASS | 模拟 | 增长指数 fog（成本∝单位数^k） | -0.39 | 0.62 |  |
| PASS | 渲染 | desktop 帧间隔 p50 | 50.1ms | 2383.3ms |  |
| PASS | 渲染 | desktop 帧间隔 p95 | 91.7ms | 2849.9ms |  |
| PASS | 渲染 | desktop render p50 | 11.6ms | 8.6ms |  |
| PASS | 渲染 | desktop 每帧 drawImage | 535.8 | 453 |  |
| PASS | 渲染 | desktop 每帧带 filter 的绘制 | 0 | 39 |  |
| PASS | 渲染 | phone 帧间隔 p50 | 25ms | 1999.9ms |  |
| PASS | 渲染 | phone 帧间隔 p95 | 50.1ms | 2416.5ms |  |
| PASS | 渲染 | phone render p50 | 13.5ms | 6.8ms |  |
| PASS | 渲染 | phone 每帧 drawImage | 406 | 384.8 |  |
| PASS | 渲染 | phone 每帧带 filter 的绘制 | 0 | 38.8 |  |
| INFO | 渲染 | desktop WebGL 帧间隔 p50/p95 | 241.7/308.4ms | 50.1/91.7ms | render p50 25.1 ms（Canvas 2D 11.6）；每帧 draw call 58.7（Canvas 2D drawImage 535.8），四边形 6393.7，转交 2D 叠加层 8，剩余 drawImage 53 |
| PASS | 渲染 | desktop WebGL 回退/页面错误 | 0 | 0 | WebGL 全程运行 |
| INFO | 渲染 | phone WebGL 帧间隔 p50/p95 | 91.7/141.7ms | 25/50.1ms | render p50 17.3 ms（Canvas 2D 13.5）；每帧 draw call 58.2（Canvas 2D drawImage 406），四边形 5514.3，转交 2D 叠加层 8.1，剩余 drawImage 42.5 |
| PASS | 渲染 | phone WebGL 回退/页面错误 | 0 | 0 | WebGL 全程运行 |

## 仍需真机验证（本检查不能代替）

- iPhone 17 / iPad 实机 `?perf=1` 帧率、render/scene、发热与降频（headless 无 GPU，数字只用于提交之间比较）。
- Safari/WebKit 上的渲染与内存（这里只测 Chromium）。
- Cloudflare Worker / D1 实际 CPU、isolate 复用率、D1 往返和真实冲突率；跨设备、弱网、丢包、后台恢复。
- 触控操作、HUD 布局与双语文本（Frontier UI audit 另行执行）。
