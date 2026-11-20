# Sketch Agent 接手约定

1. 先读 [Sage Agent 协议](../../../AGENT_PROTOCOL.md)、[PROJECT](PROJECT.md)、[TASKS](TASKS.md)、[HANDOFF](HANDOFF.md) 和分配给你的任务卡。对照[根目录方案书](产品设计与技术方案书.md)相关章节和[待确认清单](docs/phase-0-confirmations.md)。
2. 运行 `git status --short --branch` 和 `git worktree list`。Leader 在任务卡记录负责人、基线提交、分支和工作树后才设为 READY。分派的实现任务在 `E:/Sage/Sandbox/Worktrees/sketch/<task-id>` 内开展。遇到他人改动或范围重叠，保留现状并交 Leader 协调。
3. 契约起草与 A 在关键路径。依赖契约的实现任务等用户批准 v0.1 后启动。共享契约变更提 PR，说明变更和迁移，通知受影响工作流。未定语义标 `TODO(CONFIRM)`，与方案冲突时请负责人裁决。
4. UI 用 i18n，默认中文，优先使用美术术语。作品以服务端为准，避免持久化到浏览器本地存储。Phase 0 业务范围以 [任务总表](docs/phase-0-tasks.md) 为准。
5. 候选提交前在项目根目录运行 `pnpm check`，相关任务另跑 E2E／基准。渲染改动附截图。S2 集显门禁见方案 §6.5。交接记录候选提交、实际命令、结果、环境和未验证项。QA、Reviewer 写入任务审查记录，由 Leader 整合。
6. 所有工作树共用 `E:/Sage/Workspace/Coordination/Sketch` 交流区。接手完整读 README 和当前 inbox；任务中按 README 检查新帖。Sage 与任意 Agent 均可发帖。
