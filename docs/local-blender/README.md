# Sketch 本机课堂

学生在本机 Blender 中操作，网页通过同源连接器派发任务、读取过程和提交结果。接口路径为 `/local-blender/v1`。传输握手为 `0.2`，仍接受 `0.1` 客户端。课程快照支持 v0.3 的场景读数。

协议的类型和解析器见 [protocol.ts](../../services/local-connector/src/protocol.ts)，接口处理见 [连接器](../../services/local-connector/src/connector.ts)，插件侧见 [api.py](../../extensions/sketch_classroom/api.py)。检查回图和窗口唤起规则见 [独立窗口唤起与实机回图](viewport-reveal.md)。

## 跑起来

```sh
# 课程页 + 本机接口，一个端口，断网可用
node services/local-connector/src/main.ts

# 打印：3D 光影画室已启动：http://127.0.0.1:47821/blender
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

## 选定窗口与一键启动

连接器启动时写 `<registry>\classroom.json`（学生；开发与 QA 用 `classroom-<profile>.json`），插件只读自己 profile 那一份，学生不输入地址。

| 学生动作                          | 接口                         | 结果                                                                                                                                                                                             |
| --------------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 网页「启动并连接 Blender」        | `POST /setup/blender-launch` | 连接器拉起 Blender，把 `SKETCH_CLASSROOM_CONNECTOR`／`SKETCH_CLASSROOM_STARTUP_CODE`／`SKETCH_CLASSROOM_UPDATE_DIR` 交给子进程；子进程自己兑一次性码（120 秒），兑成功的窗口即选定。**不建练习** |
| 桌面已开窗口「课堂 → 接入此窗口」 | `POST /extension/attach`     | 不带短码，接入即选定；已有别的在线选定窗口时回 `409 selection_in_use`，学生确认后带 `confirm: true` 重发换窗——原窗口不关闭、未保存内容不动                                                       |

心跳永远不改选定：别的窗口轮询只出现在 `extension.candidates` 里。`extension.selection` 三态 `waiting`／`selected_online`／`selected_offline`。没选定就拍摄、检查和开练回 `409 selection_required`，选定掉线回 `409 target_offline`。开练不拉起新进程、不自动改派；只有准备页「启动并连接」会拉起 Blender。旧插件仍可通过短码配对。

## 状态口径（三条最容易做错的）

1. **进程启动 ≠ 练习已打开。** `blender.state=running` 只说明操作系统接受了进程；练习要等扩展回执里带同一托管路径，才从 `opening` 变 `connected`。
2. **连接与否不单独持久化。** 每次读取 `/status` 用「扩展最后一次心跳 + 当前文档路径」现算，所以关掉 Blender、切到别的工程都会立刻体现为 `disconnected` / `different_project`。
3. **保存提交以文件落盘为准。** 回执成功但制品文件不存在或为空，这次提交记为 `save_failed` 并进 `quarantined`，不会出现在提交列表里。

## 本机启动与练习入口

连接器使用 `--offline-mode --disable-autoexec` 启动 Blender 并加载用户已启用的课堂插件。八个单元通过 `/local-blender/v1/attempts` 打开个人副本，由插件回执确认当前练习。

## 自检

```sh
npx vitest run --configLoader runner services/local-connector
node services/local-connector/scripts/package-smoke.mjs --package <展开的课堂包目录>
```

[画室模板验证](studio-room-qa.md)记录了 Blender 后台验证方法。
