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

`added[]` 另有可选的 `parent`。灯杆设成底座的子级时，灯杆的 `parent` 是 `lamp-base`。判分量是 `object.parent`：只认这个父子关系。合并成一个网格后角色没了，不算通过。

`mesh.smooth` 为真表示每个面都已平滑着色，否则为 0。台灯的 `parented` 和陶罐的 `smooth` 都是整关的硬性项。

立方体（棱不超过 24 条）另带 `edges`：每条棱两个世界坐标点，给网页叠消失线。原理化材质另带 `material.value` / `roughness` / `metallic` / `transmission`。快照另有 `lights`（点光 0、日光 1、聚光 2、面光 3，色温看红减蓝）和 `viewport`（`PERSP` / `ORTHO` / `CAMERA`）。

| 判分量             | 参数                                 | 数值                                                                                                               |
| ------------------ | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| `mesh.profile`     | `object`、17 项 `profile`            | 各高度半径差的最大绝对值。结果附 `profile.heightFraction` 和带正负的 `profile.delta`，供页面说明哪一段偏粗或偏细。 |
| `mesh.vertexCount` | `object`                             | 原网格顶点数，可配目标区间。                                                                                       |
| `mesh.dimensions`  | `object`、`axis` 或三个 `dimensions` | 单轴长度，或与三轴目标的最大绝对误差。                                                                             |
| `mesh.bevelled`    | `object`                             | 检出为 1，未检出为 0。                                                                                             |

剖面轮廓绘制支持从摆放对象读取 `profile` 和高度。正式结构关卡的轮廓开关待随课程配置接线。课堂自建素材用 `asset-*` ID，在启用了素材库的画室中可通过 Blender 侧栏添加。十二件素材均按 CC0 1.0 公开。[素材清单](../../extensions/sketch_classroom/still-life-assets/ASSET-LICENSES.md)

能力账本沿用已有采样：`object.add`、`object.duplicate`、`mesh.editMode`。可读到 Blender 原生操作且网格确实变化时记挤出、环切、倒角、内插或合并；只确认网格发生变化时记 `mesh.edit`。

## 判分验证

```sh
node docs/design/levels/tools/check-structure-samples.mjs
node --test docs/design/levels/tools/score-studio-room.test.mjs
```
