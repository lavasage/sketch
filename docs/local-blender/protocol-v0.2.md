# 协议 v0.2 · 能力账本与检查画面

连接器接受 `protocolVersion` 为 `0.1` 与 `0.2` 的扩展。未知版本按 `version_mismatch`（426）拒绝。

REQ-019 起，随包插件在当前窗口的 `document` 中上报 `protectsPersonalWork: true`，表示它会在切换工程前于 Blender 主线程检查未保存修改（含未命名工程与另存的个人副本）。网页从 `GET /status` 的 `extension.protectsPersonalWork` 判断选定窗口是否具备该能力。连接器在派发 `open_exercise` 时再次核对领取指令的窗口。缺少该能力时，指令以 `extension_outdated` 结束，安装随包 ZIP 后可重新开练。具备保护能力但有未保存作品时，插件返回 `unsaved_changes`，待学生处理后手动重试。

新增五件事：扩展上报能力事件、网页回填判分结果、两个账本读取接口，以及「检查」顺带回传一张画面（第 4 节）。另加一个可选的 `lessonId`（第 5 节），让同一个连接器按关卡打开不同单元的副本；「拍一张」的只读指令在第六节；作业归档在第七节。

## 为什么要记

课程主线要求「用一次记一次」，能力账本进工具托盘与单元结束卡。检测方式来自 P0-34 探针：**状态差分**，不是操作记忆（`wm.operators` 实测恒为空）。

## 1. 上报能力事件

```
POST /local-blender/v1/extension/capability-events
Authorization: Bearer <token>
```

```json
{
  "protocolVersion": "0.2",
  "instanceId": "…",
  "attemptId": "fa9eed49-…",
  "events": [
    {
      "eventId": "9b1c…",
      "capabilityId": "transform.move",
      "at": "2026-11-18T04:51:30.262Z",
      "startsStep": true
    }
  ]
}
```

```json
{ "accepted": 4, "duplicates": 0, "steps": 1, "capabilities": 2 }
```

- 一批 1–200 条。`eventId` 用于去重：扩展断线重发同一批不会把步数记两遍。
- **只传能力 ID、时间与是否开启操作段，不传任何场景内容**（姿态、坐标、画面都不上传）。
- 当前文档必须就是这份练习，否则 `409 attempt_not_connected`：宁可拒收，也不要把 A 关的操作记到 B 关。
- 已提交的练习不再记账（`409 attempt_not_connected`）。
- 空批按 `invalid_request`（400）拒绝：没有事件就不该写账本。

## 2. 回填判分结果

```
POST /local-blender/v1/attempts/{attemptId}/outcome
```

```json
{ "achieved": true, "score": 3 }
```

判分公式在网页与关卡配置里，连接器不重复实现；这里只记「这一关算不算过」。`score` 可省略（0–5），`achieved` 必填。返回单次实练的能力视图加一条 `outcome`。

## 3. 读取接口

```
GET /local-blender/v1/attempts/{attemptId}/capabilities
GET /local-blender/v1/capabilities
```

```json
{
  "attemptId": "fa9eed49-…",
  "lessonId": "light-01-shadow-tile",
  "achieved": true,
  "steps": 3,
  "capabilities": [
    {
      "capabilityId": "view.orbit",
      "events": 1,
      "steps": 1,
      "firstAt": "2026-11-18T04:51:30.262Z",
      "lastAt": "2026-11-18T04:51:30.262Z"
    }
  ]
}
```

`GET /capabilities` 把全部实练汇总成账本，供主页工具托盘与单元结束卡直接渲染：

```json
{
  "protocolVersion": "0.2",
  "capabilities": [
    {
      "capabilityId": "transform.move",
      "events": 1,
      "steps": 1,
      "firstAt": "…",
      "lastAt": "…",
      "achievedAttempts": 1,
      "status": "mastered"
    }
  ]
}
```

## 4. 检查画面回传

> **插件 0.2.28 起口径变更**：检查图改为「按下检查那一刻的三维视窗原图」，不再从场景相机渲染、不再转灰度，尺寸也不再固定 1200 px（跟随视窗真实像素）。字段在本节基础上新增 `source`／`status`／`reason`／`frameState`，`GET /frames/<commandId>.png?image=frame` 固定返回原图。以 [viewport-reveal.md](viewport-reveal.md) 为准；下文保留 v0.2 当时的口径作为历史记录。

「检查」除了回快照，还顺手从练习相机出一张灰度图，供单元「比」这一步与名作、示范并排。图只存本机、不上传；v0.1 客户端不传 `framePath`，行为与原来一字不差。

插件 0.2.7 起，明暗检查从使用场景灯光的相机视图出图并恢复检查前视口设置。连接器为该检查预留 50 秒租约，网页等待上限为 60 秒，以覆盖首次加载着色器的耗时。其他指令仍用原租约。缺图时快照与既有判分流程照常。

### 4.1 指令带落盘路径

连接器派发 `read_scene` 时在指令里多给一个 `framePath`（扩展通道可见）：

```json
{
  "sessionId": "…",
  "attemptId": "…",
  "templateId": "light",
  "templateVersion": 1,
  "commandId": "…",
  "leaseId": "…",
  "leaseExpiresAt": "…",
  "type": "read_scene",
  "exercisePath": "…\\…\\light-01-shadow-tile.blend",
  "framePath": "…\\frames\\<attemptId>\\<commandId>.png"
}
```

- 路径由连接器生成，扩展只能往这一个位置写；写到别处不算数。
- 只有 `read_scene` 带 `framePath`，`open_exercise`、`select_key_light`、`save_submission` 不带。
- 老扩展不认这个字段，回执里没有 `frame`，连接器按「这次没图」处理，不报错。

### 4.2 扩展回执带 frame

成功回执的 `result` 可多一段：

