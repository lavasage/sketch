# 素描场景

面向设计类学生的形体构成、光影材质与构图练习平台。Phase 0 工作区依据《产品设计与技术方案书》§6.3 组织。

本地需要 Node.js 24 和 pnpm 11.25.0。在工作区根目录运行：

```sh
pnpm install --frozen-lockfile
pnpm check
```

`pnpm check` 运行包级类型检查、ESLint、OpenAPI 检查和 Vitest。Playwright 项目已配置，垂直切片接通后补齐浏览器安装、启动入口和端到端测试。

Agent 从 [AGENTS.md](AGENTS.md) 和 [Phase 0 任务索引](TASKS.md) 接手。

## 契约审阅

- [场景模型与迁移](packages/scene-schema/README.md)
- [HTTP OpenAPI](contracts/openapi.json)
- [Socket.IO 事件](contracts/websocket-events.json)
- [待确认清单](docs/phase-0-confirmations.md)
- [工作流任务单](docs/phase-0-tasks.md)

三件套经用户审阅后冻结为 v0.1。冻结后的共享契约变更通过 PR 提交，附变更和迁移说明，并通知受影响的工作流。

场景结构调整后运行 `pnpm generate:scene-schema`，从 Zod 重新生成 OpenAPI 引用的 JSON Schema。`pnpm lint:openapi` 会检查生成结果是否一致。
