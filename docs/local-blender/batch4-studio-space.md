# 认一认与空间实练

插件 0.2.25，关卡配置 [batch4.levels.json](../design/levels/batch4.levels.json)。网页先发送 `open_exercise` 并等回执，再用 `read_scene` 检查。通过 `attempt.practiceSource` 判断起点：`preset` 是示范起点，`composition` 和 `previous-lesson` 都是学生作品。

## 认一认

`studio-02-identify` 使用走进画室的预置台面。方体、球体、圆柱、圆锥可点选，变换仍锁定。新快照可带以下证据，旧快照沿用原有名字提示。

```json
{
  "studioObservation": {
    "objects": [
      { "role": "shape-cube", "name": "方体" },
      { "role": "shape-sphere", "name": "球体" },
      { "role": "shape-cylinder", "name": "圆柱" },
      { "role": "shape-cone", "name": "圆锥" }
    ],
    "selectedRole": "shape-cube"
  },
  "viewportCardinal": "front"
}
```

`selectedRole` 为 null 表示当前活动选区中没有预置静物。每次检查只报告当次选中对象。前、右、顶对应小键盘 1、3、7；反方向和斜视返回 `other`。

## 空间

`front`、`middle`、`back` 贯穿五关。空间关可用素材库桌面静物占据层位。跨关取上一关最近一份已通过的整关作业及同次场景检查点。尚无检查点时新开练用预置起点。原已创建副本继续恢复自己的进度，需要换起点时显式重开。

景深用 `cameras["camera-main"].dof` 中的 `enabled`、`focus` 和 `aperture`。交成图用 `aspect` 与 `cameraAlignDeg`，相机可移动和旋转，F12 渲染存图沿用 Blender 原生流程。

## 最小复测

- 走进画室进入「认一认」，依次点选四件静物。核对名称、角色以及没有选中时的 null，确认不能改变静物的变换。分别看前、右、顶，再切到后、左、斜视，核对返回朝向。
- 摆三层用一到两件素材库静物进入三层角色，连查两次。归档整关通过，再做一条更晚的单步或失败作业，进入遮挡仍应使用整关检查那一版。确认移动后的前景、焦点与光圈能逐关带入，原作业仍可按原编号读取。
- 在「交成图」先偏开相机验证对齐项失败，再对齐当前视角并分别按 16:9 与 9:16 过关。确认正式回图画幅与本次选择一致。直接跳讲、重开与刷新各验一次。