```json
"result": {
  "snapshot": { "…": "同 v0.1" },
  "frame": {
    "path": "…\\frames\\<attemptId>\\<commandId>.png",
    "width": 1200,
    "height": 675,
    "bytes": 376336,
    "captureMs": 602.1
  }
}
```

- `path` 必须等于指令给的那一个，否则整条回执 `400 invalid_request` 拒收——扩展不能往别处写图。
- `width`／`height`／`bytes` 为正整数，`captureMs` 为非负数。这几个数只用来对账，网页拿到的宽高以 PNG 文件头为准，不信扩展自报。
- **`frame` 只出现在扩展回执里。** 网页读的指令视图（`GET …/commands/{commandId}`）的 `result` 仍然只有 `snapshot`，图一律走 4.3 的列表与 4.4 的取图。
- 出图失败（没有相机、上下文不对、磁盘写不进）时扩展**不报错、不带 `frame`**，判分照常。连接器若收到 `frame` 但文件不在或不是 PNG，记一条 `storage_failed` problem，回执仍按成功结束。

### 4.3 列出一次练习的画面

```
GET /local-blender/v1/attempts/{attemptId}/frames
```

```json
{
  "attemptId": "44ca3000-0700-4000-8000-000000000003",
  "frames": [
    {
      "commandId": "44ca3000-0700-4000-8000-000000000006",
      "url": "/local-blender/v1/attempts/44ca3000-0700-4000-8000-000000000003/frames/44ca3000-0700-4000-8000-000000000006.png",
      "width": 1200,
      "height": 675,
      "bytes": 376336,
      "captureMs": 602.1,
      "capturedAt": "2026-11-18T08:12:31.004Z"
    }
  ]
}
```

- 按 `capturedAt` 升序，只列本机还在的图。`commandId` 就是那次 `read_scene` 的指令 ID，与判分回执一一对应。
- `url` 同源相对路径，直接当 `<img src>` 用，不用网页自己拼。
- 还没有图（没检查过、老扩展、落盘失败）时返回空数组 `{"attemptId": "…", "frames": []}`，不是 404。

### 4.4 取一张画面

```
GET /local-blender/v1/attempts/{attemptId}/frames/{commandId}.png
```

`200 image/png`，带 `Cache-Control: no-store` 与 `X-Content-Type-Options: nosniff`。图已不在本机（轮转删掉、手工清理）时 `404 frame_not_found`：网页保留判分结果，把图位显示成「这张画面已不在本机」，不要因此把整次检查判成失败。

### 4.5 口径

| 项     | 口径                                                                                                          |
| ------ | ------------------------------------------------------------------------------------------------------------- |
| 尺寸   | 宽固定 1200 px，高按练习原画幅比例反算（16:9 练习为 675）                                                     |
| 灰度   | Rec.601 在 sRGB 编码值上加权 `0.299R + 0.587G + 0.114B`，三分量写同值；**不进线性空间**                       |
| 相机   | 练习场景的 `camera-main`（`scene.camera`），与学生按数字键 0 看到的相机视图一致                               |
| 不打扰 | `view_context=False` 从相机出图，不碰 `region_3d`，学生的视角与选择不变；分辨率、格式、输出路径进出各还原一次 |
| 耗时   | 目标 1 秒内；实测 1200 × 675 约 600 ms                                                                        |
| 留存   | 每份练习最近 12 张，超出丢最旧并删文件；只落在本机 `dataDir/frames/<attemptId>/`                              |
| 缺图   | 判分与回执不受影响，`frames` 列表少一条或取图 404                                                             |

12 张只是**检查图**的上限。P0-37 的正式作业图独立留存，不跟这 12 张轮转。

### 4.6 与 v0.1 的兼容

| 组合                 | 结果                                                                                 |
| -------------------- | ------------------------------------------------------------------------------------ |
| v0.1 网页 + 新连接器 | 不调 frames 接口，只读快照，行为不变                                                 |
| 新网页 + 旧连接器    | 指令没有 `framePath`，frames 接口不存在（404）；网页按「这次没有画面」降级，判分照常 |
| 旧扩展 + 新连接器    | 多给的 `framePath` 被忽略，回执没有 `frame`，列表为空                                |

## 5. 按关卡选副本

「走进画室」「构图」「明暗」三个单元的练习副本，`templateId` 都是 `light`（扩展只认这一个身份），光看模板 ID 分不出打开的是哪个单元。`POST /attempts` 加一个可选 `lessonId`，值是关卡 ID：

| `lessonId`                                        | 副本文件                     | `unit`        |
| ------------------------------------------------- | ---------------------------- | ------------- |
| `light-01-shadow-tile` / `-02-` / `-03-`          | `light-01-shadow-tile.blend` | `light`       |
| `studio-01-walk-around`                           | `unit-studio.blend`          | `studio`      |
| `composition-01-how-big` / `composition-02-where` | `unit-composition.blend`     | `composition` |

- **省略 `lessonId`**：走连接器启动时选定的默认模板，行为与 v0.1 一字不差。明暗三关的老流程不受影响。
- **给了但不认识**：`404 template_not_found`。不拿别的单元的副本顶替——学生会看到不相干的静物。
- 每个副本占一个**模板槽**：三个单元各自的当前练习互不顶掉。同一关卡再要一次，拿回同一份。
- 回执里的 `attempt` 多两个可选字段：`lessonId`（请求里给的值）与 `unit`（哪个单元）。网页按 `unit` 选判分口径，不用猜。
- `GET /status?lessonId=…` 按关卡取当前练习；不带参数仍是默认模板槽。

```json
POST /local-blender/v1/attempts
{ "requestId": "…", "templateId": "light", "lessonId": "studio-01-walk-around" }
→ 200 { "attemptId": "…", "templateId": "light", "templateVersion": 1,
        "lessonId": "studio-01-walk-around", "unit": "studio", "state": "created", … }
```

## 6. 「拍一张」：读回一次观察

