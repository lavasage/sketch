# 关卡配置格式 v0.1

闯关关卡的机读格式与判分口径。**一份文件描述一个单元**：单元定位、模板（对象与包围盒）、若干关卡。

| 文件                                 | 作用                                   | 谁读                |
| ------------------------------------ | -------------------------------------- | ------------------- |
| `light-unit.levels.json`             | 光影单元三关的完整配置                 | 插件、网页外壳、MCP |
| `level-format.schema.json`           | 上面这份文件的 JSON Schema（draft-07） | CI、编辑器补全      |
| `light-unit.md`                      | 三关的人读规格与设计依据               | 人                  |
| `tools/score.mjs`                    | **判分参考实现**，唯一口径             | 三方移植对照        |
| `tools/verify.mjs`                   | 结构与判分自检                         | CI                  |
| `tools/render-levels.py`             | 按配置重建场景并出图（Blender）        | QA、出图            |
| `tools/fixtures/light-template.json` | 模板出厂快照（Blender 实采）           | 自检                |
| `images/`                            | 三关起点／解出对照图                   | 人                  |

## 判分只有三个原语

命中度 = Σ（权重 × 单项命中）÷ Σ 权重；单项命中由"差距"经 `full`／`zero` 线性折算：

```
hit = 1                       当 d ≤ full
    = 1 − (d − full)/(zero − full)   当 full < d < zero
    = 0                       当 d ≥ zero
```

| kind          | 差距 d 怎么算              | 用在哪           |
| ------------- | -------------------------- | ---------------- |
| `coverage`    | `1 − 格子被影子盖住的比例` | 影子落点类目标   |
| `band`        | `max(0,                    | 量 − target      | − tol)`；`scale: log2`时改为`max(0, | log₂(量/target) | − tol)` | 角度、比例、受光占比 |
| `tipDistance` | 影子尖到定点的世界距离     | 备用，本单元未用 |

**量（quantity）** 全部由协议快照里的数值算出，`band` 目前支持：

| quantity                        | 定义                                                     |
| ------------------------------- | -------------------------------------------------------- |
| `shadowTip.x` / `shadowTip.y`   | 对象包围盒 8 角投影到地面后，距底面中心最远的那个点      |
| `shadowLength`                  | 该点到物体底面中心的距离                                 |
| `key.azimuth` / `key.elevation` | 主光相对「相机→主体」轴的水平方位角（画面右为正）／仰角  |
| `keyFillRatio`                  | 主光能量 / 辅光能量                                      |
| `sphereLit`                     | 球面可见受光面积占比 `(1 + d·v)/2`，d 指向灯、v 指向相机 |

三个量值得单独说明：

- **影子是几何影子**：把物体的世界坐标包围盒 8 个角点沿"灯→点"投到地面，取凸包。点光源下这是精确解；面光有半影，见下面「已知边界」。底面角点 t = 1 不动，顶面角点 t = Lz/(Lz−z)。
- **覆盖比例**是影子多边形与格子矩形求交后的面积比（Sutherland–Hodgman 裁剪 + 鞋带公式），0–1 连续，学生眼睛看到的"格子黑了没"就是它。
- **受光占比**是平行光下球体可见受光面积的解析式，只依赖灯、物体、相机三点，与渲染无关。

星级：`stars` 是递增的 `minScore` 数组，`passScore` 必须等于一星阈值；带 `hard: true` 的项还要各自命中 ≥ `hardFloor`，否则整关不算通关。

## 快照需要什么

配置里 `requires.snapshot` 列了判分要读的字段。**与协议 v0.1 的差异有两处**：

1. **辅光不在快照里**。v0.1 的 `snapshot.objects` 固定为 `key-light`、`camera-main`、`shape-cube`、`shape-sphere` 四个，没有 `fill-light`。第 2、3 关的主辅比要用它。
2. **没有灯参数**。`worldTransform` 只有 `location`／`rotationQuaternion`／`scale`，拿不到 `energy`。

建议 v0.2 快照**加一个可选顶层 `lights` 段**，对象形状完全不动，向后兼容：

```json
{
  "templateId": "light",
  "templateVersion": 1,
  "objects": {
    "key-light": {
      "location": [-3, -3.2, 4.9],
      "rotationQuaternion": [0.86, 0.36, -0.14, -0.34],
      "scale": [1, 1, 1]
    },
    "…": "…"
  },
  "lights": {
    "key-light": { "energy": 1320, "size": 1.2 },
    "fill-light": { "energy": 130, "size": 4.0 }
  }
}
```

形状以 `tools/fixtures/light-template.json` 为准（Blender 4.5.16 实采）。`lights` 缺失时，`score.mjs` 会退回去读 `objects[id].light`；两者都没有则明确报错，不会静默算成 0。

**这个扩展需要 Leader 拍板**：`requires.note` 里写了同一件事。若不加 `lights`，第 2、3 关只能去掉主辅比项，两关的教学点各丢一半。

## 三方各自要做什么

### Blender 插件（P0-24）

1. 按 `template.objects[id].bounds` 校验实际网格尺寸，不一致就报错（不要静默用配置的值）。
2. 按 `scene.overrides` 载入关卡起始状态；`scene.overlays` 里的 `rect`／`line` 画在视口地面（`groundPlaneZ`）上。
3. `interaction.locked` 里的对象在视口里锁住（不可选、不可变换）；`interaction.operable` 的对象只能按 `translate` 的范围平移。
4. 拒绝 `commands.allow` 之外的任何指令，回 `command_not_allowed` 并记来源。
5. 每次改动后把快照推给网页（含 `lights`），并标注来源 `manual`／`browser`／`agent`。

