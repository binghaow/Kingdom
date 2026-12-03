# P6 渲染盘点（Canvas 2D，2026-12-02，`feature/p6-render`）

数据来源：静态统计 `node scripts/render/inventory.cjs`（按 `public/index.html` 的生产加载顺序，统计每个文件包装了哪些 `KingdomArt` 绘制入口、用了哪些 Canvas 2D 操作）；运行时数据来自 `scripts/perf/late-render.cjs`（后期四国约 400 单位同屏，1920×1080，headless Chromium 无 GPU，默认 Worker 模拟），`--stacks` 统计每帧调用来源，`--profile` 取 CPU 自身耗时。headless 数字只作对比，不是真机帧率。

## 1. 包装层一览（生产加载顺序）

“包装的入口”是该文件里 `A.xxx=` 的赋值次数（每次都把上一层存为 base 再包一层）。“私有画布”是该文件为缓存创建画布 / `canvasCache` 的次数。

| # | 文件（生产加载顺序） | 包装的入口 | drawImage | 路径/fill/stroke | 文字 | filter | 渐变 | 私有画布 |
|---|---|---|---|---|---|---|---|---|
| 1 | visuals.js | unit building node atmosphere | 18 | 10/1/9 | 0 | 1 | 4 | 3 |
| 2 | maritime-art.js | unit×2 building×2 atmosphere landmarks | 5 | 15/1/12 | 1 | 1 | 2 | 1 |
| 3 | dynasty-art.js | unit building | 7 | 11/5/6 | 3 | 3 | 0 | 2 |
| 4 | world-art.js | unit building node worldEffect landmarks fog | 9 | 8/2/5 | 1 | 1 | 0 | 1 |
| 5 | frontier-art.js | unit building | 0 | 12/5/6 | 1 | 0 | 0 | 0 |
| 6 | siege-art.js | unit building | 0 | 21/7/15 | 2 | 0 | 1 | 0 |
| 7 | companion-art.js | unit worldEffect | 0 | 6/3/3 | 1 | 0 | 1 | 1 |
| 8 | immersion-art.js | worldEffect | 0 | 4/1/3 | 0 | 0 | 1 | 0 |
| 9 | architecture-art.js | building | 5 | 12/4/6 | 0 | 1 | 2 | 2 |
| 10 | troop-art.js | unit | 1 | 5/2/3 | 0 | 1 | 0 | 2 |
| 11 | painted-troops.js | unit | 4 | 10/5/3 | 0 | 1 | 0 | 2 |
| 12 | painted-architecture.js | building | 5 | 3/0/3 | 0 | 1 | 0 | 2 |
| 13 | interaction-art.js | unit node worldEffect drawRally | 10 | 9/2/6 | 0 | 2 | 0 | 2 |
| 14 | national-idle.js | unit | 2 | 2/0/2 | 0 | 1 | 0 | 3 |
| 15 | wall-art.js | building | 3 | 1/0/1 | 0 | 1 | 0 | 3 |
| 16 | landmark-art.js | building | 5 | 3/0/3 | 0 | 0 | 0 | 1 |
| 17 | campaign-art.js | unit building worldEffect | 5 | 27/9/13 | 0 | 1 | 3 | 1 |
| 18 | spell-sprites.js | worldEffect | 2 | 0/0/0 | 0 | 0 | 0 | 1 |
| 19 | terrain-art.js | node groundDecals | 2 | 11/3/4 | 0 | 0 | 0 | 1 |
| 20 | clarity-art.js | unit node landmarks | 5 | 8/2/6 | 1 | 1 | 0 | 3 |
| 21 | guardian-art.js | unit node worldEffect | 4 | 5/5/2 | 2 | 2 | 1 | 2 |
| 22 | war-art.js | node worldEffect | 1 | 5/2/2 | 0 | 0 | 0 | 0 |
| 23 | economy-art.js | unit worldEffect landmarks | 5 | 17/4/11 | 2 | 1 | 1 | 3 |
| 24 | detail-art.js | unit node worldEffect atmosphere | 9 | 24/5/11 | 1 | 1 | 0 | 2 |
| 25 | guardian-motion-art.js | unit | 0 | 1/1/1 | 1 | 1 | 0 | 1 |
| 26 | building-damage-art.js | building drawBuildingCollapse | 4 | 0/0/0 | 0 | 0 | 0 | 2 |
| 27 | direction-art.js | unit node | 6 | 3/1/5 | 3 | 0 | 0 | 2 |
| 28 | attack-art.js | unit | 7 | 1/1/1 | 2 | 0 | 0 | 3 |
| 29 | carrier-art.js | unit | 4 | 2/0/2 | 0 | 1 | 0 | 3 |
| 30 | unit-scale.js | unit | 0 | 0/0/0 | 0 | 0 | 0 | 0 |
| 31 | precision-picking.js | building drawOccluded traceEntity | 2 | 0/0/0 | 0 | 0 | 0 | 5 |
| 32 | ground-shadows.js | drawShadows | 2 | 1/3/0 | 0 | 0 | 0 | 1 |
| 33 | animation-v37.js | unit | 0 | 0/0/0 | 0 | 0 | 0 | 0 |
| 34 | panda-art.js | unit | 2 | 3/2/1 | 0 | 0 | 0 | 1 |
| 35 | ant-art.js | unit | 2 | 4/2/2 | 0 | 0 | 1 | 1 |