「走进画室」要学生绕静物走三个位置、各拍一张。这一节定义那条**只读**指令：它不改场景、不改学生视角，只把这一眼的视口状态与同一次的画面交回来。构图两关的判分也在这条链路上：快照带相机内参，网页把这些数与 `views` 一起交给判分参考实现。

### 6.1 新指令 `capture_view`

```
POST /local-blender/v1/attempts/{attemptId}/commands
{ "commandId": "<uuid>", "type": "capture_view" }
```

- 白名单指令，与 `read_scene` 同级；不带任何参数。
- 练习必须已连接（`open_exercise` 成功过），否则 `409 attempt_not_connected`。
- 连接器派发时同样多给一个 `framePath`，扩展只许往那一个路径写这次画面。
- 一个成功的回执只对应**一个**观察位置；去重键就是回执 ID（`commandId`）。

### 6.2 扩展回执

```json
"result": {
  "view": {
    "viewRotation": [0.80229, 0.59693, 0, 0],
    "viewLocation": [-0.725, 0.425, 0.9],
    "viewDistance": 7.3082,
    "viewPerspective": "PERSP"
  },
  "frame": { "path": "…\\frames\\<attemptId>\\<commandId>.png", "width": 1200, "height": 680, "bytes": 1182792, "captureMs": 438.0 }
}
```

| 字段              | 口径                                                                                   |
| ----------------- | -------------------------------------------------------------------------------------- |
| `viewRotation`    | 视口朝向，`[w, x, y, z]`；与 `region_3d.view_rotation` 逐位一致                        |
| `viewLocation`    | 视口旋转中心，`[x, y, z]`                                                              |
| `viewDistance`    | 眼睛到旋转中心的距离；**眼睛 = viewLocation + R(viewRotation) · (0, 0, viewDistance)** |
| `viewPerspective` | `PERSP`／`ORTHO`／`CAMERA`，只作来历说明，判分不用                                     |
| `frame`           | 可选。这一眼的灰度画面，字段同 4.2；出不了图就不带，回执照常成功                       |

- 视角、选择、场景相机一概不动：读 `region_3d` 是只读操作；出图时临时把场景相机摆到这一眼的位置，出完立刻还原机位、焦距与传感器。
- 画幅取**这块 3D 视口**的高宽比（不是练习的渲染尺寸）：学生看到什么比例，图就是什么比例。宽固定 1200 px，高 = 1200 × 高宽比。
- 找不到 3D 视口（学生把窗口切到别的编辑器）时回执 `failed`，`error.code = "viewport_missing"`，`message` 提示把 3D 视图切到前面。网页显示这句提示即可，不要让整节课失败。

### 6.3 连接器留档与回读

```json
GET /local-blender/v1/attempts/{attemptId}
{
  "…": "同 v0.1 的练习视图",
  "views": [
    {
      "commandId": "…",
      "capturedAt": "2026-11-19T02:10:37.097Z",
      "viewRotation": [0.80229, 0.59693, 0, 0],
      "viewLocation": [-0.725, 0.425, 0.9],
      "viewDistance": 7.3082,
      "viewPerspective": "PERSP"
    }
  ]
}
```

- `GET /status?lessonId=…` 的 `attempt` 同样带 `views`，网页刷新后不用重拍就能恢复「已拍 n/3」。
- 顺序按回执先后；同一 `commandId` 只留一条（重发回执不会多算一个位置）。
- 每份练习最多留 24 条，超出丢最旧的。三个位置是课程要求，不是上限。
- 指令视图（`GET …/commands/{commandId}`）的 `result` 是 `{ "view": …, "frame": { commandId, url, width, height, bytes, captureMs, capturedAt } }`：`url` 就是 4.4 的取图地址，网页拿它直接 `<img src>`，不用在列表里猜哪张是这一次的。
- 画面与观察同属一个回执：`frame.commandId === view.commandId`。

### 6.4 快照带相机内参

`read_scene` 的快照在 v0.2 里多一段（v0.1 没有这段，判分遇到老快照按默认 36 mm／画幅 4:3 处理）：

```json
"cameras": {
  "camera-main": { "lens": 42.0, "sensorWidth": 36.0, "aspect": 1.333333 }
}
```

- 键是相机角色（`camera-main`），值是这一关副本的实际内参。
- `aspect` 是**宽／高**（判分里 `y` 方向要乘它），与 6.2 画幅高宽比不是同一个数，别混。
- 判分时组一份快照：`{ ...initialSnapshot, views: attempt.views }`，`objects` 与 `cameras` 用快照的。

### 6.5 判分口径（参考实现 `docs/design/levels/tools/score-frame.mjs`）

| 可判分量               | 用途                       | 算法                                                  |
| ---------------------- | -------------------------- | ----------------------------------------------------- |
| `views.minSeparation`  | 三个位置是否真的换了方位   | 三个眼睛绕静物重心的水平方位角，两两最小差（度）      |
| `views.framed`         | 每次是否把静物放在视线中央 | 视线与「眼睛→静物重心」夹角 ≤ `maxOffAxis` 的视图占比 |
| `frame.fill`           | 主体占比                   | 静物包围盒投影到画框的面积比                          |
| `frame.balanceX`       | 左右重心                   | 投影框横向中心 − 0.5                                  |
| `frame.marginMin`      | 四边留白                   | `min(上, 下, 左, 右)` 留白                            |
| `frame.bottomMinusTop` | 上紧下松                   | 下留白 − 上留白                                       |

判分只用数值，不渲染比对；投影按 Blender 默认 AUTO 传感器适配（横幅取传感器宽度定水平视角）。

### 6.6 与 v0.1 的兼容

| v0.1 客户端            | 结果                                                                                      |
| ---------------------- | ----------------------------------------------------------------------------------------- |
| 不排 `capture_view`    | 完全不受影响：不产生 `views`，`attempts` 的 `attempt` 里没有这一段                        |
| 快照不带 `cameras`     | 允许；判分按默认内参，或由网页用关卡配置兜底                                              |
| 老扩展（0.2.0／0.2.1） | 不认识 `capture_view`，会回 `unsupported_command`；网页把「拍一张」判为失败并提示升级插件 |

