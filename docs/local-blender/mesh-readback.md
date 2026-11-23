# P0-55 结构课网格读回

插件 0.2.10 的 `added[]` 每项可带 `mesh`。位置、旋转与尺寸仍在原字段。

```json
{
  "vertexCount": 64,
  "faceCount": 34,
  "profile": [0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1],
  "bevelled": false,
  "smooth": false
}
```

`profile` 是按物体局部 Z 轴从底到顶，在 17 个等间距高度上读取到的最大外轮廓半径，单位米。修改拓扑后仍保留先前认定的角色。书脊倒角可由顶点拓扑的斜面带或已启用且宽度大于零的倒角修改器识别。`smooth` 为真表示每个面都已平滑着色。

`added[]` 另有可选的 `parent`。学生把灯杆设为底座的子级时，灯杆这项的 `parent` 是 `lamp-base`。没有父子关系，或父级不是另一件学生物体时，这个字段为 `null`。合并成一个网格后只剩一件，台灯收尾用外框判断：宽 10–20 厘米、高 18–28 厘米也算通过。

`mesh.smooth` 为真表示每个面都已平滑着色。它和 `pair.parented` 在关卡里标 `stepOnly`，整关判分跳过，只有步骤 `assemble` / `smooth` 才查。

立方体（棱不超过 24 条）另带 `edges`：每条棱两个世界坐标点，给网页叠消失线。原理化材质另带 `material.value` / `roughness` / `metallic` / `transmission`。快照另有 `lights`（点光 0、日光 1、聚光 2、面光 3，色温看红减蓝）和 `viewport`（`PERSP` / `ORTHO` / `CAMERA`）。

| 判分量             | 参数                                 | 数值                                                                                                               |
| ------------------ | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| `mesh.profile`     | `object`、17 项 `profile`            | 各高度半径差的最大绝对值。结果附 `profile.heightFraction` 和带正负的 `profile.delta`，供页面说明哪一段偏粗或偏细。 |
| `mesh.vertexCount` | `object`                             | 原网格顶点数，可配目标区间。                                                                                       |
| `mesh.dimensions`  | `object`、`axis` 或三个 `dimensions` | 单轴长度，或与三轴目标的最大绝对误差。                                                                             |
| `mesh.bevelled`    | `object`                             | 检出为 1，未检出为 0。                                                                                             |

剖面轮廓绘制支持从摆放对象读取 `profile` 和高度。正式结构关卡的轮廓开关待随课程配置接线。课堂自建素材用 `asset-*` ID，在启用了素材库的画室中可通过 Blender 侧栏添加。十二件素材均按 CC0 1.0 公开。[素材清单](../../extensions/sketch_classroom/still-life-assets/ASSET-LICENSES.md)

能力账本沿用已有采样：`object.add`、`object.duplicate`、`mesh.editMode`。可读到 Blender 原生操作且网格确实变化时记挤出、环切、倒角、内插或合并；只确认网格发生变化时记 `mesh.edit`。

## 基础候选 QA

```powershell
Set-Location E:/Sage/Sandbox/Worktrees/sketch/sketch-p0-local
$run = 'E:/Sage/Sandbox/Verify/P0-55/qa-assets'
$blender = 'E:/Sage/Environment/Sketch/Blender/blender-4.5.16-windows-x64/blender.exe'
New-Item -ItemType Directory -Force "$run/user","$run/data" | Out-Null
$env:BLENDER_USER_RESOURCES = "$run/user"
$env:BLENDER_USER_CONFIG = "$run/user/config"
$env:BLENDER_USER_SCRIPTS = "$run/user/scripts"
$env:BLENDER_USER_EXTENSIONS = "$run/user/extensions"
& $blender -b --factory-startup --offline-mode --disable-autoexec apps/web/public/blender-lessons/studio-room-structure.blend --python-exit-code 1 --python extensions/sketch_classroom/tools/check_still_life_assets.py
node --test docs/design/levels/tools/score-studio-room.test.mjs
```

第一条逐件确认许可标识、底面原点、材质切换、素材 ID 和网格读数。请 QA 另在独立窗口执行 Blender 原生挤出、环切、倒角、内插与合并，记录环境是否提供对应操作名，并确认收到的账本证据。