合计：A.unit 25 层，A.building 14 层，A.node 9 层，A.atmosphere 3 层，A.landmarks 4 层，A.worldEffect 10 层，A.fog 1 层，A.drawRally 1 层，A.groundDecals 1 层，A.drawBuildingCollapse 1 层，A.drawOccluded 1 层，A.traceEntity 1 层，A.drawShadows 1 层


说明：本次实测 `A.unit` 25 层、`A.building` 14 层、`A.node` 9 层（任务描述里的 21/12/8 是较早的数字；`maritime-art.js` 一个文件里包了两次，`visuals.js` 是最底层的定义）。`check-render-registry.cjs` 把这张表冻结为允许清单：任何文件新增一层包装都会失败，新效果必须走渲染通道注册表。

## 2. 每层做什么（按入口归类）

**A.unit（单位，自下而上）**
- 底层画法：`visuals.js`（最早的预渲染单位）→ `maritime-art.js`（船只尺寸与国家化单位，两层）→ `dynasty-art.js`（王朝外观、帧图）→ `world-art.js`（世界单位帧）→ `frontier-art.js`、`siege-art.js`（攻城/空军别名与矢量画法）→ `companion-art.js`（彩蛋伙伴，矢量）→ `troop-art.js`（按国家/装备/时代的矢量剪影，带缓存）→ `painted-troops.js`（手绘兵种精灵 + 国家布料变体缓存）→ `interaction-art.js`（动作状态、功能性船只精灵）→ `national-idle.js`（地区特色待机装备）→ `campaign-art.js`（装备精灵、魔法）→ `clarity-art.js`（玩家队伍色描边、空军/矿石细节、货物，**brightness 滤镜高亮**）→ `guardian-art.js`、`economy-art.js`（守护者姿势、动物/负重姿势）→ `detail-art.js`（共享图集 + 脚底锚点 + 村民背篓，**每单位一个椭圆影子 + 队伍色描边圈**）→ `guardian-motion-art.js`（守护者 6 帧）→ `direction-art.js`（四方向视图 + 队伍色着色缓存）→ `attack-art.js`（四方向攻击动作帧，**脚下队伍色圈 fill+stroke**、受击时 `lighter` 叠加闪光）→ `carrier-art.js`（旗舰四视图）→ `unit-scale.js`（V41 单位缩放，绕脚底 save/scale/restore）→ `animation-v37.js`（前冲/后坐/受击/转身/上下起伏的小变换）→ `panda-art.js`、`ant-art.js`（彩蛋单位，按需加载）。
- 页面（`expansion.js unit()`）在 A.unit 之后再画：商人文字、队伍小椭圆（team>1）、血条、等级与工作标记（矢量 + 文字）。

**A.building（建筑）**：`visuals.js` → `maritime-art.js`×2 → `dynasty-art.js`（首都/国家变体，滤镜）→ `world-art.js`（KC 地标）→ `frontier-art.js`、`siege-art.js`（别名与矢量面板）→ `architecture-art.js`（等距建筑缓存、国家/时代材质）→ `painted-architecture.js`（手绘功能建筑 + 视觉状态）→ `wall-art.js`（城墙/城门模块精灵）→ `landmark-art.js`（十国地标图集）→ `campaign-art.js`（骑术学院）→ `building-damage-art.js`（受损贴花与血量阶段、倒塌时间线）→ `precision-picking.js`（按不透明像素点选：画一遍并缓存遮罩；选中时描边）。页面再画血条、名称、生产进度条（矢量 + 文字）。

