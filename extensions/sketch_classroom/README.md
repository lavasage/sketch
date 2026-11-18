# Sketch 课堂 · Blender 扩展

把 Blender 变成光影课的练习场：连本机连接器，执行课堂指令，回传场景读数。
学生只需要在配对框里填一次配对码——未配对时打开 Blender 会自动弹出。

## 装法

1. 拿一个 ZIP：仓库里跑

   ```
   python extensions/sketch_classroom/tools/build_zip.py
   ```

   产物在 `extensions/sketch_classroom/dist/sketch_classroom-0.1.1.zip`。

2. Blender 4.5 → `编辑 > 偏好设置 > 扩展` → 右上角下拉菜单 → 「从磁盘安装」→ 选这个 ZIP。
3. 装完回到同一页，找到「Sketch 课堂」，点启用。
4. 未配对时启动 Blender 会自动弹出配对框，直接填码即可。
   如果关掉了，三个入口都能叫回来：3D 视图顶部菜单栏的「课堂」、3D 视图侧栏（按 `N`）的「课堂」标签页、
   以及 `编辑 > 偏好设置 > 扩展 > Sketch 课堂` 里的偏好面板。

> 注意：用 `--factory-startup` 启动的 Blender 会跳过用户配置，扩展加载不了。
> 正常从开始菜单/桌面图标启动即可。

## 配对

1. 课程网页点「生成配对码」，拿到六位数字，**2 分钟内有效**。
2. 配对框里填进「配对码」，点确定。**连接器地址留空即可**：连接器会把当前地址写进状态目录的
   `endpoint.json`（统一是 `http://127.0.0.1:5188`），扩展据此自动连上。
   端口特殊时才需要在框里手填。
3. 顶部「课堂」菜单显示「状态：已连接」即可。之后网页点「进入关卡」会直接在这里打开练习副本。

面板上还有「立即同步」和「定位主光」两个按钮：前者立刻轮询一次，不必等心跳；
后者在视口里选中主光，用来回答"到底该动哪盏灯"。

## 它做了什么

| 部分          | 说明                                                                            |
| ------------- | ------------------------------------------------------------------------------- |
| `api.py`      | 只用标准库的 HTTP 客户端，环回地址不走系统代理                                  |
| `roles.py`    | 按稳定标签找对象、世界变换、模板身份、练习文档                                  |
| `runner.py`   | 轮询线程（只搬数据）+ 主线程执行指令（唯一碰 `bpy` 的地方）                     |
| `__init__.py` | 偏好、配对/断开/同步/定位四个操作、配对弹窗、顶部「课堂」菜单、侧栏面板、计时器 |

指令只有四种：`open_exercise`、`read_scene`、`select_key_light`、`save_submission`。
每种都回执 `succeeded` 或 `failed`，失败带 `error.code`，连接器据此显示原因。

## 模板标签（稳定 ID）

对象显示名学生会改，唯一可信的是 `.blend` 里的自定义属性：

| 字段                      | 位置 | 值                                                          |
| ------------------------- | ---- | ----------------------------------------------------------- |
| `sketch_template_id`      | 场景 | `light`                                                     |
| `sketch_template_version` | 场景 | `1`                                                         |
| `sketch_role`             | 对象 | `key-light` / `camera-main` / `shape-cube` / `shape-sphere` |

写标签用：

```
blender -b apps/web/public/blender-lessons/light.blend \
  --python extensions/sketch_classroom/tools/tag_template.py
```

标签缺失报 `object_missing`，重复报 `duplicate_role`，模板身份不符报 `template_not_found`。
改了显示名不影响识别——验收里专门有一条（`Key Light` 改成「主光」后仍能回读）。

第一关专用场景由原光影模板和关卡配置生成：

```
blender -b apps/web/public/blender-lessons/light.blend --disable-autoexec --python-exit-code 1 \
  --python extensions/sketch_classroom/tools/build_shadow_tile.py -- \
  apps/web/src/light-unit.levels.json apps/web/public/blender-lessons/light-01-shadow-tile.blend
```

打开练习或点击「定位主光」后，会选中主光并激活 Blender 原生「移动」工具。拖动绿色 Y 箭头，或按 `N` 打开「项目 → 变换 → 位置 Y」，观察立方体的投影。鼠标位于 3D 视口内时，也可使用 `G`、`Y`。扩展加载课堂副本时保护固定物体，并按关卡范围限制主光平移。

## 验收

```
blender -b --python extensions/sketch_classroom/tools/check_acceptance.py -- http://127.0.0.1:47831
```

跑之前先在干净的目录起连接器（验收会配对、建练习、提交，残留状态会挡住下一轮）：

```
node services/local-connector/src/main.ts --port 47831 --data-dir /tmp/accept-data
```

它覆盖 13 项：安装启用、面板注册、短码配对、在线心跳、打开托管副本、
快照与实测一致、定位主光真的选中、改显示名仍可识别、切项目变 `different_project`、
重新打开恢复 `connected`、提交副本落盘可取回。

## 已知边界（最小可用版）

- 只支持 Blender 4.5.x 与 `light` 模板 v1。
- 首关场景包含固定对象保护与目标区域。后续关卡动态载入、角色状态持续推送、改动来源记录及细分命令白名单由 P0-24 继续推进。
- 轮询间隔 1 秒，连接器侧心跳 8 秒判离线。
