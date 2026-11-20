# P0-48 画室模板与 QA 步骤

插件 0.2.8 支持新画室快照。画室静物台约 1.65 × 1.18 米，台面离地约 1.06 米。深灰衬布覆盖整个台面，四角垂得更长。四份 `.blend` 位于 `apps/web/public/blender-lessons/`。连接器可用 `templateId: "light"`、`lessonId: "p048-composition-sample"` 创建构图样例，继续使用 `open_exercise`、`read_scene`，走独立练习槽。

| 文件                                   | 台面           | 可操作                   |
| -------------------------------------- | -------------- | ------------------------ |
| `studio-room.blend`                    | 空，作为底板   | 视角                     |
| `studio-room-walk-around.blend`        | 预置方体与球体 | 视角                     |
| `studio-room-composition-sample.blend` | 空             | 学生形体、相机朝向与焦距 |
| `studio-room-light.blend`              | 空             | 学生形体、主光平移       |

场景内 `sketch_setup` 写入摆放角色、类型和目标位置。生成脚本在 `docs/design/levels/scenes/build_studio_room.py`。四个文件的墙、地、台架、衬布、辅光保持锁定，现有课件和练习 ID 继续使用原入口。

四份画室素材沿用现有石膏示范图的哑光材质、灰阶、主光和弱辅光。离线预览由 `docs/design/levels/scenes/render_studio_room.py` 批量出图。

## 网页判分接口

- 摆放调用 `checkSetup(level.setup, snapshot)`。逐项返回 `role`、`field`、轴向 `axis`、实际值 `value`、目标值 `target`、带正负的差值 `delta`、容差 `tolerance`、通过状态 `ok`。缺少形体时 `value` 为 `null`，另有一条 `primitive` 提示。关卡没指定容差时，位置与尺寸各轴 0.05，欧拉角各轴 2°，焦距 0.1 mm。
- 微调调用 `scoreLevel(level, snapshot, { initialSnapshot })`。位移按到摆放目标的三维距离，旋转按两个姿态的最小夹角，尺寸按三轴最大差。相机或灯光省略摆放中心时，从 `open_exercise` 的初始快照读取。没有列入 `adjust.operable` 的摆放项仍须在原放置容差内。
- `adjust.issues` 有角色、字段与问题代码，引发的判分项在 `terms[].reasons` 中返回同样的原因并记零分。范围内的分项仍计分。有范围问题时整关不能通过。低于目标容差或高于目标容差时，分项通过 `direction` 和 `advice` 返回配置的方向文案。

| 量                  | 参数及取值                                                   |
| ------------------- | ------------------------------------------------------------ |
| `frame.overlap`     | `of: [前景, 后景]`，投影包围框相交面积占后景框可见面积的比例 |
| `depth.order`       | `of` 从近到远，沿相机视线深度严格递增且均在镜头前返回 1      |
| `view.faceAngle`    | `object`，局部 -Y 正面与物体到相机方向的水平夹角（度）       |
| `camera.pitch`      | 相机俯仰绝对值（度）                                         |
| `pair.contact`      | `of: [上方, 下方]`，上下接合面高度偏差与水平间隙合成的距离   |
| `pair.axisAligned`  | `of: [对象 A, 对象 B]`，两个中心在水平面上的距离             |
| `object.proportion` | `object`，`axes` 依次指定分子、分母局部轴，默认 `["z", "x"]` |

## QA 脚本

在工作树根目录运行。先查 47830、47831、47832、47850 是否有监听实例，有占用时在分配范围内换空闲端口。每次真实 Blender 验证都会在指定目录下创建独立的状态、登记和 Blender 用户目录。

```powershell
Set-Location E:/Sage/Sandbox/Worktrees/sketch/sketch-p0-local
Get-NetTCPConnection -State Listen -LocalPort 47830,47831,47832,47850 -ErrorAction SilentlyContinue
$verify = 'E:/Sage/Sandbox/Verify/P0-48'
$tmp = Join-Path $verify ('qa-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
New-Item -ItemType Directory -Force $tmp | Out-Null
$env:TEMP = $tmp
$env:TMP = $tmp
$env:SKETCH_PROTOCOL_PORT = '47830'
$env:SKETCH_CONNECTOR_TEST_PORT = '47831'
node services/local-connector/src/validate-protocol.ts
pnpm exec vitest run --configLoader runner services/local-connector
node --test docs/design/levels/tools/score-studio-room.test.mjs
node docs/design/levels/tools/score.mjs --self-test
node docs/design/levels/tools/score-frame.mjs --self-test
$env:SKETCH_CONNECTOR_TEST_PORT = '47832'
pnpm check
```

```powershell
Set-Location E:/Sage/Sandbox/Worktrees/sketch/sketch-p0-local
$blender = 'E:/Sage/Environment/Sketch/Blender/blender-4.5.16-windows-x64/blender.exe'
node services/local-connector/scripts/check-studio-room.mjs $blender E:/Sage/Sandbox/Verify/P0-48 47850
```

预期空台面回 `added: []`；方体 X 故意偏 0.05 米 时返回数值差；到位后通过摆放；球改名和移动 0.3125 米后仍属原角色且这一项为 0 分；移回到限制内后构图过关。输出目录内有 `result.json` 保存每阶段回读和判分。此脚本用真实 Blender 的后台模式及回执验证数值，画面回传沿用课堂发布流程。

## 交给 Leader 组织的真人复核

1. 用 Blender 4.5 打开 `studio-room-walk-around.blend`，用小键盘 1、3、7 或中键转动视口。预期能从不同角度看清台面上的方体和球体，墙面、桌缘与布褶不盖住主体，无法选中或拖动预置物和画室环境。
2. 打开构图样例副本。预期台面为空。添加立方体和 UV 球，在 N 面板按 `sketch_setup` 的位置和尺寸摆放。预期能选中和拖动学生创建的两件物体，画室台架、地面和墙面仍锁定。
3. 如已有接 v0.3 的网页构建，按样例参数检查摆放，把球体 X 从 0.25 改为 −0.0625，再改为 0.0875。预期依次看到通过摆放、超出范围且重叠项零分、移回范围内后过关。新样例应与现有三个单元的入口分开验。
