# Phase 0 任务入口

[工作流总表](docs/phase-0-tasks.md)描述工作边界。各任务卡维护唯一状态、认领和工作树。F 的事件契约随 P0-04 交付，F 的课堂服务、G 和 H 的实现留待后续阶段。

| 编号                                              | 任务                | 工作流                 | 依赖                                    |
| ------------------------------------------------- | ------------------- | ---------------------- | --------------------------------------- |
| [P0-01](../../../Workspace/Tasks/SKETCH-P0-01.md) | Sage 工作区接入     | Tech Lead              | 无                                      |
| [P0-02](../../../Workspace/Tasks/SKETCH-P0-02.md) | 工程基线            | Tech Lead              | 01                                      |
| [P0-03](../../../Workspace/Tasks/SKETCH-P0-03.md) | 场景契约草案        | A                      | 01                                      |
| [P0-04](../../../Workspace/Tasks/SKETCH-P0-04.md) | HTTP 与 WS 契约草案 | Tech Lead（含 F 协议） | 01；03 草案用于 HTTP 场景定义           |
| [P0-05](../../../Workspace/Tasks/SKETCH-P0-05.md) | 契约 v0.1 冻结      | Tech Lead              | 03、04；用户批准                        |
| [P0-06](../../../Workspace/Tasks/SKETCH-P0-06.md) | 编辑核心与规则      | A                      | 02、05                                  |
| [P0-07](../../../Workspace/Tasks/SKETCH-P0-07.md) | S1 Blender 导入首验 | D                      | 05；可运行的 Blender                    |
| [P0-08](../../../Workspace/Tasks/SKETCH-P0-08.md) | 视口与 S2           | B                      | 05；联调需 06 的 Store 接口；验收需集显 |
| [P0-09](../../../Workspace/Tasks/SKETCH-P0-09.md) | S3 离屏分块         | D                      | 05；测试设备                            |
| [P0-10](../../../Workspace/Tasks/SKETCH-P0-10.md) | 身份与场景存取      | E                      | 02、05；可用 PostgreSQL                 |
| [P0-11](../../../Workspace/Tasks/SKETCH-P0-11.md) | 切片与端到端验收    | C                      | 06、08 的视口、10                       |
| [P0-12](../../../Workspace/Tasks/SKETCH-P0-12.md) | Phase 0 整体验收    | Tech Lead              | 05、06–11                               |

## 2026-11-18 开工

先推进 [P0-30 · 影子进格实机课堂](../../../../Workspace/Tasks/SKETCH-P0-30.md)。联调沟通见 [Sketch 交流区](../../../../Workspace/Coordination/Sketch/README.md)。
