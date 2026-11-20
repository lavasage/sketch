# Sketch × Blender 本机协议 v0.1 草案

状态为待评审。首轮模板为光影课 `light`，模板版本 `1`。网页讲解及预测，学生在 Blender 移动主光，连接器返回原生快照，最后保存一份可重开并可复查的练习。此协议独立于 Sketch 已冻结的 Scene 和作品接口。

## 1. 调用方与地址

连接器同源提供静态课程和 `/local-blender/v1`。默认 `http://127.0.0.1:47821`（v0.1 草案即 47821；中间一度改 5188，2026-11-18 端口裁决后恢复 47821，其余内容不变）。只监听 `127.0.0.1`。启动参数可显式更换端口，扩展配对使用同一实际地址，端口被占时启动报错。

- 浏览器先同源 `POST /browser/session`，由服务设置本机会话 Cookie。网页只访问同源接口，不接触 Blender 文件系统路径或扩展令牌。会话过期时重新建立，练习属于同一 Windows 用户下的连接器数据目录，可恢复。
- 扩展先在本机面板输入由课程网页生成的一次性短码，向连接器配对。配对响应发放高熵 bearer，后续只走扩展接口。连接器存凭据校验哈希，扩展按本机用户配置保存凭据。`instanceId` 每次启动扩展新建，同一连接器 v0.1 只派发给一个活跃实例。
- 所有接口核对实际监听地址、来源环回 IP 与 Host。浏览器写请求使用 `application/json` 且 `Origin` 必须等于地址；所有浏览器业务读写要求 Cookie。登录 Cookie 设置 `HttpOnly; SameSite=Strict; Path=/local-blender/v1`。API 禁跨域、禁缓存。配对短码限时建议 120 秒、一次性并限制错误次数。带 bearer 的扩展端点拒绝浏览器 Cookie 作为认证。扩展端点要求版本 `0.1`。
- 网页仅提供模板 ID、UUID 和学生解释。安装路径经本机连接器代开的 Windows 文件选择器或启动时本机配置获取。扩展可收到连接器生成的托管路径，网页响应和正常日志省略绝对路径、短码和 bearer。只允许明确列出的模板、命令和参数。

## 2. 浏览器 API

下表路径相对 `/local-blender/v1`。请求和响应 JSON 对应 [schema](schema-v0.1.json) 的 `definitions` 名称。正常读 `200`，排队操作 `202`。所有错误返回 `errorResponse`，错误类型以 `code` 驱动恢复提示。

| 请求                                           | 请求体                  | 成功响应           | 行为                                                                                         |
| ---------------------------------------------- | ----------------------- | ------------------ | -------------------------------------------------------------------------------------------- |
| `POST /browser/session`                        | empty                   | 200 browserSession | 核对同源，创建或延长本机会话。                                                               |
| `GET /status`                                  | —                       | 200 status         | 当前 Blender、扩展和本机最后一份光影练习。                                                   |
| `POST /setup/blender-picker`                   | empty                   | 202 accepted       | 在连接器桌面进程打开浏览可执行文件的对话框。状态转 `picking`。选择后探测版本，取消回原状态。 |
| `POST /pairing-codes`                          | empty                   | 200 pairingCode    | 为当前本机用户发新短码，同时使上一短码失效。已配对且活跃时拒绝第二实例抢占。                 |
| `POST /attempts`                               | createAttempt           | 200 attempt        | 创建个人副本、恢复当前练习，或按 `restartFromAttemptId` 重新开始。                           |
| `GET /attempts/:attemptId`                     | —                       | 200 attempt        | 按其身份恢复状态和首次打开快照。                                                             |
| `POST /attempts/:attemptId/commands`           | enqueueCommand          | 202 command        | 排队 `open_exercise`、`select_key_light`、`read_scene`。                                     |
| `GET /attempts/:attemptId/commands/:commandId` | —                       | 200 command        | 查看执行回执，建议待处理时每秒刷新。                                                         |
| `POST /attempts/:attemptId/submissions`        | createSubmission        | 202 command        | 排队 `save_submission`，要求非空解释，浏览器随后跟踪同一指令。                               |
| `GET /submissions`                             | `lessonId` 可选查询参数 | 200 submissionList | 本机已保存练习提交。按最近保存时间排序。                                                     |
| `GET /submissions/:submissionId`               | —                       | 200 submission     | 获取该提交的起始快照、最终快照与解释。                                                       |
| `GET /submissions/:submissionId/file`          | —                       | 200 attachment     | 服务按记录取保存的 `.blend` 文件，返回固定下载名和 `Content-Disposition: attachment`。       |

