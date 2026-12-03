# 3D 光影画室

面向设计类学生的形体构成、光影材质与构图练习平台。课程涵盖 01–08 八个单元。学生在本机 Blender 完成练习，最后把成图和可继续编辑的工程收入「我的作品集」。

## Windows 离线课堂

学生和老师请完整解压 `3D 光影画室-<提交号>.zip`，双击文件夹里的 **启动课堂.cmd**。首次使用需要 Blender 4.5 LTS，可提前准备离线安装介质。安装插件、自动连接、八个单元和作品导出的操作见[学生指引](tools/distribution/README.md)与[教师验收步骤](tools/distribution/教师验收步骤.md)。

## 开发工作区

本地需要 Node.js 24 和 pnpm 11.25.0。在工作区根目录运行：

```sh
pnpm install --frozen-lockfile
pnpm check
```

`pnpm check` 运行包级类型检查、ESLint、OpenAPI 检查、Prettier 格式检查和 Vitest。Playwright 项目已配置，垂直切片接通后补齐浏览器安装、启动入口和端到端测试。

## 本地环境准备

Node 版本与包管理器版本需与 `package.json` 的 `engines` 和 `packageManager` 一致，否则冻结锁安装和端到端测试结果不可比。

```sh
node -v                      # 需为 v24.x
pnpm -v                      # 需为 11.25.0
```

系统里若同时装有其他 Node 版本，`node -v` 可能不是 24。此时先确认 PATH，再用 corepack 激活与 `packageManager` 对应的 pnpm：

```sh
corepack enable pnpm
pnpm -v
```

Windows 上 `corepack enable` 需要写入 Node 安装目录；无管理员权限时改用 `corepack enable --install-directory <可写目录> pnpm`，并把该目录加入 PATH。

端到端测试的浏览器依赖在首次运行或 Playwright 升级后安装，当前项目只用 Chromium：

```sh
pnpm exec playwright install --dry-run    # 列出本机缺失的浏览器
pnpm exec playwright install chromium
```

Chromium 从 `storage.googleapis.com` 取包，该域名不可达时安装会超时。此时用 `pnpm exec playwright install --dry-run` 读出所需版本号，改从 `https://cdn.npmmirror.com/binaries/chrome-for-testing/<version>/win64/` 取 `chrome-win64.zip` 和 `chrome-headless-shell-win64.zip`，解压到 `%LOCALAPPDATA%\ms-playwright\chromium-<build>` 与 `chromium_headless_shell-<build>`，再在各自目录写入空的 `INSTALLATION_COMPLETE` 文件。`PLAYWRIGHT_DOWNLOAD_HOST` 只改写 `cdn.playwright.dev`，对 Chromium 的 CFT 包不起作用。

仓库尚无 `e2e/` 用例，`pnpm test:e2e` 要等切片任务补齐用例后才能跑通。CI 只在检测到 `e2e/**/*.spec.ts` 时安装浏览器。

Agent 从 [AGENTS.md](AGENTS.md) 和 [Phase 0 任务索引](TASKS.md) 接手。

## 契约审阅

- [场景模型与迁移](packages/scene-schema/README.md)
- [HTTP OpenAPI](contracts/openapi.json)
- [Socket.IO 事件](contracts/websocket-events.json)
- [待确认清单](docs/phase-0-confirmations.md)
- [工作流任务单](docs/phase-0-tasks.md)

三件套已经审阅并冻结为 v0.1。冻结后的共享契约变更通过 PR 提交，附变更和迁移说明，并通知受影响的工作流。

场景结构调整后运行 `pnpm generate:scene-schema`，从 Zod 重新生成 OpenAPI 引用的 JSON Schema。`pnpm lint:openapi` 会检查生成结果是否一致。
