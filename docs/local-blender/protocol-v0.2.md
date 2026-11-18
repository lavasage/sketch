# 协议 v0.2 · 能力账本与检查画面

v0.2 只**加**，不改：v0.1 的配对、指令、回执、快照与错误码一字未动。连接器同时接受 `protocolVersion` 为 `0.1` 与 `0.2` 的扩展，装着旧插件的机器照常上课；`9.9` 这类未知版本仍按 `version_mismatch`（426）拒绝。

新增五件事：扩展上报能力事件、网页回填判分结果、两个账本读取接口，以及「检查」顺带回传一张画面（第 4 节）。另加一个可选的 `lessonId`（第 5 节），让同一个连接器按关卡打开不同单元的副本。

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

「检查」除了回快照，还顺手从练习相机出一张灰度图，供单元「比」这一步与名作、示范并排。图只存本机、不上传；v0.1 客户端不传 `framePath`，行为与原来一字不差。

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