客户端生成 UUID `requestId` 和 `commandId`。重复请求同 ID、同参数返回已存在的资源。已用 ID 与原参数不符时 `409 request_conflict`。每个本机用户同一课程模板有一份当前练习，重复点击、刷新或已提交后仍可恢复该副本。学生明确选择重新开始时，`POST /attempts` 传入新 `requestId` 和可选的 `restartFromAttemptId`（当前练习 UUID），服务另建个人副本并保留原练习和提交。重开后新副本成为唯一当前练习，`GET /status` 与后续恢复请求随之指向它，旧练习仍可按 `attemptId` 读取。若两扇窗口尝试同时重新开始，只有仍指向当前练习的请求成功；其余返回 `409 request_conflict`，需刷新后重新确认。`restartFromAttemptId` 指向历史副本而非当前练习时同样返回 `409`，不做静默回退。浏览器可把 `attemptId` 保存在页面状态，恢复以服务端记录为准。

通过 `GET /submissions?lessonId=light-01-shadow-tile` 读取「影子进格」已保存的历次提交，可用同一判分公式从 `finalSnapshot` 恢复最佳成绩。省略查询参数沿用全部提交列表，传入未知关卡返回 `400 invalid_request`。只有已开课关卡可按 `lessonId` 过滤；通用模板 `light` 不属于任何关卡，其历史提交只能从未过滤列表里按 `templateId` 辨认。响应结构不变。

## 3. 状态和进程启动

| 状态域            | 有限状态                                                                                     | 前端处理                                                                                          |
| ----------------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `blender.state`   | `unconfigured`、`picking`、`ready`、`incompatible`、`starting`、`running`                    | 提供选择或重试。只有本机查到 4.5.x 版本才可由连接器启动。                                         |
| `extension.state` | `unpaired`、`online`、`offline`、`incompatible`                                              | 未配对提示安装并启用扩展，随后生成配对码。配对但离线提示打开 Blender。                            |
| `attempt.state`   | `created`、`opening`、`connected`、`disconnected`、`different_project`、`error`、`submitted` | 仅 `connected` 允许选中、读回和保存。切项目提示回到练习。关窗口显示可重连。完成后提供查看及下载。 |
| `command.state`   | `queued`、`running`、`succeeded`、`failed`                                                   | 前两种等待，后两种分别给结构化结果和错误。状态由服务持久化。                                      |

创建练习后由网页发 `open_exercise`。若配对扩展在线，则派发给现有进程。若离线且 Blender 路径有效，启动 Blender，等学生启用扩展并配对或等原扩展自动重连。启动提供 `--offline-mode --disable-autoexec`，沿用用户配置以加载其显式启用的课堂扩展。旧 Vite 路由只证明操作系统接受了启动请求，`starting` ／ `running` 依然需要后续确认。启动阶段同一尝试只允许一个连接器启动请求在途；扩展报告其他编辑中的项目时保护学生现有编辑。

只有扩展收到、执行并确认同一托管练习已打开，且该实例最新心跳仍报告该练习的路径和模板时，网页才显示 `connected`。首次打开回执取得起始快照，之后的重开保留原始快照。心跳建议每 2 秒，超过 8 秒视为失联并从已连接降级；已连接时发现模板、版本或托管路径变化即转 `different_project`。重新打开同一练习收到新确认后回到已连接。若上一份练习尚有未保存改动，扩展应暂停切项目并回 `unsaved_changes`。

## 4. 扩展 API

配对之后的请求带 `Authorization: Bearer …`，由扩展后台线程完成本机 HTTP。所有 bpy 操作在 Blender 主线程完成。

| 请求                       | 请求体               | 成功响应                  | 行为                                                                                  |
| -------------------------- | -------------------- | ------------------------- | ------------------------------------------------------------------------------------- |
| `POST /extension/pair`     | extensionPairRequest | 200 extensionPairResponse | 短码、客户端协议及 Blender 版本验证，兑付扩展凭据。                                   |
| `POST /extension/poll`     | extensionPollRequest | 200 extensionPollResponse | 上报当前实际文档和心跳，同时拉取零或一个命令。当前文档路径仅在扩展通道出现。          |
| `POST /extension/receipts` | extensionReceipt     | 200 accepted              | 回传成功或失败。校验配对、实例、尝试、指令和租约 ID，再接收回执。同样回执重发应幂等。 |

