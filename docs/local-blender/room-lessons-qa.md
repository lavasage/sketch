# P0-51 目标一 · 画室两关验收

| 关卡         | 正式副本                      | 预期                                                                                 |
| ------------ | ----------------------------- | ------------------------------------------------------------------------------------ |
| 绕静物走一圈 | studio-room-walk-around.blend | 画室有四件石膏基本体，全部锁定。未拍为 0 分，按相隔 78° 的三视角拍摄后过关。         |
| 影子进格     | studio-room-shadow-tile.blend | 红格和黄线铺在衬布台面，主光可移动。起点为 0 分，沿 Y 从 −0.48 移到 0.495 米后过关。 |

插件 0.2.12 安装后，第一次进入「影子进格」时优先接最近一份已通过的构图作业。构图检查将入框静物连同网格封存，光影用这一版作品，红格、黄线和主光起点按方体的台面位置平移。快照的可选 `shadowOffset` 记录这段平移，原档案照常读回。直接跳讲或旧副本缺少可匹配的静物时，用预置方体和球体。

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

后台脚本同时验证承接三件学生静物。它会起真实 Blender 封存构图检查，向光影导入、对照网格尺寸和摆位，再移动主光到原参考解加 `shadowOffset` 的位置检查。重新打开后应保留灯位，每件静物只出现一次。连接器回归用例「构图共享副本，意图和成图能归档，光影沿用过关作品」验证有无构图作业时的开练、归档与检查点锁定。

## Leader 组织真人复核

1. 网页打开「绕静物走一圈」，确认地面、墙、垂布静物台和方体、球体、圆柱、圆锥均可见。先直接检查，再分别从左侧、正面和右侧对准方体和球体各拍一张。首检应为 0 分，三次观察应通过，对照页能打开这三张画面。
2. 网页打开「影子进格」，确认红格在方体前面、黄线在红格外侧。先检查取 0 分，选主光按 `G Y` 移到 Y = 0.495 米再检查。预期投影盖住红格、影尖在黄线前，网页过关并能读回作业图。
3. 从「摆静物」开始，给方体和球改名，添加一件完整入框的第三物体，检查通过并确认「我的作业」已归档。保存当前文件以便离开，进「影子进格」。应看到学生命名的三件静物、位置和尺寸一致，并能移动主光过关。关闭后重开光影，确认灯位保留，没有复制出第二套静物。返回构图，确认光影中的灯位改动没有改写原作业。

## 承接的成对机读样例（v0.3）

`docs/local-blender/carry-samples-v0.3.json` 是承接的输入／期望对，五条覆盖真实尺寸、第三件静物、非零位移、错源、旧档：

```sh
# 判分口径：同一份非零位移快照同时跑参考判分与网页判分
node docs/design/levels/tools/check-carry-samples.mjs --out carry-scoring-parity.json
```

`verdict: same` 才算网页与参考同一口径。连接器层的「错源／旧档」由 `compositionSeed` 的规则决定：过关作业不是构图关、或不是共享副本时不带 `compositionSource`；检查点缺失但个人副本还在时退回个人副本（`composition-source.blend`），交由插件核对物体后决定是否沿用。

注意回归脚本的两个前提（踩过）：画室副本必须在连接器启动**之前**写进模板目录（它启动时扫一次）；测试时钟被推快过之后要先补一次扩展心跳，否则选定窗口按 8 秒口径已经掉线。

### 素材的指定视角取证（结构单元）

内腔、书脊这类特征只在特定方向看得见，判分读数以外的证据用固定三视角出图：

```sh
blender --background --python extensions/sketch_classroom/tools/render_asset_views.py -- \
  --assets extensions/sketch_classroom/still-life-assets --out <输出目录> \
  [--only pottery-jar,book]
```

三个视角固定为 `front`（-Y 正视，看整体比例与书脊朝向）、`side`（+X，看书脊倒角与罐口收边）、`three-quarter`（-Y+X 略俯，看陶罐内腔与口沿厚度），每张 800×800。素材本身不带灯，脚本补一盏太阳光与中性环境，只求形体清楚；只读素材、不保存原文件。QA 归档时把图与检查编号一起存，别只留读数。