## 7. 作业归档（P0-37）

「评分即存档」：学生主动「检查」并拿到分数后，网页把这一次存成一条作业，附同一次检查的画面。**图片不上传**：网页只报「哪条检查、多少分、归到哪一关」，连接器自己把那张 PNG 另存一份。

统一工作区用 `stepId` 标识单步画面。普通步骤的「重新读取画面」发 `capture_view`，只回原图，不写成绩或观察次数。标注步骤首次取图发 `read_scene`，连接器以同一回执的场景读数和原图为证据；插件同时提供视口内目标区域。网页在图片加载成功后收点，归档请求附 `annotation: { frameId, marks }`，点位以图片左上为原点，按图宽高归一化至 0–1。连接器核对选定窗口、尝试、关卡、步骤及最近一次有效截图，验证点位后复制原图和对应的标记。标记需调整时回 `annotation_adjustment`，已换图、换窗口或原图丢失时回 `annotation_frame_expired`，学生可从当前步骤继续。

裁决口径（Leader 2026-11-19）：

- 旧 `submissions` 继续走原接口（v0.1 第 6 节），**不并入「我的作业」、不迁移**；作业是另一条线，只有 `POST …/homework` 写进来的才算。
- P0-37 **不另存一份课程统计**：进度证据由 P0-25 复用这里已有的 `homeworkId`、`lessonId`、`savedAt`、`score`、`stars`、`passed`，知识点映射沿用课程知识树。平台统计接口发布前不另立账本。
- 「我的作业」按**关卡**看：同一关卡的作业跨 `attemptId` 汇总（学生重开过副本也还是同一关），按时间倒序。按练习查的旧路径保留。
- **先认回执、后找图**：先确认这条回执是同一练习、同一关卡的成功检查，再去找它关联的那张图。回执合法但没有图时照常建档、标 `missing`，成绩不丢；来自其他练习或关卡的回执拒绝。

### 7.1 归档一条作业

```
POST /local-blender/v1/attempts/{attemptId}/homework
{
  "homeworkId": "<uuid>",
  "commandId": "<本次检查的指令 ID>",
  "lessonId": "light-01-shadow-tile",
  "score": 0.87,
  "stars": 2,
  "passed": true,
  "terms": [
    { "id": "cover", "hit": 1, "weight": 0.6 },
    { "id": "tip-band", "hit": 0.675, "weight": 0.4 }
  ]
}
```

| 字段         | 必填 | 口径                                                                       |
| ------------ | ---- | -------------------------------------------------------------------------- |
| `homeworkId` | 是   | 网页生成的去重键。同一 ID 重试返回同一条（幂等），不会再复制一张图         |
| `commandId`  | 是   | 本次「检查」的指令 ID，也就是 `read_scene`／`capture_view` 的回执 ID       |
| `lessonId`   | 否   | 这条作业归到哪一关。给了就必须与这份练习的关卡一致；省略时用练习自己的关卡 |
| `score`      | 是   | 0–1 的比例，与网页进度条同源                                               |
| `stars`      | 否   | 0–5 的整数；网页没算星就不传                                               |
| `passed`     | 是   | 这次检查是否通过                                                           |
| `terms`      | 否   | 判分项明细（见 7.1.1）；省略或 `null` 即「没有明细的作业」                 |

校验顺序固定为「先回执、后图」，任一步不过都不建档：

| 序号 | 检查                                           | 不过时                                                                        |
| ---- | ---------------------------------------------- | ----------------------------------------------------------------------------- |
| 1    | 请求体形状                                     | `400 invalid_request`                                                         |
| 2    | 同一 `homeworkId` 已归档过                     | 同一练习：`201` 原样返回那条；换了练习：`409 request_conflict`                |
| 3    | `lessonId` 是已知关卡，且与练习关卡一致        | 不认识：`400 invalid_request`；对不上：`409 receipt_conflict`（错关卡的作业） |
| 4    | `commandId` 存在                               | `404 command_not_found`                                                       |
| 5    | 这条指令属于这份练习                           | `409 receipt_conflict`（错练习的回执）                                        |
| 6    | 指令类型是检查（`read_scene`／`capture_view`） | `400 invalid_request`（保存提交之类的回执不能当作业）                         |
| 7    | 指令已经有成功回执                             | `409 receipt_conflict`（还在排队或失败了，等结果出来再存）                    |
| 8    | 这次检查还没归档过                             | `409 request_conflict`（换个 `homeworkId` 再存同一次检查就是重复归档）        |

过了 8 条再去找图：本次检查确实有图就把 PNG **复制**到 `dataDir/homework/<attemptId>/<homeworkId>.png`，`imageState` 为 `ready`；没有图就是 `missing`。第一次归档与幂等重试都回 `201`，响应体是 7.2 的作业详情。

#### 7.1.1 判分项明细 `terms`（P0-25）

网页算完这一关的判分项后，把「哪一项、得几分」随作业一起报上来，连接器**原样落库**。这样刷网页、换浏览器、清缓存之后，知识证据仍能从本机连接器读回。

| 字段     | 必填 | 口径                                                                         |
| -------- | ---- | ---------------------------------------------------------------------------- |
| `id`     | 是   | 与关卡配置 `scoring.terms[].id` 同名（如 `cover`、`tip-band`），小写字母开头 |
| `hit`    | 是   | 0–1 的有限数；这一项的命中度                                                 |
| `weight` | 否   | 非负；只是可选展示信息，连接器不做加权计算                                   |

口径（Leader 2026-11-20 批准）：

