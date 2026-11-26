# Sketch 本机协议 v0.3 增量 · P0-48

HTTP 路径仍为 `/local-blender/v1`，配对和指令流程沿用 v0.2。用 [机读定义](schema-v0.3.json) 和 [样例](examples-v0.3.json) 开发。样例中的快照是 `result.snapshot` 的值，保存后也可以在练习和提交记录中读回。

## 快照与场景

- 新画室练习回传 `added`。空数组表示已读到新画室场景，台上还没有学生添加的网格。字段缺省表示旧快照，使用原有的角色表。新画室底板的文件名是 `studio-room.blend`，托管模板身份沿用 `light`／`1`。
- `objects` 保留 `camera-main`、`key-light` 和实际存在的预置 `shape-cube`、`shape-sphere`。台面留空的副本允许省略两项预置静物。若练习用学生添加的形体，按 `added[].role` 读取。环境网格和预置静物都属于模板。
- `added` 每项有 `name`、`primitive`、`role`、`location`、`rotationDeg`、`dimensions`。角色未分配时为 `null`。基本体枚举为 `cube`、`uv_sphere`、`cylinder`、`cone` 和 `unknown`。位置是世界坐标，旋转是世界 XYZ 欧拉角（度），尺寸是应用缩放后的物体局部轴全长。尺寸不随物体旋转改变。
- 摆放要求随练习副本保存。插件按关卡中角色的声明顺序，优先保留已有的有效 `sketch_role`，再从同类型未分配形体中按世界距离选最近的物体。改名或拖动后沿用标签，无需发新指令。
- 插件 0.2.36 起，01 的 `studioObservation.wallRightVisible` 记录右墙在当前视图层是否可见。读取不到时省略，侧视步骤可重新检查。渲染开关独立。
- 相机的 `projection` 记录 Blender 实际画框的最小和最大坐标。透视相机使用相机坐标除以深度后的斜率，正交相机使用相机坐标。灯光的 `direction` 是世界坐标系里的发光方向。网格的 `renderVisible` 对应物体的渲染开关，`material.value` 是线性 HSV 明度。新增读数均可省略，旧快照仍可读取。

## 作答

仍使用浏览器会话。请求的 `unitId` 可省略，由 `questionId` 前缀确定，两者同时传入时必须一致。显式传 `kind` 时题目 ID 为 `单元:kind`，例如 `composition:transfer`。省略 `kind` 走旧观察题请求格式，视为 `look`。

| kind       | POST 字段（另有 questionId） | 回包特有字段                 | 再次提交                 |
| ---------- | ---------------------------- | ---------------------------- | ------------------------ |
| `look`     | `choice`、`answer`           | `choice`、`answer`、`passed` | 回首答                   |
| `predict`  | `choice`                     | `choice`                     | 回首答                   |
| `reflect`  | `text`、`selfCheck`          | `text`、`selfCheck`          | 文本或勾选变动时追加一版 |
| `transfer` | `choice`、`answer`           | `choice`、`answer`、`passed` | 回首答                   |

四种记录都含 `kind`、`questionId`、`unitId`、`answeredAt`。选项序号从零开始，范围 0–63。反思文本最多 200 个 Unicode 字符，去首尾空白后须有内容。自评是零起点的非负整数序号数组，允许没有勾选。重复序号会合并，按序号返回。预测和反思没有 `passed`，观察和新图检验由连接器比较学生选项和课程正确项。

- `POST /answers` 返回保存的记录，首答重试返回原记录和原时间。
- `GET /answers?unitId=studio` 返回该单元每道题的最新记录，按时间倒序。
- `GET /answers/studio%3Areflect` 返回最新一版，未作答回 404。加 `?history=true` 返回 `{ "answers": [...] }`，按提交顺序含反思历次版本，其余题型只有首答。
