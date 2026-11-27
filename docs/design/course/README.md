# 课程清单

[课程主线 v2](../course-map.md) 的机读版本，P0-31 交付。前端（P0-32）、静物场景（P0-33）、能力账本（P0-34）与实练（P0-36）都从这里读取。

| 文件                   | 内容                                                                 |
| ---------------------- | -------------------------------------------------------------------- |
| `course.manifest.json` | v3 清单，8 个单元按学、练、得组织。每张讲义包含图版与图说、导读、分节、手记和知识点 ID |
| `course.schema.json`   | 清单的 JSON Schema（draft-07）                                       |
| `skills.json`          | 32 项 Blender 能力：ID、快捷键、菜单路径、工具卡文字、所属单元与分期 |
| `check.mjs`            | 校验讲义与知识树的双向覆盖、图版来源、题图与图注、实练判分项及能力 ID          |

实练配置在 `../levels/`：明暗单元沿用 `light-unit.levels.json`，新单元在 `studio-frame.levels.json`，取景判分参考实现为 `tools/score-frame.mjs`。

```sh
node docs/design/course/check.mjs apps/web/public/blender-lessons/ppt   # 在含课件图的工作树中运行
node docs/design/levels/tools/score-frame.mjs --self-test
```

## 口径

- 能力 ID 沿用 P0-34 探针命名。掌握：在过关的实练中用过；熟练：在三个不同实练中用过。计步按「操作段」：同类信号间隔小于 0.5 秒合并为一步。
- 渲染预览不计入掌握，明暗单元要求材质预览（`shading.material`）。
- 主页素描画到已完成单元中最靠后的作画阶段（`advancesTo`）。
- 取景判分只用相机位姿、焦距和静物包围盒投影，不做渲染比对。包围盒取外接立方体，球体占比略偏大，阈值已按此标定。

## 待授课教师确认

1. 构图单元的三条要点（主次与留白、不空不满、上紧下松）：PPT 第 10 页只有图，文字由课程补写。
2. 构图阈值：主体包围盒约占画框 40%（±6%），四边留白不少于 6%，下边留白比上边多 2% 以上。
3. 走进画室的看图题已由 Sage 确认。第 3 页这幅水果与器皿图按题材判为「静物素描」。
4. 明暗单元看图题的解释沿用第 11 页对丢勒枕头习作的原话。
5. 核对第 8–9 页的透视分类及表述，并确认第 10 页构图术语的适用条件。外部评审的术语建议随教师意见作参考。

## 交给下游

- **P0-33**：构图看图题需要三张统一静物渲染图（`composition-small.jpg`、`composition-fit.jpg`、`composition-full.jpg`）。
- **P0-36**：协议 v0.2 增量，即快照的 `cameras` 段（焦距、传感器宽、画幅比），以及网页「拍一张」读回的视口状态 `views`；把 `score-frame.mjs` 的新判分项并入 `score.mjs` 与 `level-format.schema.json`。
