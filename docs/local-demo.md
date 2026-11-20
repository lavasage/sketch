# 本地网页测试版

环境为 Node.js 24、pnpm 11.25.0、PostgreSQL 18.7 和系统 Chrome。数据库启动及凭据配置见 Sage Environment/Sketch/README.md，开发数据库为 sketch，集成测试使用独立的 sketch_test。

在此工作树的根目录打开 PowerShell，确保环境可调用 pnpm。下面使用 pgpass.conf 中的凭据。

```powershell
$env:PATH = 'E:\Sage\Sandbox\bin;' + $env:PATH
$env:DATABASE_URL = 'postgres://sketch@127.0.0.1:55432/sketch'
$env:SKETCH_ENABLE_MOCK_SSO = '1'
pnpm.cmd install --frozen-lockfile
pnpm.cmd dev
```

打开 [工作室](http://127.0.0.1:5173/)，进入工作室，依次添加方体、球体和圆柱。选中圆柱，在「位置」下调整横向数字并按 Enter，使用撤销与重做。出现「已保存」后刷新，构成清单和最终变换应恢复。页面 URL 中的 scene 参数标识保存在 PostgreSQL 的作品。

## Blender 素描课离线演示

从现有工作室首页或编辑器工具栏选择「Blender 素描课」，依次体验体积、透视、光影、材质。每课用《素描》课件原图引导观察，再用实际 Blender 界面和练习工程验证。网页课程和下载使用工作树内资源，无需联网、登录、PostgreSQL 或 API。

已安装本地工程依赖时，从工作树根目录启动这一个进程即可：

```powershell
$env:PATH = 'E:\Sage\Sandbox\bin;' + $env:PATH
$env:SKETCH_WEB_PORT = '5188'
$env:SKETCH_CONNECTOR_EMBED = '1'
$env:BLENDER_EXE = 'E:\Sage\Environment\Sketch\Blender\blender-4.5.16-windows-x64\blender.exe'
pnpm.cmd --filter @sketch/web dev
```

打开 [Blender 素描课](http://127.0.0.1:5188/blender)。设了 `SKETCH_CONNECTOR_EMBED=1` 时，本机连接器直接挂在这个开发服务器里——**页面与本机接口同一个端口、同一个来源**，不用另开终端、不用再记第二个端口，也没有反代改写来源那一层。启动成功时终端会多打一行：

```
[sketch] 本机连接器已并入开发服务器：http://127.0.0.1:5188/blender
```

练习副本由连接器创建并交给本机 Blender 打开，网页不接触文件系统路径。连接器会把当前地址写进状态目录的 `endpoint.json`，扩展配对框留空时据此自动连上，学生只需要填六位数字。

不设 `SKETCH_CONNECTOR_EMBED` 时退回反代：网页把 `/local-blender` 反代到 `SKETCH_CONNECTOR_ORIGIN`（默认 `127.0.0.1:5188`）。演示机默认端口已被网页自己占着，所以这条路要给连接器另换一个端口，并把反代目标指过去：

```powershell
$env:PATH = 'E:\Sage\Sandbox\bin;' + $env:PATH
$env:BLENDER_EXE = 'E:\Sage\Environment\Sketch\Blender\blender-4.5.16-windows-x64\blender.exe'
$env:SKETCH_CONNECTOR_ORIGIN = 'http://127.0.0.1:5199'
node services/local-connector/src/main.ts --port 5199
```

首次使用有两种顺序，效果相同：

- **一键（推荐）**：网页点「进入关卡」。连接器会启动 Blender 并把「打开练习」排在队里；Blender 弹出配对框后填入网页生成的六位数字（120 秒内有效），配对成功后练习自动打开，网页随即转为已连接。
- **先开 Blender**：自行启动 Blender，在弹出的配对框或顶部「课堂」菜单里配对，再回网页点「进入关卡」。

注意不要用 `--factory-startup` 启动 Blender，它会跳过用户配置，课堂扩展不会加载。也可下载 `.blend` 文件后自行打开，但那样没有配对、判分和回读。默认使用 Sage 环境里的 Blender 4.5.16，装在别处时设置 `BLENDER_EXE`。

构建后可使用 Vite 预览同一网页。静态构建包含四份练习供下载；本机 Blender 的启动与配对仍由连接器负责，Vite 只把 `/local-blender` 反代过去。

```powershell
pnpm.cmd --filter @sketch/web build
pnpm.cmd --filter @sketch/web exec vite preview --host 127.0.0.1 --port 5189 --strictPort
```

打开 [构建版课程](http://127.0.0.1:5189/blender)。

## 一条命令复验

设置独立测试库后，命令安装冻结依赖、运行全仓检查，再以 Playwright 自动启动测试 API 和网页并执行端到端用例。测试服务使用回环端口 4400／4517，结束后自动关闭。

```powershell
$env:SKETCH_TEST_DATABASE_URL = 'postgres://sketch@127.0.0.1:55432/sketch_test'
$env:SKETCH_BROWSER_CHANNEL = 'chrome'
pnpm.cmd verify:local
```

本地联调包含视口，供测试使用。Phase 0 正式发布的视口合入仍以集显 1080p、200 形体与 3 盏阴影灯达到 30 fps 为门槛。真实宿主登录与 iframe 通信已留接口，当前用本地模拟身份。