**A.node（资源点）**：`visuals.js` → `world-art.js` → `interaction-art.js`（尸体）→ `terrain-art.js`（材质栅格）→ `clarity-art.js`（资源阶段）→ `guardian-art.js`（珍珠滩）→ `war-art.js`（密林）→ `detail-art.js`（树木图集帧 paintFrame）→ `direction-art.js`（动物四方向）。

**其它入口**：`A.atmosphere`（草地/水面细节，3 层，含大量短曲线 stroke）、`A.landmarks`（4 层）、`A.worldEffect`（战斗/魔法特效，10 层，粒子与火花线）、`A.drawShadows`（ground-shadows.js：建筑/树木投影精灵 + 单位影子）、`A.drawOccluded`/`A.traceEntity`（precision-picking.js：被遮挡单位轮廓、选中描边）、`A.fog`（world-art.js：每次迷雾修订新建一张小画布，放大画满整图）、`A.groundDecals`（terrain-art.js：建筑落成时在地形画布上画痕迹）、`A.drawRally`、`A.drawBuildingCollapse`。

**纯精灵 vs 矢量/文字**
- 纯精灵（drawImage 为主，可直接进 WebGL 图集）：地形（一张约 8.5 MP 的烘焙画布）、建筑/树木/资源精灵、单位各方向帧与攻击帧、投影精灵、迷雾画布、粒子贴图（combat-fx-v37）。
- 简单矢量（WebGL 第一段已改成四边形批量绘制）：单个/多个整椭圆填充（影子、队伍色圈、小椭圆）、纯色 fillRect（血条底与条）、直线/曲线/圆弧描边（队伍色描边圈、弹道与火花线、草叶曲线）。
- 仍留在 2D 叠加层（WebGL 模式下画在所有精灵之上）：文字（标签、伤害数字）、多边形填充（`fill:path`，如小鱼、星形）、渐变/图案填充、虚线、Path2D、带裁剪的绘制、`hue-rotate` 等其它滤镜。

## 3. 后期每帧最贵的部分（Canvas 2D，headless，默认 Worker）

后期四国约 400 单位、可见 297：FPS 10，帧间隔 p50 100 ms；HUD：render 27.7/50.7 ms（p50/p95），其中 entities 19.7 ms（units 17.6 ms）、grass（atmosphere）4.4 ms、occlusion 2.1 ms；每帧 drawImage 650 次、`ctx.save` 1266 次。

CPU 自身耗时（`--profile`）：`(program)` 61%（原生绘制/软件光栅）、`save` 7.0%、包装链里的属性访问 6.5%、`drawImage` 2.5%、`sizeOf`（visuals.js 测量）2.2%、GC 1.4%、`interpolate`（unit-motion）1.0%、Worker 帧应用 0.9%。

每帧调用来源（`--stacks`）：
| 调用 | 每帧次数 | 来源 |
|---|---|---|
| save | 309 | expansion.js 实体循环（每个实体一次 save/restore） |
| drawImage | 192 | attack-art.js A.unit（单位帧） |
| save | 187 | attack-art.js A.unit |
| drawImage | 179 | combat-fx-v37.js 粒子 |
| save | 118 + 118 + 104 | unit-scale.js、animation-v37.js 各层的 save/restore |
| drawImage / save | 90 / 89+88 | detail-art.js 树木 paintFrame |
| drawImage | 62 | ground-shadows.js 投影 |
| stroke（另测） | 约 750 | attack-art.js 队伍色圈、war-art.js 火花线、visuals.js 草叶曲线、combat-fx-v37 弹道线、detail-art.js 村民影子圈 |

结论：最贵的是**单位链**（25 层包装，每单位多次 save/restore + 1–2 次 drawImage + 一次椭圆 fill/stroke），其次是战斗粒子和草地细节。WebGL 第一段把 drawImage、椭圆、纯色矩形和描边都变成批量四边形（后期场景从约 650 次 drawImage + 750 次 stroke 降到每帧约 40 次 draw call），但**包装链本身的 JS 开销还在**（save/restore、测量、姿势计算），这要靠第二段把单位链改成数据驱动的精灵选择（见 progress.md 剩余工作）；远景降细节（LOD）已经绕开了整条链。