### 网页外壳（P0-27）

1. 读同一份 JSON 渲染关卡卡、目标、提示卡、揭晓页。
2. 用 `tools/score.mjs` 的移植版算实时命中度——**必须逐项对齐**，否则学生看到的分数和插件判的不一样。
3. 命中度面板要露出每一项的当前值与目标（例如"影子覆盖 0.72 / 目标 0.98"），这是学生唯一的仪表盘。
4. `limits.maxAgentTurns` 到顶后不再接受新指令，但允许继续读场景。

### MCP 工具层（P0-29）

1. 工具集**由当前关卡的 `commands.allow` 生成**，不是固定表：第 1 关不该出现"改灯能量"这个工具。
2. 工具参数受 `interaction.translate` 的范围约束，越界直接报错。
3. 每次调用计一轮；`read_scene` 也计，但允许在同一轮里读多次（由实现决定，需与 P0-27 对齐）。
4. 改动来源标记 `agent`，成绩里可查。

## 自检

```sh
# 判分实现自身的几何断言（8 项）
node docs/design/levels/tools/score.mjs --self-test

# 关卡配置：结构、一致性、起点不通关／参考解满星／挪开掉星
node docs/design/levels/tools/verify.mjs

# 额外与 Blender 实际状态对账（先跑下面的出图脚本拿到报告）
node docs/design/levels/tools/verify.mjs /path/to/levels-report.json
```

按配置重建场景并出图（会启动 Blender，`light.blend` 用仓库里的练习文件）：

```sh
blender -b apps/web/public/blender-lessons/light.blend \
  --python docs/design/levels/tools/render-levels.py -- \
  docs/design/levels/light-unit.levels.json /tmp/light-frames
```

脚本会把 `LEVELS_JSON_BEGIN` 之间的快照报告打到标准输出，存成文件即可喂给 `verify.mjs`。

`verify.mjs` 检查的四类东西：

1. **结构**：字段齐全、id 唯一、index 连续、权重和为 1、星级递增且一星等于 `passScore`、指挥关必须有提示词卡与轮次上限。
2. **一致性**：判分用的矩形必须同时出现在 `overlays`（学生看不见的目标不能算数）；可操作与锁定不冲突；白名单里没有越权命令；参考解碰过的对象必须可操作、改灯必须有 `set_light_energy`。
3. **判分**：起点必须不通关；参考解必须满星；再把参考解挪开一点必须掉星——阈值不是摆设。
4. **对账**（可选）：Blender 按同一份配置还原出的起始／解出状态，与"模板快照 + 补丁"推算的结果逐位一致。

## 调参指南

要改难度，只动 `scoring.terms` 里的四个数，不要改判分代码：

| 想要       | 改什么                                                     | 光影第 1 关的实际影响                                    |
| ---------- | ---------------------------------------------------------- | -------------------------------------------------------- |
| 更宽容     | 调大 `zero`                                                | `cover.zero` 0.40 → 0.55，覆盖率 0.6 也能得分            |
| 更严格     | 调小 `tol` / 调大 `full`                                   | `tip-band.tol` 0.35 → 0.2，三星窗口从 1.70 m 收到 1.10 m |
| 换判分重心 | 改 `weight`                                                | `cover` 0.6／`tip` 0.4 → 0.8／0.2，更看重覆盖            |
| 换目标位置 | 改 `rect` 与 `overlays` 里的矩形（两处必须一致，自检会查） | —                                                        |

改完跑 `verify.mjs`：它会告诉你新阈值下起点是否就已经通关、参考解是否还拿得到三星。

## 已知边界

- **半影**：判分用几何影子，实际灯有 1.2 m 尺寸，影子边缘有过渡。目标格离遮挡物越远，"数学上盖住"和"看起来盖住"差得越多。第 1 关的格子离立方体底面 1.6 m，像素实测格内亮度 0.779 → 0.311；再往外推就不该用覆盖率判分了。
- **影子尖端的定义**：取 8 个投影角点里距底面中心最远者。主光从物体前方移到后方时，最远点会从"身后那个角"跳到"身前那个角"，数值上出现一次不连续（第 1 关在主光 y ≈ 0.7 处）。跳跃点两侧都离目标很远，不影响判分，但**提示卡不要按尖端绝对值写文案**。
- **格子与世界轴对齐**：相机有 8.8° 的 Z 旋转，所以地面上的正方形在画面里略微倾斜。这样学生按 G、X／G、Y 时直觉仍然成立，代价是画面里看不出"正"。要改成随相机对齐，得把 `rect` 换成四角坐标，会牵动三方实现，本轮没做。
- **`tipDistance` 原语保留但未用**：它是"把影子尖推进格子"那类目标的入口，第 1 关最初的方案用过，因半影问题换成了覆盖率。留着给后续单元（透视的角点误差可能用得上）。
- **只有光影一个单元**：透视／体积／材质单元的格式应当能复用，但还没写过第二份，`formatVersion` 仍是 0.1，第一个非光影单元落地时再定是否升版。
