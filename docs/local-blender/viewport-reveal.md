# 独立窗口唤起与检查回图（插件 0.2.28）

2026-11-24 · Dev-Blender。对应团队动态 16:37 共测三项收口与 17:16「最小功能可用性恢复令」。

## 一、为什么窗口唤起放进插件进程

共测现场：点「独立窗口」和「嵌回网页」都看不到能动鼠标的 Blender。

根因在宿主 `SketchViewportHost.exe`：它只在「已经贴过槽、样式被改过」时才回收样式，
**从未嵌合过**的窗口它根本不去找，最小化的窗口它也不会还原——`SW_RESTORE` 那一步压根没做。
插件反过来活在 Blender 进程里，`GetForegroundWindow` 之后的事情一步到位，还能拿到真实
可见性与矩形。所以按 17:16 裁决（内嵌不再是主路径）把「找窗口、还原、置顶、报状态」
放进插件，宿主继续只负责它的本职：像素贴合与无边框（保留，作为非默认路径）。

分成两半：

| 动作 | 谁做 | 文件 |
| --- | --- | --- |
| 像素贴合、无边框、Esc 退出全屏 | 宿主（C#，本轮**未改**） | `tools/viewport-host/SketchViewportHost.cs` |
| 找主窗口、还原显示、恢复标题栏、置顶聚焦、实测可见性 | 插件（Python，本轮新增） | `extensions/sketch_classroom/window_control.py` |

> 宿主 `.cs` 本轮刻意没动：本机编译工具被安全策略拦下（`csc` / `Add-Type` 均被拒），
> 只改源码不重编译会让「源码与随包 exe 不一致」，比不改更危险。等有编译环境时，
> 宿主侧可把同一套语义（detach 时定位窗口、`SW_RESTORE`、置顶、回传可见性）搬回去做冗余。

## 二、插件 ⇄ 连接器：两条新增通道

### 1. 连接器 → 插件：`windowHint`（轮询响应里带）

```json
{ "windowHint": { "revision": 1763981400123, "mode": "detached", "focus": true } }
```

- `revision`：毫秒时间戳，单调；插件只执行更新的那一条，同一条请求不重复抢焦点。
- `mode`：`inline` / `fullscreen` / `detached` / `hidden`。
- `focus`：`detached` 缺省为 `true`（网页老版本不带 focus，也要把窗口叫出来）。

插件侧处理（`runner.Runner._apply_window_hint`）：

| mode | 插件动作 |
| --- | --- |
| `detached` | 找窗口 → 恢复标题栏与边框 → `SW_RESTORE`/`SW_SHOWNORMAL` → 挪回屏幕 → `BringWindowToTop` + `SetForegroundWindow` |
| `inline` / `fullscreen` | 同上，但**不抢前台**；贴槽交给宿主 |
| `hidden` | 不动窗口（停泊由宿主 `SW_HIDE`） |

同一模式重复下发时，只有实测结果说明窗口不可用（被藏、最小化、跑出屏幕）才再动一次——
网页内嵌时每 450ms 重发一次，不能每次都抢一遍焦点。

### 2. 插件 → 连接器：`window`（轮询请求里带）

```json
{ "window": { "hwnd": 459012, "pid": 8123, "visible": true, "minimized": false,
              "foreground": true, "onScreen": true,
              "rect": { "x": 120, "y": 80, "w": 1600, "h": 900 }, "failure": null } }
```

失败码（`failure`，连接器再翻成中文写进 `message`）：

| 码 | 含义 |
| --- | --- |
| `blender_window_missing` | 没找到 Blender 主窗口 |
| `window_minimized` | 还是最小化 |
| `window_hidden` | 被隐藏 |
| `window_offscreen` | 跑到屏幕外（可见面积 < 25%） |
| `focus_denied` | 系统没让抢到前台 |
| `unsupported_platform` | 非 Windows |

## 三、`GET/POST /local-blender/v1/viewport` 的新字段（全部新增，旧字段不变）

```json
{ "state": "connected", "mode": "detached", "docked": false,
  "desktopReady": true, "failure": null,
  "message": "已切到独立窗口，可以直接操作",
  "desktop": { "hwnd": 459012, "visible": true, "minimized": false,
               "foreground": true, "onScreen": true, "rect": {...}, "failure": null },
  "diagnostics": { "hwnd": 0, "hostHwnd": 0, "errorPx": -1, ... } }
```

- `desktopReady`：仅 `detached` 且实测「可见、没最小化、在屏幕内」时为 `true`。
- `docked` 仍是宿主的贴槽结论，语义不变。
- 后台无头时 `desktop.failure = "blender_window_missing"`，`message` 如实说找不到窗口。

## 四、检查回图：改成实机视窗原图

`extensions/sketch_classroom/frame.py` 只剩一个入口 `capture_viewport(path)`：

1. `viewport_area`：`bpy.ops.screen.screenshot_area`，只截当前 3D 视窗那块 area，
   Blender 自己画进离屏缓冲再回读 → 被别的窗口挡住也取得到，视角/构图/色彩都是学生看到的；
2. `viewport_window_crop`：整窗截图再按 area 裁切（缩放比用「截图宽 ÷ 窗口宽」现算，
   125% / 150% 这些分数缩放也不用猜）；
3. `unavailable`：后台无头或两级都失败，不出图，只回 `reason`。

**已删除**：`capture()`、`capture_view()`、`_render_gray()`、`_to_grayscale()`、`LUMA`——
场景相机 OpenGL 渲染与灰度转换这条链整条拿掉了。

检查回执里的 `frame` 新增 `source` / `status` / `reason` / `viewport`；取不到图时不出 `frame`，
改出 `frameState: { status: "unavailable", reason: "headless_no_window" }`，连接器据此记一条
`frame_unavailable` 问题（判分照常），网页可提示「重拍」。

### 连接器侧（`frameView`）

```json
{ "commandId": "…", "url": "…png?image=ready", "frameUrl": "…png?image=frame",
  "available": true, "imageState": "preview", "source": "viewport_area", "status": "ok",
  "width": 1600, "height": 900 }
```

- `frameUrl`：**永远是实机原图**。正式 EEVEE 渲染就绪后会顶替 `url`，但顶不掉 `frameUrl`。
- `available: false` + 无 `frameUrl`：这次没取到图（不报假尺寸、不给死链）。
- 正式作品图（`url` / `renderState`）照旧，作业归档仍用它。

## 五、随包一致性

插件单点 0.2.28：`blender_manifest.toml`、`api.py` 两处源码已改；下载清单
（`app/web/downloads/sketch_classroom-update.json`）与 ZIP 由打包时生成，
`apps/web/` 归 Dev-Web / Leader，本轮不从这里提交。烟测脚本会核「清单版本 + 清单摘要 == ZIP 摘要」。

## 六、复测清单

```bash
# 1) 后台无头核对（22 项）
blender -b --factory-startup --python-exit-code 1 \
  --python extensions/sketch_classroom/tools/check_viewport_capture.py

# 2) 连接器单测（84 项，含视窗唤起与实机截图）
npx vitest run services/local-connector/src

# 3) 参考判分（20 项）
node docs/design/levels/tools/score-studio-room.test.mjs

# 4) 真包烟测（包内 node + 包内连接器）
node services/local-connector/scripts/package-smoke.mjs --package <课堂包根> --port 47839
```

真机必看（后台替不了）：点「独立窗口」1–2 秒内出现带标题栏、可拖动、可点击的 Blender 窗口；
最小化后再点一次能自己回来；检查后「我的画面」与当时视窗一致（换个视角再检查，图跟着变）。
