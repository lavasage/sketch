# P0-53 构图共用画室协议

需要插件 0.2.9。三关共用一个学生副本：`composition-00-place`、`composition-01-how-big`、`composition-02-where`。对每关用原有 `POST /attempts`（`templateId: "light"`）开练，返回相同的 `attemptId`，并回显所请求的 `lessonId`。带 `lessonId` 的 `GET /status` 也按关卡回显。在任一关明确重开会给整个构图单元新建空台面，旧作业仍可读取。

向 `POST /attempts/:id/commands` 发构图指令时带当前 `lessonId`。到另一关时先发 `open_exercise` 并等成功，即使 Blender 已经打开这个文件。插件保留静物，恢复各关上次设置过的镜头。摆静物与「主体多大」固定机位和朝向，「放在哪里」固定机位和 46 mm 焦距。

```json
{
  "commandId": "5fc4bb0b-ffcf-49c1-8d17-7e7c7227700f",
  "type": "read_scene",
  "lessonId": "composition-02-where",
  "intentId": ["left", "top-loose"]
}
```

- 「主体多大」使用 `"intentId": "open"` 等字符串，「放在哪里」用左右、上下两组 ID 按顺序传入。预读时可省略意图，有意图要求的关卡须重新检查后再归档。
- 「摆静物」的 `read_scene` 可带 `"goalGhost": { "roles": ["subject-cube"] }`，指定物体显示半透明轮廓。空列表关闭，省略则保持。轮廓只在视口显示，移动目标和调整大小都到位后变绿。
- 成功指令视图回显 `lessonId` 与可选的 `intentId`。归档继续向 `POST /attempts/:id/homework` 传检查的 `commandId`。连接器从检查记录读取关卡与意图，作业响应也回显 `intentId`。意图与检查结果一起跨刷新保存。
- 判分调用 `scoreLevel(level, snapshot, { initialSnapshot, intentId })`。摆放步骤调用 `checkSetup(level.setup, snapshot, { roles, fields })`。未传 `fields` 时检查角色的全部参数。
- [构图机读样例](examples-composition-room.json)取自 QA 的布局、三种焦距及两组位置意图回读。所有案例共用 `initial` 作为初始快照。

## QA 后台验证

```powershell
Set-Location E:/Sage/Sandbox/Worktrees/sketch/sketch-p0-local
$run = 'E:/Sage/Sandbox/Verify/P0-53/qa-shared'
$blender = 'E:/Sage/Environment/Sketch/Blender/blender-4.5.16-windows-x64/blender.exe'
New-Item -ItemType Directory -Force "$run/user","$run/data" | Out-Null
$env:BLENDER_USER_RESOURCES = "$run/user"
$env:BLENDER_USER_CONFIG = "$run/user/config"
$env:BLENDER_USER_SCRIPTS = "$run/user/scripts"
$env:BLENDER_USER_EXTENSIONS = "$run/user/extensions"
& $blender -b --factory-startup --offline-mode --disable-autoexec --python-exit-code 1 --python extensions/sketch_classroom/tools/check_composition_room.py -- apps/web/public/blender-lessons/studio-room-composition.blend "$run/composition.json"
node docs/design/levels/tools/check-composition-room.mjs "$run/composition.json"
node --test docs/design/levels/tools/score-studio-room.test.mjs
```

连接器回归另用空闲验证端口与独立临时目录，确认共用 `attemptId`、错误关卡归档被拒，以及换浏览器后读回同一条意图。

## QA 的真人复核

1. 清洁课堂状态打开「摆静物」，打开方体轮廓，按参数放好方体与球体。关闭辅助轮廓后应消失；作业画面里看不到辅助线。
2. 进「主体多大」，选「空旷」，把焦距调到约 42 mm 后检查。另切换「适中」约 76.4 mm、「饱满」约 95 mm。预期都只能按所选意图过关。记录相同的 `attemptId`。
3. 进「放在哪里」，机位和学生静物仍在，焦距应为 46 mm。选「偏左」「上松下紧」，转相机再检查并归档。方向建议与所选目标匹配。刷新或换浏览器后，「比」仍显示归档时意图。
4. 同一检查尝试归到另一关应被拒绝。明确重开构图后有新 `attemptId` 和空台面，旧作业图仍能打开。
