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

## 结业创作

`POST /attempts` 使用 `lessonId: "creation-01"`，返回 `unit: "creation"`。首次打开优先从 07 最后一次合格作业复制工程，缺少上游时使用静物预设。再次打开同一练习槽可接续已保存的个人副本。

| 步骤 | 网页提交到本次尝试的作业字段 | 连接器校验 |
| --- | --- | --- |
| `theme` | `creation.theme`，1–120 字 | 实际可见的前、中、后三件静物 |
| `compose` | `stepId` 与检查命令相同 | 三件静物的距离、前后层次、相机画幅与安全留白 |
| `contrast` | `stepId` 与检查命令相同 | 主辅光功率比与两件静物的材质参数差异 |
| `submit` | `creation.theme` 及 `creation.reflection`，调整依据限 1–600 字 | 同尝试前三步通过、主题已确认、当前场景四项重新评分，成图与工程验证通过 |

1. 四步均从 `POST /attempts/{attemptId}/commands` 发起 `read_scene`，附本步 `stepId`。连接器确认选定窗口插件版本达到 0.2.37。最后一步派发 `creationRenderPath` 与 `creationProjectPath`，两者由连接器按尝试和命令分配，租约五分钟。
2. 插件渲染最终相机、保存工程副本。PNG 的两个 tEXt 字段及 Blender 场景自定义属性 `sketch_creation_attempt`、`sketch_creation_submission` 分别保存尝试号与命令号。成功回执的 `result.creationDigests.render` 和 `project` 为各自文件的小写 SHA-256。独立的 `frame` 或 `frameState` 记录检查当时的原生视口。
3. 网页以同次命令号调用 `POST /attempts/{attemptId}/homework`。连接器按成功回执重新判分，核对所选窗口、任务归属、PNG 结构及画幅、工程结构和两个摘要。对同一检查重试沿用相同作业号。返回的作业可经 `GET /homework?lessonId=creation-01` 或 `GET /homework/{homeworkId}` 查回。
4. 成套终稿完整时，`homework.creation` 同时提供 `renderUrl` 和 `projectUrl`，分别下载 `GET /homework/{homeworkId}/final.png` 和 `GET /homework/{homeworkId}/final.blend`。文件删除或修改后，作业保留历史得分并省略两个链接。学生已独立下载的文件可在学习进度重置后继续打开。
5. 版本不符返回 `extension_outdated`。窗口切换、前置步骤未归档、作品文件缺失或不匹配等会返回 `creation_adjustment` 和中文恢复说明。最终文件校验失败不会登记结业成绩。

[机读定义](schema-v0.3.json) · [Blender 4.5.16 实测交互样本](creation-wire-v0.3.json)
