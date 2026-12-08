# 任务入口

席位、地盘与派活规则见 [TEAM](TEAM.md)。实时运行状态以[团队动态](../../../Workspace/Coordination/Sketch/团队动态.md)顶部状态牌为准；任务卡（`Workspace/Tasks/Sketch/`）仅作需求与验收规格书。

接手按[团队动态与五项交接](../../../Workspace/Coordination/Sketch/README.md)执行，实时变化以[团队动态](../../../Workspace/Coordination/Sketch/团队动态.md)末尾为准。

## 当前看板 · 里程碑 A2：单元 01–07 连贯打通与产品化落地

### 2026-11-23 方案定稿 · 五批目标与产品化闭环

[P0-59](../../../Workspace/Tasks/Sketch/SKETCH-P0-59.md) 与 [教学方案与产品化验收边界](docs/design/units-02-07-teaching-plan.md) 已定稿（纳入三处素描衔接规则与五项直通 08 创作的 Blender 基础操作补位；[风格选题模板](docs/design/course/style-themes.md)已删去星座类，保留四类 27 张卡及自定义）。执行节奏：Leader 定目标与验收边界，开发自定工程落地细节，QA 独立验收，Sage 真人验收，Leader 统筹产品化整体修整打磨，复核后请 Sage 终验再发布下一批。未经 Sage 下令不推送远端。

- **初版 REWORK 团队攻坚与合批（已完成并合入本地 `main` `42a1bea`，插件 `0.2.27`）**：已零冲突验收并整合 Dev-Blender `6d2ea18`（原生视窗归一化 `slot` 坐标与 `GetClientRect`/`ClientToScreen` 物理校验、`Esc` 焦点内退出、清爽 3D 视窗、01 认物输出、03 跨关落盘、02 Z 小数点纠错、05 预置兜底、07 上游重接）、Dev-Web `d7f7c1a`（04 白屏修复、01 三图 `.png` 与判断持久化、01 比页 360px 零裁切、02 整关归档、视窗真实状态机、07 标三层门槛）、教研 04 结构正式课件正文与 6 张原创 SVG（已入 `course.manifest.json`）以及 Leader 黑盒门禁顺手修复的 05 光影左栏重叠。25 个测试文件 208 项单测、19 项参考判分、Blender 4.5 `check_rework_0_2_27.py` 与真包全七单元黑盒路由巡检全绿；已打包干净新版 `Sandbox/Verify/Sketch/release-v1-42a1bea/Sketch课堂-42a1bea` 并安装 `0.2.27` 至本机 Blender 4.5（未推远端，未动 `47844`/`47846`）。
- **42a1bea 精准收口合批与 Sage 共测三项新阻断派发（当前进行中 · 本地主线 `ce03f9c`，插件 `0.2.27`）**：已合批 `Dev-Blender`（`8e97d6d`）与 `Dev-Web`（`61069d0`）至本地 `main` `ce03f9c`（清零 02 整关实时重验防回退、02 `Z=0.0125` 已绑定方体出界诊断、01 照片重试、07 标记按尝试隔离与 04 对照图灯箱）。同日 QA 移交[Sage 共测补充报告](../../../Workspace/Reviews/Sketch/archive/SKETCH-20261124-qa-co-test-42a1bea.md)，确立固定 `1920×1080` 画布／禁止前端交互改变画布尺寸／禁止必要步骤依赖滚动／检查回图须为实机 Blender 原图截图等硬条款，并明确 `Design-UX` 专职美感与用户体验、不进行功能开发。现已同步更新设计规范与席位职责，并向 `Design-UX`、`Dev-Blender`、`Dev-Web` 下发共测三项收口任务；QA 暂待命等共测三项修完合批出唯一新包后一并复验。

## 活跃任务卡（P0-51～P0-59）

| 编号 | 主题 | 说明 |
| --- | --- | --- |
| [P0-51](../../../Workspace/Tasks/Sketch/SKETCH-P0-51.md) | 全课程基础 | 所有作业进画室、手动建模步骤卡、静物素材库、练习区域、渲染版作业图 |
| [P0-52](../../../Workspace/Tasks/Sketch/SKETCH-P0-52.md) | 单元 01 走进画室 | 绕静物走一圈（已完成）与认一认台上的东西（第四批补齐） |
| [P0-53](../../../Workspace/Tasks/Sketch/SKETCH-P0-53.md) | 单元 02 构图 | 第一批优先修立方体识别与衬布穿模，合入分项方向建议后复测 |
| [P0-54](../../../Workspace/Tasks/Sketch/SKETCH-P0-54.md) | 单元 03 透视 | 第三批：独立观察副本、一点／两点／三点消失线叠画与正交对照 |
| [P0-55](../../../Workspace/Tasks/Sketch/SKETCH-P0-55.md) | 单元 04 结构 | 第二批：台灯（含多选合并）、陶罐（含平滑着色）、书与《公牛图》概括 |
| [P0-56](../../../Workspace/Tasks/Sketch/SKETCH-P0-56.md) | 单元 05 光影 | 第一批验影子进格承接；第三批扩充三大面、光型、真实光源（含添新灯）与对比 |
| [P0-57](../../../Workspace/Tasks/Sketch/SKETCH-P0-57.md) | 单元 06 材质 | 第三批：基于平滑陶罐与指定杯体的单变量材质对比与三件静物配材质 |
| [P0-58](../../../Workspace/Tasks/Sketch/SKETCH-P0-58.md) | 单元 07 空间 | 第四批：素材库添静物摆三层、遮挡、景深、标层与创作前置收尾卡 |
| [P0-59](../../../Workspace/Tasks/Sketch/SKETCH-P0-59.md) | 单元 02–07 连贯打通 | 统筹全课程接续矩阵与五批产品化交付闭环 |