- **不做知识点映射**。连接器只管存与读；哪一项对应哪个知识点，由网页按课程知识树决定。
- **同一条作业内 `id` 唯一**。重复报同一项会让证据算重，直接 `400 invalid_request`，不悄悄合并。
- **`hit` 必须是 0–1 的有限数**，`weight` 若给必须非负。越界说明网页算错了，宁可拒收。
- **给了就不能是空数组**。没有明细就整个省略，语义是「这条作业没有明细」。
- **旧作业读回 `terms: null`**：不补写、不推测。网页看到 `null` 就不生成知识证据。
- 幂等重试以第一次落库的明细为准：重试请求即使不带 `terms`，也原样返回第一次那条。

```json
{
  "homeworkId": "…",
  "attemptId": "…",
  "lessonId": "light-01-shadow-tile",
  "commandId": "…",
  "score": 0.87,
  "stars": 2,
  "passed": true,
  "savedAt": "2026-11-19T02:10:37.101Z",
  "terms": [
    { "id": "cover", "hit": 1, "weight": 0.6 },
    { "id": "tip-band", "hit": 0.675, "weight": 0.4 }
  ],
  "imageState": "ready",
  "image": {
    "url": "/local-blender/v1/homework/…/image.png",
    "width": 1200,
    "height": 900,
    "bytes": 386920
  }
}
```

### 7.2 读列表与详情

```
GET /local-blender/v1/attempts/{attemptId}/homework   → { attemptId, homework: [ … ] }
GET /local-blender/v1/homework?lessonId=…             → { lessonId, homework: [ … ] }
GET /local-blender/v1/homework/{homeworkId}           → 单条详情
GET /local-blender/v1/homework/{homeworkId}/image.png → 200 image/png ／ 404 homework_image_not_found
```

- 两份列表元素同形（7.1 的详情），按 `savedAt` 倒序；同一毫秒归档的两条，后存的排前面。
- `GET …/homework?lessonId=…` 是「我的作业」用的那条：**跨同一关卡的 `attemptId`** 汇总，学生重开练习后旧的仍在列表里。`lessonId` 必填且必须是已知关卡，否则 `400 invalid_request`；这一关还没作业就回空列表。
- `GET /attempts/{id}/homework` 仍按单份练习列（兼容与排查用），不带别的练习的作业。
- `imageState`：`ready`／`missing`（建档时没图，或文件被手工清掉）。每次读都看盘，不缓存成 `ready`；缺图时分数照留，`image` 为 `null`。
- 作业图独立留在 `dataDir/homework/<attemptId>/<homeworkId>.png`，**不参与检查图那 12 张的轮转**：学生重开练习、检查图被挤掉之后，正式作业图仍能打开。
- 作业未配对扩展也能读：归档与取图都走浏览器同源会话，不需要 Blender 在跑。
- `terms`：每次读都照库里那份原样返回；没有明细的旧作业固定 `null`，**不按分数推测**（0.87 不等于「cover 拿满」）。
- 同一检查归档后刷新页面、换浏览器或清网页缓存，知识证据仍从连接器读回；同一次检查重试不增加记录，另一次评分可累计（P0-25 通过闸门）。

### 7.3 边界

- 只在学生**主动**检查并拿到分数后归档；只读状态、翻历史、刷新页面都不触发。
- 沿用本机访问边界：同源会话 + 白名单，图片不出本机；作业默认只存学生这台机器，断网可用。
- 旧版 `POST /attempts/{id}/submissions`、`GET /submissions/{id}`、`GET /submissions/{id}/file` 原样保留，历史数据不动，也不出现在作业列表里。
- 归档不写课程统计；`outcome`（第 2 节）与能力账本继续各自的用处。

### 7.4 「看」的作答（P0-25 观察题持久化）

作业记的是「某次检查的画面与分数」；观察题的作答是另一条线：学生看课件后选了哪一项。此前只存在网页本机存储，清缓存就丢；这一节把它落到连接器，刷新、换浏览器都能读回。

```
POST /local-blender/v1/answers
{ "questionId": "light:look", "choice": 2, "answer": 2 }
→ 200 { questionId, unitId, choice, answer, passed, answeredAt }

GET /local-blender/v1/answers[?unitId=light]     → { unitId?, answers: [ … ] }（按作答时间倒序）
GET /local-blender/v1/answers/{questionId}       → 单条；没有记录回 404 answer_not_found
```

| 字段         | 必填 | 口径                                                                   |
| ------------ | ---- | ---------------------------------------------------------------------- |
| `questionId` | 是   | 形如 `单元:题目`（`light:look`）。**同一题重答只更新那一条**，不堆历史 |
| `choice`     | 是   | 学生选的那一项，0–63 的整数                                            |
| `answer`     | 是   | 正确项，0–63 的整数；由课程包给出，连接器不猜                          |
| `unitId`     | 否   | 省略时取 `questionId` 冒号前那一段                                     |

口径：

- **不做知识点映射**。哪道题对应哪个知识点由网页按知识树决定，连接器只存与读。
- **`passed` 由连接器按 `choice === answer` 算**，不采信网页报来的对错，避免两边口径不一致。
- 读路径与作业一致：同源会话即可，不需要 Blender 在跑；图片与作答都不出本机。
- 题目 ID 形状不对、选项越界、缺 `answer` 都回 `400 invalid_request`，且不留残档。
- 未作答过的题目回 `404 answer_not_found`；网页据此显示「还没作答」，**不伪造证据**。

## 8. 会话归属与重配（P0-38）

第 7 节之前，连接器只有**一块全局心跳**：任何一扇 Blender 窗口轮询都会把「在线」点亮，`open_exercise` 又是无条件派发，于是指令归了先举手的那扇窗口。两扇窗口共用偏好设置里的 `instanceId` 与配对凭据，光看 bearer 分不出是谁——现场就是这样：11:57 拉起的旧窗口（内存里是 0.2.1）先拿到开练，随后 `capture_view` 全派给它，`unsupported_command`，而网页只能把错归到「插件不支持」。

本节只**加**字段与规则，v0.1 与第 1–7 节一字未改。

### 8.1 扩展身份（三个字段都可省略）

