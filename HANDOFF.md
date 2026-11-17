# 当前交接

## 进度（2026-11-17 14:15，Sage_Dev 代行 Tech Lead 后）

- 契约三件套已冻结为 v0.1，标签 `v0.1` 指向 `49de502`。此前任务：P0-01（Sage 接入）、P0-02（工程基线）、P0-03（场景契约）、P0-04（HTTP／WS 契约）、P0-05（冻结）、P0-06（编辑核心与规则）均为 DONE。
- main 当前 `1e95d50` 已含 P0-02 与 P0-06；其上另有 `f9af0d6` 修 HANDOFF 格式。`pnpm check` 覆盖 typecheck、ESLint、OpenAPI 生成一致性、Prettier、Vitest 19 测试，全绿。
- P0-08（视口与 S2）在 REVIEW：候选 `1f1764b`，分支 `agent/sketch-p0-08` 已把 main 合入得 `8db1841`，check 通过；**因集显门禁未取证，分支尚未并入 main**，见下。
- 未开工：P0-07（S1 Blender 导入，Blender 4.5.16 便携版已定位，见 [环境记录](../../Environment/Sketch/README.md)）、P0-09（S3 离屏分块）、P0-10（身份与场景存取，等 PostgreSQL）、P0-11（切片与端到端）、P0-12（整体验收）。

## 接手先看这几处

- 任务卡状态以 `Workspace/Tasks/SKETCH-P0-*.md` 为准，日志在 `Workspace/Logs/`，审查在 `Workspace/Reviews/`。
- P0-08 的 S2 结论与缺口：[S2 视口性能基准](docs/S2-viewport-benchmark.md)。
- 工作树都在 `E:/Sage/Sandbox/Worktrees/sketch/<task-id>`；每个任务的执行 Agent 记在任务卡里。

## 待决策（需要新 Leader 拍板）

1. **集显门禁**：本机只有 RTX 2070 与 Oray 虚拟显示器，没有集显，P0-08 的「集显 1080p ≥30fps」无法本机取证；且垂直同步把结果压在 60fps，余量测不出。要么找到集显设备复跑 `spike:measure`，要么由项目负责人决定离散 GPU 数据是否可代偿。
2. **PostgreSQL**：P0-10 需要实例，本机没有。先装还是先用容器／托管实例，需定。
3. **P0-08 是否先合入**：视口是 P0-11 切片的前置，若等集显设备会阻塞切片；可考虑先合入、把门禁挂在 P0-12。

## 本地环境（实测）

- Node 24.19.0 在 `C:\Program Files\nodejs`，终端默认 PATH 上是 22.22.2，先确认 `node -v`。pnpm 未全局安装，需 `corepack enable pnpm` 激活 11.25.0，否则 `pnpm check` 的内层 `pnpm` 调用直接失败。
- `pnpm check` 已含 Prettier（`format:check`），并校验 OpenAPI 与生成产物一致。
- pnpm 在非 TTY 环境下会拒绝删除 node_modules，锁文件大改后需 `CI=true pnpm install --frozen-lockfile`。
- Playwright 内置 Chromium 无法直连下载（CFT 包走 `storage.googleapis.com`，30s 超时；`PLAYWRIGHT_DOWNLOAD_HOST` 对其无效）。已按镜像 `cdn.npmmirror.com/binaries/chrome-for-testing/159.0.8154.6/win64/` 手动补好 `chromium-1255` 与 `chromium_headless_shell-1255`；系统 Chrome 157 与 Edge 可用 `channel` 兜底。性能基准必须用有头模式，headless 会落到 SwiftShader。
- `e2e/` 与 `webServer` 仍未建，`pnpm test:e2e` 报 `No tests found`，由 P0-11 补齐。
- PostgreSQL、Docker 未安装；Blender 无系统安装，便携版已由 P0-07 定位。常用端口 3000/3001/4000/5173/5432/6379/8080 空闲。
