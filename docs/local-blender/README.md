# Sketch 本机课堂（协议 v0.1／v0.2）

学生在本机真实 Blender 里操作，Sketch 网页只派发任务、回读结果。这个目录放四样东西：

| 文件                                     | 用途                                                                            |
| ---------------------------------------- | ------------------------------------------------------------------------------- |
| [protocol-v0.1.md](protocol-v0.1.md)     | 协议正文：调用方、状态机、错误与恢复口径                                        |
| [schema-v0.1.json](schema-v0.1.json)     | v0.1 冻结件，Draft-07 机读定义；不再改动                                        |
| [examples-v0.1.json](examples-v0.1.json) | 33 组 HTTP 交换样例，可直接当 mock 数据                                         |
| [protocol-v0.2.md](protocol-v0.2.md)     | v0.2 增量：能力账本、检查画面回传、按关卡选副本、「拍一张」、会话归属、选定窗口 |
| [schema-v0.2.json](schema-v0.2.json)     | v0.2 的独立机读定义（v0.1 加增量），两份样例分别对表                            |
| [examples-v0.2.json](examples-v0.2.json) | 44 组 v0.2 样例：画面回传、「拍一张」、作业归档、会话归属、选定窗口与本机登记   |

实现见 [`services/local-connector`](../../services/local-connector)。

P0-48 新增 [v0.3 协议](protocol-v0.3.md)、[机读定义](schema-v0.3.json)和[样例](examples-v0.3.json)，涵盖画室练习快照的 `added` 和四类作答。

插件 0.2.28 新增 [独立窗口唤起与实机回图](viewport-reveal.md)：窗口唤起改在插件进程内完成，检查回图改为「按下检查那一刻的三维视窗原图」（不再走场景相机渲染与灰度）。

## v0.2 只加不改

v0.2 给课程「用一次记一次」的能力账本加了三条接口，让「检查」顺带回传一张画面，并给「走进画室」加了只读的「拍一张」；v0.1 的指令、回执与快照一字未动，连接器仍接受 `0.1` 客户端。要点：只传能力 ID 与时间、不传场景内容；计步按「操作段」而不是按键次数；掌握判定只认网页回填的「达成画面目标」；检查图是按下检查那一刻的**三维视窗原图**（0.2.28 起，此前是 1200 px 灰度渲染图，见 [viewport-reveal.md](viewport-reveal.md)）、每份练习留最近 12 张；「拍一张」一次一个观察位置，按回执 ID 去重，最多留 24 条。详见 [protocol-v0.2.md](protocol-v0.2.md)。

机读定义分为两份：`schema-v0.1.json` 是冻结件，恢复原定义、不再改动；v0.2 的增量（`protocolVersion` 接受 `0.1`／`0.2`、`framePath`／`result.frame`、`lessonId`／`unit`、快照 `cameras`、`capture_view` 与 `views`、`viewport_missing`）都写在独立的 `schema-v0.2.json` 里。`validate-protocol.ts` 让两份样例各对各自那一版，避免"顺手放宽冻结件"。

## 跑起来

```sh
# 课程页 + 本机接口，一个端口，断网可用
node services/local-connector/src/main.ts

# 打印：Sketch 本机课堂已启动：http://127.0.0.1:47821/blender
```

参数与环境变量：

| 项           | 参数                      | 环境变量                                | 默认                                           |
| ------------ | ------------------------- | --------------------------------------- | ---------------------------------------------- |
| 端口         | `--port`                  | `SKETCH_LOCAL_PORT`                     | `47821`                                        |
| 状态目录     | `--data-dir`              | `SKETCH_LOCAL_DATA_DIR`                 | `%LOCALAPPDATA%\Sketch\BlenderClassroom`       |
| 课程构建产物 | `--web`                   | `SKETCH_WEB_DIST`                       | `apps/web/dist`                                |
| 练习模板     | `--templates`             | `SKETCH_TEMPLATES_DIR`                  | `apps/web/public/blender-lessons`              |
| Blender 路径 | `--blender`               | `BLENDER_EXE`                           | 未设置时走文件选择器                           |
| 本机登记     | `--profile`／`--registry` | `SKETCH_PROFILE`／`SKETCH_REGISTRY_DIR` | `student`，`%LOCALAPPDATA%\Sketch`             |
| 随包更新目录 | `--updates`               | `SKETCH_UPDATES_DIR`                    | 先找 `web/downloads`，再找它的同级 `downloads` |

Node 24 直接跑 TypeScript（类型剥离），不需要构建；连接器不使用任何第三方运行时依赖。

「影子进格」从 `light-01-shadow-tile.blend` 创建个人练习，沿用协议模板身份 `light`／`1`。连接器启动时识别专用模板并恢复对应练习。旧资料库的 `light.blend` 以及此前的练习和提交继续保留。只提供旧模板的测试目录仍可按旧流程运行。