`extension/pair`、`extension/poll`、`extension/receipts`、`extension/capability-events` 的请求体都可以带：

| 字段               | 口径                                                                              |
| ------------------ | --------------------------------------------------------------------------------- |
| `extensionSession` | UUID。每个 Blender 进程启动时随机生成一次，整个运行期不变；「哪扇窗口」的唯一凭据 |
| `addonVersion`     | `x.y.z`。内存里实际加载的插件版本，用来判断这扇窗口会不会做新指令                 |

老插件两个都不发，连接器按**旧单窗口**解析，第 1–7 节的行为完全不变。

### 8.2 目标窗口

- 兑换短码的那扇窗口成为**目标**（`pairing.targetSession`）；回执与能力事件按同一会话核验。
- 只有目标的心跳刷新 `extension.lastSeenAt`。非目标轮询照常 `200`，但回 `superseded: true` 且 `command` 为 `null`——它不刷目标心跳，也领不到指令。
- 指令只派给目标。目标掉线时排队直接拒（`409 target_offline`），**不自动改派**给别的窗口。
- 回执、能力事件必须带目标会话，否则 `409 session_not_target`，不写进当前练习。
- 老配对（没有目标）遇到第一个报会话的窗口时认它为目标：这是「升级插件后不必重配」的路径；连接器自己拉起 Blender 时会把目标让出来，让新窗口第一次报到时接管。
- 两个会话同时在轮询时，`/status` 给出 `conflict`；老插件两扇窗口无法区分，`legacy: true`，连接器**不宣称**已获得明确目标。

### 8.3 `/status` 增量

```json
{
  "protocolVersion": "0.2",
  "commands": ["open_exercise", "select_key_light", "read_scene", "capture_view"],
  "blender": { "state": "running", "version": "4.5.16", "problem": null },
  "extension": {
    "state": "online",
    "lastSeenAt": "2026-11-19T05:10:00.000Z",
    "problem": null,
    "target": {
      "sessionId": "aaaaaaa1-0000-4000-8000-000000000001",
      "addonVersion": "0.2.4",
      "lastSeenAt": "2026-11-19T05:10:00.000Z",
      "online": true,
      "captureView": true
    },
    "legacy": false,
    "conflict": { "activeSessions": 2, "message": "本机有两个 Blender 窗口同时连着课堂…" }
  },
  "attempt": null
}
```

| 字段                 | 用途                                                                     |
| -------------------- | ------------------------------------------------------------------------ |
| `commands`           | 连接器支持的指令，网页据此把「连接器不认识」与「插件不认识」分开         |
| `extension.target`   | 目标是哪扇窗口、装的是哪个版本、在不在线、能不能拍；老配对为 `null` 字段 |
| `extension.legacy`   | 目标是老插件（没报会话），只能按单窗口用                                 |
| `extension.conflict` | 心跳窗口内不止一个会话时给出来源与恢复提示                               |

### 8.4 显式重配

```
POST /local-blender/v1/pairing-codes   → { code, expiresAt, rotated }
```

- **在线也能发**（不再有 `409 extension_busy`）。发码就是一次重配：同一次状态切换里撤销旧凭据、清空旧心跳与在途归属、把排队与运行中的指令一起作废（`409`／`execution_unknown`），然后发新码。
- 旧窗口随后拿旧 bearer 一律 `401`；迟到的回执与能力事件被 `401`／`409 session_not_target` 拒掉。
- 兑换短码的窗口成为新目标；旧排队指令**不会**在新窗口里自动执行。
- 学生自己在 Blender 里打开的工程、未保存改动不受影响——重配只动课堂凭据与归属。

### 8.5 指令门槛

| 情况                     | 结果                                                     |
| ------------------------ | -------------------------------------------------------- |
| 目标是老插件（没报会话） | 旧流程照常，`capture_view` 拒：`409 extension_outdated`  |
| 目标报过版本但低于 0.2.2 | `capture_view` 拒，提示升级到 0.2.4 并重配               |
| 目标掉线                 | 排队指令拒：`409 target_offline`，等人回到那扇窗口或重配 |

### 8.6 新增错误码

| code                 | 状态 | 含义                               |
| -------------------- | ---- | ---------------------------------- |
| `session_not_target` | 409  | 回执／能力事件来自非目标窗口       |
| `target_ambiguous`   | 409  | 有多扇窗口但分不清目标，暂停派发   |
| `target_offline`     | 409  | 目标窗口不在线                     |
| `extension_outdated` | 409  | 目标版本未知或太旧，做不了这条指令 |

### 8.7 兼容

| 组合                             | 结果                                                                |
| -------------------------------- | ------------------------------------------------------------------- |
| 老插件（0.2.1／0.2.3）+ 新连接器 | 按老单窗口上课；`/status` 给出 `legacy: true`，画室新指令走升级提示 |
| 新插件 + 老连接器                | 多发的 `extensionSession`／`addonVersion` 被忽略，行为与旧版一致    |
| v0.1 客户端                      | 协议版本校验不变；v0.1 schema 冻结，不改                            |

## 9. 选定窗口与本机登记（P0-38 · 学生动作决定课堂身份）

第 8 节让连接器知道「哪个会话在轮询」，但**谁在被使用**仍由报到顺序决定：先轮询的窗口拿到目标，QA 的自动化窗口抢先报到，学生的桌面窗口就显得没反应。本节把两件事分开：

- **心跳**只说明「这扇窗口还活着」；
- **选定（selection）**只由学生的动作产生：要么在网页点「启动并连接 Blender」（显式启动），要么在桌面上已开的窗口里点「课堂 → 接入此窗口」。

没有选定就没有目标。别人的心跳、旧插件、命令行与 MCP 都不会替学生选。

### 9.1 本机登记（local registry）

连接器启动时写一份登记文件，让 Blender 插件不必知道地址、也不必输入配对码就能找到课堂：

