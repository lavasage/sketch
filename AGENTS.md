# Sketch 项目说明（v3.0）

开始任何工作前，请按顺序阅读：

1. [团队结构与运行手册](../../../Workspace/Coordination/Sketch/TEAM.md)（v3.0：Lead 编排＋动态 Dev 子代理＋独立双轨 EQA / PQA）
2. [团队动态](../../../Workspace/Coordination/Sketch/团队动态.md)（顶部状态牌为实时运行态，下方记录只追加、不修改）
3. [人类原始需求记录](../../../Workspace/Coordination/Sketch/原始需求记录.md)（PQA 验收与产品裁决的原始依据，严禁失真）
4. [视觉与交互设计规范](../../../Workspace/Context/Sketch/SKETCH-DESIGN-SPEC.md)
5. [任务入口](../../../Workspace/Coordination/Sketch/TASKS.md) 与对应任务规格卡（`Workspace/Tasks/Sketch/SKETCH-P0-*.md`）

核心硬纪律：
- **唯一事实链**：实时状态看 `团队动态.md` 顶部状态牌；人类原话看 `原始需求记录.md`；架构拍板看 [DECISIONS.md](../../../Workspace/Coordination/Sketch/DECISIONS.md)；`HANDOFF.md` 已停用。
- **权责分明**：Dev 由 Antigravity Lead 按需动态调度与回收；EQA 与 PQA 在 Codex 独立运行，不改业务代码，Lead 不得代替 QA 宣布通过。
- **端口与远端纪律**：严禁触碰 Sage 保留端口（`47844`、`47846`）；隔离验证用完立刻关进程；未经 Sage 明确下令严禁推送远端仓库。
- **提测门禁**：挂出 `REVIEW[请EQA]` / `REVIEW[请PQA]` / `REVIEW[请双轨QA]` 前，Lead 必须对最终离线包完成真包独立启动烟测、全量单测构建与固定 `1920×1080` 零内滚巡检。