## 选定窗口与一键启动（v0.2 第 9 节）

连接器启动时写 `<registry>\classroom.json`（学生；开发与 QA 用 `classroom-<profile>.json`），插件只读自己 profile 那一份，学生不输入地址。

| 学生动作                          | 接口                         | 结果                                                                                                                                                                                             |
| --------------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 网页「启动并连接 Blender」        | `POST /setup/blender-launch` | 连接器拉起 Blender，把 `SKETCH_CLASSROOM_CONNECTOR`／`SKETCH_CLASSROOM_STARTUP_CODE`／`SKETCH_CLASSROOM_UPDATE_DIR` 交给子进程；子进程自己兑一次性码（120 秒），兑成功的窗口即选定。**不建练习** |
| 桌面已开窗口「课堂 → 接入此窗口」 | `POST /extension/attach`     | 不带短码，接入即选定；已有别的在线选定窗口时回 `409 selection_in_use`，学生确认后带 `confirm: true` 重发换窗——原窗口不关闭、未保存内容不动                                                       |

心跳永远不改选定：别的窗口轮询只出现在 `extension.candidates` 里。`extension.selection` 三态 `waiting`／`selected_online`／`selected_offline`。没选定就拍摄、检查和开练回 `409 selection_required`，选定掉线回 `409 target_offline`。开练不拉起新进程、不自动改派；只有准备页「启动并连接」会拉起 Blender。旧插件单窗口仍按第 1–8 节。

## 状态口径（三条最容易做错的）

1. **进程启动 ≠ 练习已打开。** `blender.state=running` 只说明操作系统接受了进程；练习要等扩展回执里带同一托管路径，才从 `opening` 变 `connected`。
2. **连接与否不单独持久化。** 每次读取 `/status` 用「扩展最后一次心跳 + 当前文档路径」现算，所以关掉 Blender、切到别的工程都会立刻体现为 `disconnected` / `different_project`。
3. **保存提交以文件落盘为准。** 回执成功但制品文件不存在或为空，这次提交记为 `save_failed` 并进 `quarantined`，不会出现在提交列表里。

## 与旧 Vite 原型的差别

`apps/web/vite-local-blender.ts` 是 P0-20 阶段的临时代理，本轮没有改它。连接器有两处刻意不同：

- **不再加 `--factory-startup`。** 原来的启动参数会让 Blender 跳过用户配置，P0-24 的课堂扩展就加载不了。现在只带 `--offline-mode --disable-autoexec`，断网可用、不执行场景内嵌脚本。
- **保留旧入口 `POST /local-blender/:lesson`。** P0-20 的四张课程页还在用它，回 `202`。它只负责复制个人副本并拉起进程，不产生协议记录；P0-25 把光影课换成 v1 流程后可以删。

## 待 Leader 确认的默认值

协议草案里标了 `TODO(CONFIRM)` 的几项，连接器按下面的默认值实现，改动都只涉及常量或一个函数：

| 项               | 当前默认                                                                                                            | 位置                                    |
| ---------------- | ------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| 端口             | `47821`，被占时 `--port` 换端口并报出占用                                                                           | `main.ts`                               |
| 支持的 Blender   | `4.5.x` 任意补丁版本，其他版本 `incompatible` + `version_mismatch`                                                  | `blender.ts` `SUPPORTED_BLENDER_SERIES` |
| 角色标签字段名   | 连接器只校验快照里的角色键 `key-light`/`camera-main`/`shape-cube`/`shape-sphere`；标签怎么存在 .blend 里由 P0-24 定 | `protocol.ts` `roleTags`                |
| 提交后的独立重做 | 未实现：同一模板始终复用同一份练习，已提交时重复创建返回原记录                                                      | `connector.ts` `createOrReuseAttempt`   |
| 心跳与租约       | 心跳 2 秒、8 秒判失联；指令租约 15 秒，过期不重派写指令                                                             | `connector.ts` 顶部常量                 |
| 配对短码         | 6 位、120 秒、一次有效、错 5 次作废                                                                                 | `connector.ts`                          |

## 自检

```sh
# 协议行为单测（当前 49 例，含检查画面回传、「拍一张」、会话归属与选定窗口）
node_modules/.bin/vitest run services/local-connector

# 响应是否都符合 schema（v0.1 样例对冻结件、v0.2 样例对 v0.2，共 140 份载荷）
node services/local-connector/src/validate-protocol.ts

# 真实 blender.exe 实机：进程启动 → 未连接 → 回执 → 已连接 → 关掉 → 断连
node services/local-connector/scripts/check-real-blender.ts
```

实机脚本里的扩展是脚本扮演的，只走协议、不碰 bpy。真实扩展、真实主光选中与回读属于 P0-24。