```json
{
  "profile": "student",
  "baseUrl": "http://127.0.0.1:47821",
  "dataDir": "C:\\Users\\s\\AppData\\Local\\Sketch\\课堂数据",
  "pid": 1932,
  "startedAt": "2026-11-19T08:20:00.000Z",
  "protocolVersion": "0.2"
}
```

| 项             | 口径                                                                                                            |
| -------------- | --------------------------------------------------------------------------------------------------------------- |
| 位置           | `%LOCALAPPDATA%\Sketch\classroom.json`（学生）；开发与 QA 用 `classroom-dev.json` 等独立文件                    |
| 写入           | 每次启动覆盖；退出时删除本进程写的那份（只删自己写的，不误删别的 profile）                                      |
| `profile`      | `student` 默认；连接器用 `--profile`／`SKETCH_PROFILE` 指定，开发与 QA 必须用非 `student`                       |
| 发现顺序       | 插件只读**自己 profile 对应**的登记；读不到再回退到偏好设置里手填的地址                                         |
| 插件侧 profile | 默认 `student` 读 `classroom.json`；`SKETCH_CLASSROOM_PROFILE` 换文件名，`SKETCH_CLASSROOM_REGISTRY_DIR` 换目录 |

**隔离要求**：自动测试与命令行试产使用独立端口、独立状态目录、独立 Blender 扩展目录与独立 profile，**不得**在学生的登记文件里留下自己的地址，也不得在学生入口上预配对。

### 9.2 显式启动：一次启动一份短时授权

```
POST /local-blender/v1/setup/blender-launch
→ 200 { "blender": {…同 /status}, "pairingCode": "395130", "pairingCodeExpiresAt": "…" }
```

- 连接器启动 Blender 时通过环境变量把三件事交给子进程：`SKETCH_CLASSROOM_CONNECTOR`（地址）、`SKETCH_CLASSROOM_STARTUP_CODE`（本次一次性配对码）、`SKETCH_CLASSROOM_UPDATE_DIR`（随包更新目录，见第 10 节）。
- 子进程里的插件启动后自己兑换这个码（`extension/pair`，`120` 秒内有效、只能兑一次）；兑换成功的会话就是本次**选定**的窗口。学生不用手抄短码。
- 已有选定窗口时再次显式启动：旧选定掉线但不关闭旧窗口、不动它的未保存内容；新窗口凭本次授权接管。
- 启动本身**不**创建练习、不评分、不写作业：只把 Blender 打开并接上课堂。
- 不通过显式启动打开的窗口拿不到这个码，只能走 9.3。
- 启动失败（路径不可用、进程起不来）：不发授权、不改选定；原来那扇窗口与它的练习照旧可用，可就地重试。
- 启动进行中再次请求：`409 extension_busy`，不拉第二扇、不覆盖上一次的一次性码。
- 新窗口迟迟没兑换（学生关了它、或 120 秒过期）：选定为空（`waiting`）；原来那扇窗口仍在 `candidates` 里，学生点「接入此窗口」即可回到上课状态，练习与成绩不受影响。
- **只有这一条是显式启动。** `open_exercise` 不拉起进程、不发一次性码。没有选定回 `selection_required`，选定掉线回 `target_offline`，两条都不把开练排进队列。

### 9.3 桌面已开：接入此窗口

```
POST /local-blender/v1/extension/attach
{ "protocolVersion": "0.2", "instanceId": "…", "extensionSession": "…",
  "addonVersion": "0.2.6", "blenderVersion": "4.5.16",
  "document": { "path": "…\\未命名.blend", "template": null },
  "confirm": false }
→ 200 { "protocolVersion": "0.2", "accessToken": "…", "selected": { …同 /status 的 selection… } }
→ 409 { "error": { "code": "selection_in_use", "message": "…" }, "selection": { … } }
```

- 学生在插件面板点「接入此窗口」时发出。地址来自 9.1 的登记文件，不输入配对码；成功后连接器签发一个 bearer，后续心跳、回执、能力事件都用它。
- **只有一份有效选定**。已有选定且在线、且不是这个会话时，回 `409 selection_in_use` 并附当前选定摘要；插件面板显示「另一扇窗口正在使用课堂，确认换到本窗口？」，学生确认后带 `confirm: true` 重发，连接器把选定切到这个会话。
- 换窗**不关闭**原窗口，也不覆盖它的未保存内容：只换归属。
- 接入成功后，选定的会话就是唯一目标；其余会话照常轮询，但只作为 `candidates` 出现在状态里，永远不接管。

### 9.4 心跳与选定分离

| 事件                          | 会不会改变选定                                    |
| ----------------------------- | ------------------------------------------------- |
| 某会话轮询（心跳）            | 不会。只刷新该会话的心跳                          |
| 显式启动 + 子进程兑换一次性码 | 会（9.2）                                         |
| 面板「接入此窗口」            | 会（9.3，换窗需 `confirm`）                       |
| 旧版插件（无会话字段）轮询    | 不会                                              |
| 命令行／MCP 读取或执行指令    | 不会                                              |
| 选定窗口掉线                  | 不会把选定让给别的窗口；状态转 `selected_offline` |

### 9.5 `/status` 增量

```json
{
  "extension": {
    "selection": {
      "state": "selected_online",
      "sessionId": "aaaaaaa1-0000-4000-8000-000000000001",
      "addonVersion": "0.2.6",
      "lastSeenAt": "2026-11-19T08:25:00.000Z",
      "document": { "name": "unit-studio.blend", "exerciseOpen": true },
      "captureView": true
    },
    "candidates": [
      {
        "sessionId": "bbbbbbb2-0000-4000-8000-000000000002",
        "addonVersion": "0.2.6",
        "lastSeenAt": "…",
        "documentName": "未命名.blend"
      }
    ]
  }
}
```

