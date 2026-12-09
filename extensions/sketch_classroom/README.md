# Sketch 课堂 · Blender 扩展

把 Blender 接入 01–08 单元的本机实练：连本机连接器，执行课堂指令，回传场景读数。

学生的动作只有两个：从课堂点「启动并连接 Blender」（这一扇自动接上），
或者在已经开着的窗口里点「课堂 → 接入此窗口」。地址来自本机登记，不用抄配对码。

## 装法

1. 学生请使用离线包 `extension` 目录中的 ZIP。开发者可在仓库中运行

   ```
   python extensions/sketch_classroom/tools/build_zip.py
   ```

   产物在 `extensions/sketch_classroom/dist/sketch_classroom-<插件版本>.zip`。
   要同时更新课堂包里的下载件，加 `--update <课堂包>/downloads`：
   会写出 `sketch_classroom.zip` 与 `sketch_classroom-update.json`（版本 + sha256）。

2. Blender 4.5 → `编辑 > 偏好设置 > 扩展` → 右上角下拉菜单 → 「从磁盘安装」→ 选这个 ZIP。
3. 装完回到同一页，找到「Sketch 课堂」，点启用。
4. 从课堂启动的窗口会自己兑换一次性码，不用填任何东西；桌面上直接打开的窗口点
   「课堂 → 接入此窗口」即可。叫回入口有三处：3D 视图顶部菜单栏的「课堂」、3D 视图侧栏（按 `N`）
   的「课堂」标签页、以及 `编辑 > 偏好设置 > 扩展 > Sketch 课堂` 里的偏好面板。

> 注意：用 `--factory-startup` 启动的 Blender 会跳过用户配置，扩展加载不了。
> 正常从开始菜单/桌面图标启动即可。

## 接入课堂

1. **地址不用填。** 连接器启动时把地址写进本机登记 `%LOCALAPPDATA%\Sketch\classroom.json`，
   插件只读自己 profile 那一份（开发与 QA 用 `SKETCH_CLASSROOM_PROFILE` 换文件名）。
2. 从课堂「启动并连接 Blender」拉起的窗口，靠启动时给的一次性码自己接上，2 分钟内有效、只兑一次。
3. 桌面上已经开着的窗口，点侧栏或顶部菜单的「接入此窗口」。若另一扇窗口正在上课，面板会问
   「确认换到本窗口？」——换窗不关闭原窗口、不动它的未保存内容，只把课堂指令改发到这里。
4. 顶部「课堂」菜单显示「状态：已连接」即可。之后网页点「进入关卡」会直接在这里打开练习副本。

面板上还有「立即同步」和「定位主光」两个按钮：前者立刻轮询一次，不必等心跳；
后者在视口里选中主光，用来回答"到底该动哪盏灯"。

## 课堂内更新

课堂包在 `downloads/` 里带一份更新清单与固定 ZIP。面板上「检查更新」读清单，
版本更大、摘要一致、包里的 `blender_manifest.toml` 版本对得上，才允许「安装更新」。
装完提示保存工程、从课堂重新启动 Blender——插件不会被热替换。没有从课堂启动（缺
`SKETCH_CLASSROOM_UPDATE_DIR`）时不提供更新。

## 它做了什么

| 部分          | 说明                                                                                 |
| ------------- | ------------------------------------------------------------------------------------ |
| `api.py`      | 只用标准库的 HTTP 客户端，环回地址不走系统代理                                       |
| `roles.py`    | 按稳定标签找对象、世界变换、模板身份、练习文档                                       |
| `runner.py`   | 轮询线程（只搬数据）+ 主线程执行指令（唯一碰 `bpy` 的地方）                          |
| `updates.py`  | 随包更新：清单、摘要、包内清单三层校验，只认课堂提供的那一份                         |
| `__init__.py` | 偏好、接入/配对/断开/同步/定位/检查更新/安装更新、顶部「课堂」菜单、侧栏面板、计时器 |

课堂指令包括打开练习、读取场景、截取当前视口和保存提交等操作。
每种都回执 `succeeded` 或 `failed`，失败带 `error.code`，连接器据此显示原因。

## 模板标签（稳定 ID）

对象显示名学生会改，唯一可信的是 `.blend` 里的自定义属性：

| 字段                      | 位置 | 值                                                          |
| ------------------------- | ---- | ----------------------------------------------------------- |
| `sketch_template_id`      | 场景 | `light`                                                     |
| `sketch_template_version` | 场景 | `1`                                                         |
| `sketch_role`             | 对象 | `key-light` / `camera-main` / `shape-cube` / `shape-sphere` |

标签缺失报 `object_missing`，重复报 `duplicate_role`，模板身份不符报 `template_not_found`。对象改名后仍按标签识别。

打开练习或点击「定位主光」后，会选中主光并激活 Blender 原生「移动」工具。拖动绿色 Y 箭头，或按 `N` 打开「项目 → 变换 → 位置 Y」，观察立方体的投影。鼠标位于 3D 视口内时，也可使用 `G`、`Y`。扩展加载课堂副本时保护固定物体，并按关卡范围限制主光平移。

## 验证

```sh
python -m unittest discover -s extensions/sketch_classroom/tests
```

使用 [离线包烟测](../../services/local-connector/scripts/package-smoke.mjs) 核对随包关卡、模板加载及插件下载清单。隔离参数与真人复核步骤见 [画室模板验证](../../docs/local-blender/studio-room-qa.md)。插件支持 Blender 4.5.x。
