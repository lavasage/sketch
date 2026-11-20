# P0-51 目标一 · 画室两关验收

| 关卡         | 正式副本                      | 预期                                                                                 |
| ------------ | ----------------------------- | ------------------------------------------------------------------------------------ |
| 绕静物走一圈 | studio-room-walk-around.blend | 画室有四件石膏基本体，全部锁定。未拍为 0 分，按相隔 78° 的三视角拍摄后过关。         |
| 影子进格     | studio-room-shadow-tile.blend | 红格和黄线铺在衬布台面，主光可移动。起点为 0 分，沿 Y 从 −0.48 移到 0.495 米后过关。 |

原有场景文件和历史练习仍可按 ID 读取。带新模板的课堂包给两关使用新槽，安装后首次开练会创建画室副本。缺少新模板的旧包仍可读取旧模板。

## 后台验证

```powershell
Set-Location E:/Sage/Sandbox/Worktrees/sketch/sketch-p0-local
$run = 'E:/Sage/Sandbox/Verify/P0-51/qa-room-lessons'
$blender = 'E:/Sage/Environment/Sketch/Blender/blender-4.5.16-windows-x64/blender.exe'
New-Item -ItemType Directory -Force "$run/user","$run/data" | Out-Null
$env:BLENDER_USER_RESOURCES = "$run/user"
$env:BLENDER_USER_CONFIG = "$run/user/config"
$env:BLENDER_USER_SCRIPTS = "$run/user/scripts"
$env:BLENDER_USER_EXTENSIONS = "$run/user/extensions"
& $blender -b --factory-startup --offline-mode --disable-autoexec --python-exit-code 1 --python extensions/sketch_classroom/tools/check_room_lessons.py -- --assets apps/web/public/blender-lessons --levels docs/design/levels --out "$run/room-lessons.json"
node docs/design/levels/tools/check-room-lessons.mjs "$run/room-lessons.json"
node docs/design/levels/tools/verify.mjs
node docs/design/levels/tools/score-frame.mjs --self-test
```

连接器用空闲的分配端口启动，连接器状态和 Blender 用户目录分开。新增路由回归应检查旧练习仍可按 ID 读回、新建请求会进入画室，以及不带关卡 ID 的影子进格旧入口复用新版副本。

## Leader 组织真人复核

1. 网页打开「绕静物走一圈」，确认地面、墙、垂布静物台和方体、球体、圆柱、圆锥均可见。先直接检查，再分别从左侧、正面和右侧对准方体和球体各拍一张。首检应为 0 分，三次观察应通过，对照页能打开这三张画面。
2. 网页打开「影子进格」，确认红格在方体前面、黄线在红格外侧。先检查取 0 分，选主光按 `G Y` 移到 Y = 0.495 米再检查。预期投影盖住红格、影尖在黄线前，网页过关并能读回作业图。
