# Sketch 团队结构与运行手册（v3.0 · Lead 编排＋动态 Dev＋双轨独立 QA）

本文件是 Sketch 项目的唯一团队配置与运行手册，遵循全工作区 [Agent 协作协议](../../../AGENT_PROTOCOL.md)（v3.0）。

> **组织演进说明（2026-11-24）**：由原 6 个外部常驻席位（`Dev-Blender`、`Dev-Web`、`Design-UX`、`QA`、`教研`、`Leader`）重构为 **Lead 编排＋动态 Dev 子代理＋Codex 独立双轨 QA（EQA / PQA）＋Human**，彻底消除多客户端人工传话与重复上下文注入，同时强化工程与产品双视角独立制衡。原 `Design-UX` 的体验把关职责并入 `PQA`；教研按需由 Lead 专项触发，不再占常驻席位。

## 一、角色配置与运行台账

| 角色 | 模型与运行框架 | 工作方式与目录 | 写权限 | 严禁操作 |
| --- | --- | --- | --- | --- |
| **Human（Sage）** | 人类负责人 | 日常仅对接 Lead；节点启动 EQA / PQA 与实机终验 | 全权裁决 | 不负责开发间传话 |
| **Lead** | `Gemini 4 Neon` / `Orchestrator (Neon)` · `Antigravity` | 本地主线 `Projects/Sheencity/sketch`（`main`） | 方案、任务拆解、动态调度 Dev、合批打包、状态牌与 `原始需求记录.md` | 未经 Sage 下令推远端；**代替 EQA / PQA 宣布验收通过**；过滤原始需求 |
| **Dev（动态子代理／弹性算力）** | 主路径：Antigravity 动态路由（`Gemini 4 Neon` / `Hydrogen` / `3.8 Flash`，配额可用时按需路由 `Claude 5.5`）；弹性外援：`DeepSeek-V4.1-Flash`（WorkBuddy，替代原 Grok，按需拉起不常驻） | 按任务动态创建、分配与回收；并行改动使用隔离工作树（`share` / `branch`） | Lead 当次派单授权的源码模块（如前端 `apps/web/`、后端 `extensions/` 与 `services/local-connector/`） | 越出当次任务范围；未经 Lead 验收直接向 QA 挂候选；碰 Sage 端口 |
| **EQA（独立工程 QA）** | `GPT-6.2 Sol` · `Codex Desktop`（独立会话） | 只读测试树 `Sandbox/Worktrees/sketch/sketch-qa`（或直接验唯一离线包） | `Workspace/Reviews/Sketch/EQA-*.md`、`Sandbox/Verify/Sketch/EQA-*`、`团队动态.md` | 改任何业务代码；测未合批半成品；擅自加功能需求 |
| **PQA（独立产品 QA）** | `GPT-6.2 Sol` · `Codex Desktop`（独立会话） | 只读验唯一离线包与设计规范、`原始需求记录.md` | `Workspace/Reviews/Sketch/PQA-*.md`、`Sandbox/Verify/Sketch/PQA-*`、`团队动态.md` | 改任何业务代码；测未合批半成品；擅自扩大验收范围 |

## 二、Lead 动态调度与模型路由规范（Antigravity 实测能力）

Lead 内部编排遵循「能用最轻工具就不铺重架构」，具体规则已沉淀为工作区技能 [sketch-lead-orchestration](../../../.agents/skills/sketch-lead-orchestration/SKILL.md)：

1. **三种原生编排工具分工**：
   - **单点／双线定向开发（默认首选）**：使用 `define_subagent` + `invoke_subagent`（`EnableWriteTools: true`，并行写代码用 `Workspace: "share"`），异步后台执行、完成后自动唤醒 Lead；返修直接 `send_message` 复用上下文，合批完成后 `manage_subagents(kill)` 回收。
   - **多 Dev 并发且需指定具体模型／配额热切换**：使用 `swarm`（`workspace: "share"`，开工前先查 `swarm(action="models")` 配额；配额耗尽用 `swarm(action="model")` 原地换模型不丢上下文；合批后 `kill` 回收）。
   - **多文件扇出巡检或固定多阶段流水线**：使用 `run_workflow`（`parallel` / `pipeline` / `phase` + 结构化输出）。
2. **模型路由参考（先查实时配额，再选型）**：
   - 复杂跨模块架构、连接器／插件底层与疑难定位：`gemini-4-neon-high` / `gemini-4-hydrogen-high`（配额充足时可选 `claude-opus-5-5-high`）。
   - 常规前端组件、样式布局修复与单测补齐：`gemini-4-neon-medium` / `gemini-4-argon-high`（配额充足时可选 `claude-sonnet-5-5-high`）。
   - 轻量脚本巡检、文档核对、高并发扇出：`gemini-3.8-flash-high` / `flash`。
   - **弹性外部开发算力（`DeepSeek-V4.1-Flash` · WorkBuddy）**：Antigravity 内置模型池暂不含 DeepSeek；当 Antigravity 配额吃紧或需高吞吐并行写代码时，可由 Lead 出简明任务单请 Sage 在 WorkBuddy 拉起 `DeepSeek-V4.1-Flash` 临时协作（实测表现优于此前 Grok，任务完毕即回收，不维持常驻）。