命令的工作路径由连接器分配。打开命令含托管 `exercisePath`，保存提交命令另含托管 `artifactPath`。确认时以当前文件规范化路径、模板 ID 和版本联合校验身份。两边都要校验允许目录及实际路径，拒绝用户传入的文件操作参数。切换项目或不在安全编辑状态时，执行前回对应错误。扩展轮询置 `document.path` 为 `null` 表示当前未保存的空白项目。模板身份与实际场景不匹配时响应明确错误。

命令派发携带 `leaseId`、`leaseExpiresAt` 和 `open_exercise` ／ `select_key_light` ／ `read_scene` ／ `save_submission` 之一。一个实例按顺序执行。扩展保留在途及最近已执行命令 ID，等连接器接受回执才清除待发结果。租约失效时，保守返回 `execution_unknown` 并重新读取 Blender 现场；服务不自动重派不确定是否执行过的写命令。旧实例、错误租约或冲突回执不得覆盖有效结果。若处于 Blender 模态编辑或无法确认一致状态，扩展返回 `edit_in_progress`，指导学生完成编辑再重试。

## 5. 场景快照和提交

P0-24 给光影模板写入稳定角色标签 `key-light`、`camera-main`、`shape-cube`、`shape-sphere`，和 `light`／`1` 模板身份。当前练习的显示名 Key Light、Camera、Cube、Sphere 只作定位素材的依据。扩展运行时用稳定标签检索，标签缺失或重复分别返回 `object_missing` 或 `duplicate_role`。相机角色应指向当前出图相机。标签字段名由 P0-24 投入实现前共同确认。

`snapshot` 包含模板、会话、尝试身份、捕获时间及四个角色的世界变换。使用 Blender 建模坐标，横向为 X，Z 向上。位置用 Blender Unit，单位比例由模板固定为 1 Blender Unit = 1 m。旋转四元数按 Blender 的 `[w, x, y, z]`，需要归一化，比较姿态时 `q` 和 `-q` 等价。缩放用对应变换矩阵分解后的世界缩放。这是课堂证据快照。现有 Sketch Scene 按原契约工作。

连接器留存首次打开的起始快照，以及每条 `read_scene` 的现场快照。学生检查老师已定条件，如主光移到指定侧并保持相机和参考形体不变，再提交一句解释。P0-25 负责教学条件、容差、评语与答题页面。命令结果中的快照用来给出同一套判断，网页刷新后可再取；保存时扩展在同一主线程操作中取得最终状态并保存个人练习和另存提交副本。连接器确认提交文件已写入并可访问后，将最终快照、原始快照、解释和提交 ID 一并保存。提交是持久证据，成绩显示仍依据保存快照和课堂规则。

## 6. 错误与恢复

| HTTP         | 错误例                                                                                                                             | 处理                                                       |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| 400          | `invalid_request`、`unsupported_command`                                                                                           | 修复请求形状或使用已提供动作。                             |
| 401／403     | `session_required`、`origin_forbidden`、`extension_unpaired`、`pairing_code_invalid`                                               | 重建本机会话，或在连接器页面和 Blender 面板重新配对。      |
| 404          | `template_not_found`、`attempt_not_found`、`command_not_found`、`submission_not_found`                                             | 刷新当前练习。                                             |
| 409          | `request_conflict`、`extension_busy`、`attempt_not_connected`、`receipt_conflict`                                                  | 恢复正确会话；重复命令沿用原 ID；新动作使用新 ID。         |
| 426／429     | `version_mismatch`、`rate_limited`                                                                                                 | 更新到可配对的协议版本，或等待限制解除。                   |
| 503          | `blender_unavailable`、`storage_failed`                                                                                            | 重新选择 Blender 路径；检查本地文件可写性。                |
| 200 回执失败 | `different_project`、`object_missing`、`duplicate_role`、`edit_in_progress`、`unsaved_changes`、`execution_unknown`、`save_failed` | 切回练习、修复模板、结束编辑或重查当前状态，再提交新指令。 |

## 7. 对接与评审项

- [schema-v0.1.json](schema-v0.1.json) 和 [examples-v0.1.json](examples-v0.1.json) 用于前端 mock 和扩展的协议实现。在现有联调里仅阅读了旧启动器及素材，未改动课程、Scene 及发布候选。
- TODO(CONFIRM) 端口、Blender 4.5.x 补丁版本范围、标签字段名、主光移动判定与容差、保存后独立重做动作以及附图可选项。首轮仅做真实光影闭环，安装体验和教师导出由 P0-25 与 P0-26 后续核对。