| `selection.state`  | 含义                           | 网页下一步                                           |
| ------------------ | ------------------------------ | ---------------------------------------------------- |
| `waiting`          | 还没有选定窗口（或选定被清掉） | 显示两个入口：启动并连接 / 使用已打开的 Blender      |
| `selected_online`  | 选定窗口在线                   | 显示短号、当前文件名、练习是否已打开；允许拍摄与检查 |
| `selected_offline` | 选定窗口掉线                   | 提示回那扇窗口，或重新选定；**不自动改派**           |

- `document.name` 是当前文件名；`exerciseOpen` 表示这扇窗口开的是不是当前练习的副本。
- `captureView` 同第 8 节：选定会话上报过 ≥ `0.2.2` 才为 `true`。
- 刷新页面保留选定（选定存在状态文件里，不随浏览器会话消失）。

### 9.6 指令门槛

| 情况                           | 结果                                                                                       |
| ------------------------------ | ------------------------------------------------------------------------------------------ |
| 没有选定窗口                   | 拍摄、检查、能力事件和 `open_exercise` 回 `409 selection_required`。不拉起进程，不排队开练 |
| 选定窗口离线                   | `409 target_offline`（不自动改派、不拉起进程）。`open_exercise` 同样拒绝，不排队           |
| 选定窗口在线                   | `open_exercise` 只发给这扇窗口                                                             |
| 选定窗口开着别的文件           | 网页提示「先在 Blender 里打开这份练习」；窗口在线时 `open_exercise` 仍只排给这扇窗口       |
| 选定会话未上报可用版本         | `capture_view` 回 `409 extension_outdated`                                                 |
| 旧插件单窗口（无会话、无选定） | 按第 1–8 节旧流程继续，离线开练仍可拉起 Blender；`selection` 为 `null`、`legacy: true`     |

### 9.7 新增错误码

| code                 | 状态 | 含义                               |
| -------------------- | ---- | ---------------------------------- |
| `selection_required` | 409  | 还没选定窗口                       |
| `selection_in_use`   | 409  | 已有别的选定窗口，换窗需 `confirm` |

### 9.8 与 MCP（P0-29）的关系

MCP 不自己配对、不自己选窗口：它读同一份 `/status` 与同一练习归属，只能对选定的窗口下发课内指令。桌面手动继续编排不受影响。

### 9.9 兼容

| 组合              | 结果                                                                                                                                               |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| 老插件（≤0.2.4）  | 不发会话、不发一次性码，按旧单窗口流程；`selection` 为 `null`，网页显示「插件版本未知」                                                            |
| 老配对 + 新窗口   | 旧凭据被升级后的窗口沿用、但学生没点接入：`poll` 回 `command: null`，指令与开练都回 `409 selection_required`——不许凭报到顺序当上目标，接入后才恢复 |
| 新插件 + 老连接器 | 多发字段被忽略；「接入此窗口」按钮报「请更新本机课堂」                                                                                             |
| 旧版 v0.1         | 协议版本校验不变，schema 冻结                                                                                                                      |

## 10. 随包更新清单

课堂包在 `downloads/` 下放两件东西，插件据此在面板里「检查更新」「安装更新」：

```
downloads/sketch_classroom-update.json   { "version": "0.2.6", "sha256": "<zip 的 sha256>" }
downloads/sketch_classroom.zip           与清单同版本的插件包
```

- 插件通过环境变量 `SKETCH_CLASSROOM_UPDATE_DIR` 找到这个目录（由课堂启动 Blender 时注入）；没有这个变量就不提供更新，提示「请从课堂准备工具启动 Blender」。
- 校验顺序：读清单 → 版本必须**大于**当前 → ZIP 的 sha256 必须与清单一致（不一致直接拒绝，不装）→ ZIP 里的 `blender_manifest.toml` 必须是 `id=sketch_classroom`、`version` 与清单相同、`type=add-on`。
- 安装走 Blender 自己的扩展安装器；装完提示「保存工程后，从课堂重新启动 Blender」。清单与 ZIP 只认课堂包提供的这一份，不联网。

## 判定口径

| 状态         | 条件                                 |
| ------------ | ------------------------------------ |
| `seen`       | 用过，但没有一份达成画面目标的实练   |
| `mastered`   | 至少一份**达成画面目标**的实练里用过 |
| `proficient` | 三个不同实练里都达成过               |

只看工具卡、点了按钮但没动手 → 状态差分无变化，不会产生事件。

## 计步：按「操作段」而不是按键次数

4Hz 轮询看不出按了几次键：一次 3 秒拖动横跨十几个采样点。所以：

| 情况                                            | 计步                     |
| ----------------------------------------------- | ------------------------ |
| 连续变化（拖动、缩放、改数值）                  | 间隔 ≤ 0.5 秒合并为一段  |
| 离散切换（前/侧/顶视图、着色模式）              | 取值变了就算新一步       |
| 限定词（`transform.axisY`、`shading.material`） | 记进「用过」，不单独计步 |

一次「移动 + Y 轴约束」是 1 步，不是 2 步。P0-30 的「120 秒／12 次操作」按这个口径对齐。

## 能力 ID

点分小写开头，段内允许驼峰：`view.orbit`、`camera.align`、`transform.axisY`。首批 17 项见 P0-34 的检测方案；P0-31 的 `skills.json` 交付后按其中命名对齐，连接器只校验形状不写死清单。

## 隐私边界

账本只回答「用过没有」，不回答「做成什么样」。任何场景内容仍走 v0.1 的快照与提交路径，由既有白名单约束。

## 结业创作与终稿下载

插件 0.2.37 开放 `creation-01`。创建、打开、检查、归档与读取作业均沿用本版路由，终稿随同一次检查单独保存。扩展通过 `commandId` 和 `leaseId` 关联连接器已记录的命令，回执可省略 `type` 和 `sessionId`。传输握手版本仍为 `0.2`，扩展回传的创作场景采用 v0.3 快照。运行机读校验时同时注册两版 schema。[完整字段与失败恢复](protocol-v0.3.md#结业创作)