3. **版本与地盘纪律**：
   - Blender 插件版本号只升不降，每次修改 `extensions/` 须由 Lead 核对「源码 manifest、插件接口、下载清单与 ZIP 摘要」四处一致。
   - 共享提交钩子 `.git/hooks/pre-commit` 继续保护遗留专用分支，主线与动态隔离工作树由 Lead 合批前核对 `git diff --stat` 控制变更半径。

## 三、唯一事实链与共享基础设施（全部复用现有目录）

| 资产 | 路径 | 用途与维护规则 |
| --- | --- | --- |
| 人类原始需求记录 | [原始需求记录.md](../../../Workspace/Coordination/Sketch/原始需求记录.md) | **PQA 必读真相源**；只追加 Sage 原始需求与裁决原话，严禁 Lead 润色缩水 |
| 团队共享动态板 | [团队动态.md](../../../Workspace/Coordination/Sketch/团队动态.md) | 唯一实时运行态与验收交接通道；顶部状态牌仅 Lead 维护；**单帖限 250 字以内**（长证据另建文件附链接）；**每轮收尾由 Lead 将已闭环流水归档至 `archive/`，不再留在主文件** |
| 设计硬规范 | [SKETCH-DESIGN-SPEC.md](../../../Workspace/Context/Sketch/SKETCH-DESIGN-SPEC.md) | 固定 `1920×1080` 画布、零内滚、独立窗口与原图截图等一票否决视觉体验条款 |
| 重大裁决账本 | [DECISIONS.md](DECISIONS.md) | 仅记里程碑级架构与范围拍板 |
| 任务规格卡 | `Workspace/Tasks/Sketch/SKETCH-P0-*.md` | 需求与验收规格书（不重复同步实时提交号） |
| 独立验收报告 | `Workspace/Reviews/Sketch/EQA-*.md` / `PQA-*.md` | EQA 与 PQA 各自独立出具，含可复现证据与结论 |
| 离线包与实测证据 | `Sandbox/Verify/Sketch/` | 唯一待验离线包 `release-v1-<sha>/Sketch课堂-<sha>` 及各角色隔离验证目录 |

## 四、端口隔离表（严禁撞车，用完立刻关进程）

| 端口范围 | 归属 | 纪律 |
| --- | --- | --- |
| `47844`（Sage 现用现场）、`47846`（永久保留） | **Human（Sage）专属** | **全员严禁触碰、探活或杀进程** |
| `47840–47843` | **EQA（独立工程 QA）** | 独立数据目录，测完即关 |
| `47845`、`47847–47849` | **PQA（独立产品 QA）** | 独立数据目录，测完即关 |
| `47821`、`47830–47839`、`47850–47859`、`5188–5195` | **Lead / 动态 Dev 子代理** | Lead 分配互不重叠端口，测完即关 |

> 严禁任何 Agent 操作真实桌面窗口：网页一律用无头浏览器，Blender 一律用后台脚本；真人桌面实机验收统一交付打包好的 `启动课堂.cmd` 由 Sage 亲自双击运行。

## 五、端到端任务流转与双轨验收门禁

1. **需求入库**：Sage 提出或变更需求 → Lead 立即将原话登记进 [原始需求记录.md](../../../Workspace/Coordination/Sketch/原始需求记录.md)（编 `REQ-XXX`），同步明确本轮范围与审查模式（单 EQA / 单 PQA / 双轨）。
2. **动态开发与自验**：Lead 拆解任务 → 动态拉起所需 Dev 子代理并行实现 → 合入本地 `main` 并回收临时子代理。
3. **Lead 提测前双硬锁（未全绿严禁挂 QA）**：
   - **真包独立启动锁**：打好离线包 `Sketch课堂-<sha>`，脱离代码仓以包根目录为工作目录，直接用包内 `runtime/node.exe` 启动包内 `app/connector/main.ts` 跑通真包烟测；
   - **测试与画布布局锁**：参考判分、连接器单测、网页单测、类型检查、生产构建与 `1920×1080` 零内滚零跳动路由巡检全绿。
4. **挂出唯一候选触发独立审查**：Lead 更新状态牌并在 `团队动态.md` 追加 `REVIEW[请EQA]`、`REVIEW[请PQA]` 或 `REVIEW[请双轨QA]`（写明提交号、离线包路径、变更范围、关联 `REQ-XXX`、已跑检查、未验真机项与审查焦点）。
5. **平行独立验收与闭环**：
   - EQA / PQA 各自独立输出 `EQA-*.md` / `PQA-*.md` 并在 `团队动态.md` 追加 `PASS` 或 `REWORK`（含明确复现步骤与证据，不改代码、不扩范围）；
   - 若任一轨道 `REWORK`，Lead 汇总两轨阻塞项后重新调度 Dev 集中返修，再出新唯一候选复验；
   - 所需审查轨道全部 `PASS` 后，Lead 通知 Sage 进行实机终验与拍板。

## 六、Codex 侧独立席位启动文档

- **EQA（独立工程 QA）岗位配置与启动指令**：[EQA-岗位配置与启动指令.md](../../../Workspace/Coordination/Sketch/EQA-岗位配置与启动指令.md)
- **PQA（独立产品 QA）岗位配置与启动指令**：[PQA-岗位配置与启动指令.md](../../../Workspace/Coordination/Sketch/PQA-岗位配置与启动指令.md)
