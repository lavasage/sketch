# 协议 v0.2 · 能力账本增量

v0.2 只**加**，不改：v0.1 的配对、指令、回执、快照与错误码一字未动。连接器同时接受 `protocolVersion` 为 `0.1` 与 `0.2` 的扩展，装着旧插件的机器照常上课；`9.9` 这类未知版本仍按 `version_mismatch`（426）拒绝。

新增四件事：扩展上报能力事件、网页回填判分结果、两个读取接口。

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

## 判定口径

| 状态 | 条件 |
| --- | --- |
| `seen` | 用过，但没有一份达成画面目标的实练 |
| `mastered` | 至少一份**达成画面目标**的实练里用过 |
| `proficient` | 三个不同实练里都达成过 |

只看工具卡、点了按钮但没动手 → 状态差分无变化，不会产生事件。

## 计步：按「操作段」而不是按键次数

4Hz 轮询看不出按了几次键：一次 3 秒拖动横跨十几个采样点。所以：

| 情况 | 计步 |
| --- | --- |
| 连续变化（拖动、缩放、改数值） | 间隔 ≤ 0.5 秒合并为一段 |
| 离散切换（前/侧/顶视图、着色模式） | 取值变了就算新一步 |
| 限定词（`transform.axisY`、`shading.material`） | 记进「用过」，不单独计步 |

一次「移动 + Y 轴约束」是 1 步，不是 2 步。P0-30 的「120 秒／12 次操作」按这个口径对齐。

## 能力 ID

点分小写开头，段内允许驼峰：`view.orbit`、`camera.align`、`transform.axisY`。首批 17 项见 P0-34 的检测方案；P0-31 的 `skills.json` 交付后按其中命名对齐，连接器只校验形状不写死清单。

## 隐私边界

账本只回答「用过没有」，不回答「做成什么样」。任何场景内容仍走 v0.1 的快照与提交路径，由既有白名单约束。
