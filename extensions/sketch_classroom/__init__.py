"""Sketch 课堂扩展：把 Blender 变成光影课的练习场。

本文件只放 UI 与生命周期：配对、面板、计时器。
轮询线程与指令执行在 runner，场景读写在 roles，HTTP 在 api。
"""

import json
import os
from pathlib import Path
import re
from queue import Empty, SimpleQueue
from threading import Thread
import traceback
import uuid

import bpy
from bpy.app.handlers import persistent

from . import practice_ui
from . import api, classroom_view, goal_ghost, guide_hud, guides_overlay, perspective_model, roles, runner, still_life, updates

# 版本号唯一来源是 `api.ADDON_VERSION`，`blender_manifest.toml` 与它保持一致。
ADDON_VERSION = api.ADDON_VERSION

bl_info = {
    "name": "Sketch 课堂",
    "author": "Sheencity",
    "version": tuple(int(part) for part in ADDON_VERSION.split(".")),
    "blender": (4, 5, 0),
    "location": "3D 视图 > 侧栏 > 课堂",
    "description": "连通本机 Sketch 连接器，执行课堂指令并回传场景读数。",
    "category": "Education",
}

_TIMER_INTERVAL = 0.25
_update_message = ""
_update_ready = False
_update_events = SimpleQueue()
_update_attempts = set()
_update_running = False
# 「接入此窗口」被拒时记住当前选定摘要，确认对话框要把它念给学生听。
_attach_conflict = ""


def _prefs(context=None):
    context = context or bpy.context
    addon = context.preferences.addons.get(__package__)
    return addon.preferences if addon else None


def _version_string():
    return "%d.%d.%d" % tuple(bpy.app.version[:3])


_LOOPBACK = r"^http://(127\.0\.0\.1|localhost):\d+$"


def _registry_profile():
    """这扇窗口属于哪个 profile：学生默认 `student`，开发与 QA 用环境变量另起名字。"""
    profile = (os.environ.get("SKETCH_CLASSROOM_PROFILE") or "student").strip().lower()
    return profile if re.fullmatch(r"[a-z0-9][a-z0-9-]{0,31}", profile) else "student"


def _registry_path():
    """本机课堂登记文件（协议第 9.1 节）。

    只读**自己 profile** 那一份：学生是 `classroom.json`，开发与 QA 各占一个文件名。
    这样自动测试与命令行试产就算在同一台机器上跑，也不会读到、更不会写坏学生的登记。
    隔离试产可以用 `SKETCH_CLASSROOM_REGISTRY_DIR` 把目录也换掉。
    """
    profile = _registry_profile()
    name = "classroom.json" if profile == "student" else "classroom-%s.json" % profile
    folder = (os.environ.get("SKETCH_CLASSROOM_REGISTRY_DIR") or "").strip()
    if folder:
        return Path(folder) / name
    local = os.environ.get("LOCALAPPDATA")
    if not local:
        return None
    return Path(local) / "Sketch" / name


def _read_base_url(path):
    if path is None:
        return ""
    try:
        with open(path, encoding="utf-8") as handle:
            data = json.load(handle)
    except (OSError, ValueError):
        return ""
    address = str(data.get("baseUrl") or "").strip()
    return address if re.match(_LOOPBACK, address) else ""


def _classroom_base_url():
    """从本机登记读取课堂地址。"""
    return _read_base_url(_registry_path())


def _announced_base_url():
    """地址发现：本机登记优先，再退回旧连接器写在状态目录里的 endpoint.json。

    地址只有一个（打包版默认 47821），学生不该被要求记住它。
    两处都读不到才交给手填。
    """
    registered = _classroom_base_url()
    if registered:
        return registered
    local = os.environ.get("LOCALAPPDATA")
    if not local:
        return ""
    return _read_base_url(Path(local) / "Sketch" / "BlenderClassroom" / "endpoint.json")


def _ensure_instance_id(prefs):
    if not prefs.instance_id:
        prefs.instance_id = str(uuid.uuid4())
    return prefs.instance_id


def _sync_runner(prefs):
    """把偏好里的连接参数同步给轮询线程，必要时起线程。"""
    if prefs is None:
        return
    changed = _runner.configure(prefs.base_url, prefs.access_token, prefs.instance_id)
    if prefs.access_token and (changed or not _runner.running):
        _runner.start()
    elif changed and not prefs.access_token:
        _runner.stop()


# --------------------------------------------------------------------- 计时器


def _tick():
    try:
        prefs = _prefs()
        _sync_runner(prefs)
        if _runner.token:
            _runner.pump()
            if prefs is not None and _runner.last_error:
                prefs.last_error = _runner.last_error
    except Exception:
        traceback.print_exc()
    return _TIMER_INTERVAL


def _start_timer():
    if not bpy.app.timers.is_registered(_tick):
        bpy.app.timers.register(_tick, first_interval=0.5, persistent=True)


def _stop_timer():
    if bpy.app.timers.is_registered(_tick):
        bpy.app.timers.unregister(_tick)


# --------------------------------------------------------------------- 偏好


class SKETCH_AddonPreferences(bpy.types.AddonPreferences):
    bl_idname = __package__

    base_url: bpy.props.StringProperty(
        name="连接器地址",
        default="",
        description="留空则用课程网页所在地址；连接器会把当前地址写进状态目录",
    )
    pairing_code: bpy.props.StringProperty(
        name="配对码",
        default="",
        maxlen=6,
        description="课程网页「生成配对码」后得到的六位数字",
    )
    access_token: bpy.props.StringProperty(name="配对凭据", default="", options={"HIDDEN"})
    instance_id: bpy.props.StringProperty(name="实例标识", default="", options={"HIDDEN"})
    last_error: bpy.props.StringProperty(name="最近错误", default="", options={"HIDDEN"})

    def draw(self, context):
        layout = self.layout
        layout.prop(self, "base_url")
        row = layout.row(align=True)
        row.prop(self, "pairing_code")
        row.operator("sketch.pair", text="配对")
        if self.access_token:
            layout.operator("sketch.unpair", text="断开配对")
        if self.last_error:
            layout.label(text=self.last_error, icon="ERROR")


# --------------------------------------------------------------------- 操作


def _pair_with(prefs, base_url, code):
    """把连接器地址与配对码交给本机连接器，成功则落地凭据。

    单独抽出来是因为面板、「配对」按钮和自动弹出的对话框走同一条路，
    不希望在三个地方各写一遍错误处理。
    """
    code = (code or "").strip()
    if not re.fullmatch(r"\d{6}", code):
        return False, "配对码是六位数字，请在网页上重新生成。"
    address = (base_url or "").strip() or prefs.base_url or _announced_base_url()
    if not address:
        return False, "没找到本机连接器地址。请在浏览器打开课程网页后再配对，或手工填写地址。"
    if not re.match(r"^https?://", address):
        return False, "连接器地址要以 http:// 开头。"
    instance_id = _ensure_instance_id(prefs)
    try:
        result = api.pair(address, code, instance_id, _version_string())
    except api.ApiError as exc:
        prefs.last_error = str(exc)
        return False, str(exc)
    prefs.base_url = address
    prefs.access_token = result.get("accessToken", "")
    prefs.pairing_code = ""
    prefs.last_error = ""
    _sync_runner(prefs)
    return True, "配对成功，课堂已连接。"


_startup_pair_queue = SimpleQueue()


def _finish_startup_pair():
    try:
        ok, address, token, message = _startup_pair_queue.get_nowait()
    except Empty:
        return 0.2
    prefs = _prefs()
    if prefs is not None:
        if ok:
            prefs.base_url = address
            prefs.access_token = token
            prefs.pairing_code = ""
            prefs.last_error = ""
            _sync_runner(prefs)
        else:
            prefs.last_error = message
    classroom_view.redraw()
    return None


def _connect_from_classroom():
    """课堂启动 Blender 时异步兑换一次性配对码，避免在启动 0.25s 阻塞主线程或调用 save_userpref 引发闪退。"""
    code = os.environ.pop("SKETCH_CLASSROOM_STARTUP_CODE", "").strip()
    address = os.environ.pop("SKETCH_CLASSROOM_CONNECTOR", "").strip()
    if not re.match(_LOOPBACK, address):
        address = _announced_base_url()
    prefs = _prefs()
    if prefs is None:
        return None
    if not code:
        if address and not prefs.base_url:
            prefs.base_url = address
        return None
    if not re.fullmatch(r"\d{6}", code) or not address or not re.match(r"^https?://", address):
        prefs.last_error = "启动配对参数无效，请在侧栏点「接入此窗口」。"
        return None
    instance_id = _ensure_instance_id(prefs)
    version = _version_string()

    def worker():
        try:
            result = api.pair(address, code, instance_id, version)
            _startup_pair_queue.put((True, address, result.get("accessToken", ""), "配对成功"))
        except api.ApiError as exc:
            _startup_pair_queue.put((False, address, "", str(exc)))
        except Exception as exc:
            _startup_pair_queue.put((False, address, "", f"启动配对异常：{exc}"))

    Thread(target=worker, name="sketch-classroom-startup-pair", daemon=True).start()
    bpy.app.timers.register(_finish_startup_pair, first_interval=0.2, persistent=True)
    return None


def _attach_window(prefs, address=None, confirm=False):
    """「接入此窗口」（协议第 9.3 节）：不输入地址、不输入配对码。

    返回 `(成功, 说明, 是否需要确认)`。需要确认说明另一扇窗口正在用课堂，
    面板要问一句再带 `confirm` 重发——换窗只换归属，不关窗口、不动未保存内容。
    """
    address = (address or "").strip() or prefs.base_url or _announced_base_url()
    if not address:
        return False, "没找到本机课堂。请先启动课堂，再点「接入此窗口」。", False
    if not re.match(r"^https?://", address):
        return False, "连接器地址要以 http:// 开头。", False
    instance_id = _ensure_instance_id(prefs)
    try:
        document = {"path": bpy.data.filepath or None, "template": roles.template_document()}
        result = api.attach(address, instance_id, document, _version_string(), confirm)
    except api.ApiError as exc:
        if exc.code == "extension_outdated":
            _install_update(address, automatic=True)
        if exc.code == "selection_in_use":
            return False, str(exc), True
        if exc.code == "invalid_request" and "extensionSession" in str(exc):
            return False, "本机课堂版本太旧，请更新课堂包后再接入。", False
        prefs.last_error = str(exc)
        return False, str(exc), False
    prefs.base_url = address
    prefs.access_token = result.get("accessToken", "")
    prefs.last_error = ""
    _runner.superseded = False
    _sync_runner(prefs)
    _install_update(address, automatic=True)
    return True, "已接入此窗口，课堂现在用这一扇。", False


class SKETCH_OT_check_update(bpy.types.Operator):
    bl_idname = "sketch.check_update"
    bl_label = "检查更新"
    bl_description = "读课堂随附目录的清单，看有没有更新的插件"

    def execute(self, context):
        global _update_message, _update_ready
        try:
            update = updates.available(ADDON_VERSION, _update_address())
            _update_ready = update is not None
            _update_message = (
                "课堂提供 v%s" % update.version if update else "当前已是课堂提供的最新版本。"
            )
        except updates.UpdateError as exc:
            _update_ready = False
            _update_message = str(exc)
        except (OSError, ValueError):
            _update_ready = False
            _update_message = "暂时无法读取课堂更新，请从课堂网页重新启动或检查完整课堂包。"
        classroom_view.redraw()
        self.report({"INFO"}, _update_message)
        return {"FINISHED"}


def _update_address():
    prefs = _prefs()
    return (prefs.base_url if prefs else "") or _announced_base_url()


def _finish_update():
    global _update_message, _update_ready, _update_running
    try:
        message, installed = _update_events.get_nowait()
    except Empty:
        return 0.25
    _update_running = False
    if message:
        _update_message = message
        if installed:
            _update_ready = False
        classroom_view.redraw()
    return None


def _install_update(address=None, automatic=False):
    """在后台下载、校验、安装，由主线程刷新面板提示。"""
    global _update_running
    address = address or _update_address()
    if _update_running or (automatic and address in _update_attempts):
        return
    if automatic:
        _update_attempts.add(address)
    executable = bpy.app.binary_path
    manifest_path = Path(__file__).with_name("blender_manifest.toml")
    _update_running = True

    def run():
        message, installed = "", False
        try:
            update = updates.install_available(executable, manifest_path, ADDON_VERSION, address)
            if update is not None:
                installed = True
                message = "已自动安装新版 v%s。保存工程后重启 Blender，或点网页「启动并连接 Blender」即可生效。" % update.version
            elif not automatic:
                message = "当前已是课堂提供的最新版本。"
        except updates.UpdateError as exc:
            message = str(exc)
        except Exception:
            message = "更新课堂插件未能完成，请保存工程并关闭多余 Blender 窗口后，从课堂网页重新启动 Blender。"
        finally:
            _update_events.put((message, installed))

    Thread(target=run, name="sketch-classroom-update", daemon=True).start()
    bpy.app.timers.register(_finish_update, first_interval=0.25, persistent=True)


_runner = runner.Runner(on_update=lambda address: _install_update(address, automatic=True))


class SKETCH_OT_install_update(bpy.types.Operator):
    bl_idname = "sketch.install_update"
    bl_label = "安装更新"
    bl_description = "用课堂随附的插件包更新，装完保存工程并重新从课堂启动"

    def execute(self, context):
        _install_update()
        return {"FINISHED"}


def _report_result(operator, ok, message):
    operator.report({"INFO"} if ok else {"ERROR"}, message)
    return {"FINISHED"} if ok else {"CANCELLED"}


class SKETCH_OT_attach_window(bpy.types.Operator):
    """把当前这扇 Blender 接入课堂。

    地址来自本机登记（第 9.1 节），学生不输入地址、也不需要配对码；
    点了就是一次明确的选择，接入即选定。另一扇窗口正在用时先问一句。
    """

    bl_idname = "sketch.attach_window"
    bl_label = "接入此窗口"
    bl_description = "让课堂改用当前这扇 Blender 窗口，不关闭、不影响别的窗口"

    confirm: bpy.props.BoolProperty(name="确认换到本窗口", default=False)

    def invoke(self, context, event):
        prefs = _prefs(context)
        if prefs is None:
            return _report_result(self, False, "读不到扩展偏好设置。")
        ok, message, need_confirm = _attach_window(prefs)
        if ok or not need_confirm:
            return _report_result(self, ok, message)
        global _attach_conflict
        _attach_conflict = message
        context.window_manager.invoke_props_dialog(self, width=460)
        return {"RUNNING_MODAL"}

    def draw(self, context):
        column = self.layout.column()
        column.label(text="另一扇 Blender 正在使用课堂。", icon="ERROR")
        if _attach_conflict:
            column.label(text=_attach_conflict)
        box = self.layout.box()
        box.label(text="换到本窗口后：原窗口保留，未保存的内容不受影响，")
        box.label(text="只是不再接收课堂指令。")
        self.layout.prop(self, "confirm", text="确认换到本窗口")

    def execute(self, context):
        if not self.confirm:
            self.report({"INFO"}, "已取消换窗。")
            return {"CANCELLED"}
        prefs = _prefs(context)
        if prefs is None:
            return _report_result(self, False, "读不到扩展偏好设置。")
        ok, message, _ = _attach_window(prefs, confirm=True)
        return _report_result(self, ok, message)


class SKETCH_OT_pair(bpy.types.Operator):
    bl_idname = "sketch.pair"
    bl_label = "配对"
    bl_description = "用课程网页生成的六位短码配对这台 Blender"

    def execute(self, context):
        return _pair_operator(self, context)


def _pair_operator(operator, context, *, dialog=False):
    prefs = _prefs(context)
    if prefs is None:
        return _report_result(operator, False, "读不到扩展偏好设置。")
    fields = operator if dialog else prefs
    return _report_result(operator, *_pair_with(prefs, fields.base_url, fields.pairing_code))


class SKETCH_OT_pair_dialog(bpy.types.Operator):
    """一打开 Blender 就能填配对码的窗体，省得学生去找侧栏。

    入口有三个：3D 视图顶部常驻的「课堂」按钮、侧栏面板的「配对」、
    以及未配对时自动弹一次。
    """

    bl_idname = "sketch.pair_dialog"
    bl_label = "配对你的 Blender"
    bl_description = "输入课程网页上的六位配对码，把这台 Blender 接入课堂"

    base_url: bpy.props.StringProperty(name="连接器地址", default="")
    pairing_code: bpy.props.StringProperty(name="配对码", maxlen=6)

    def invoke(self, context, event):
        prefs = _prefs(context)
        if prefs is not None:
            self.base_url = prefs.base_url or _announced_base_url()
            self.pairing_code = prefs.pairing_code
        context.window_manager.invoke_props_dialog(self, width=460)
        return {"RUNNING_MODAL"}

    def draw(self, context):
        layout = self.layout
        col = layout.column()
        col.prop(self, "pairing_code")
        col.prop(self, "base_url")
        box = layout.box()
        box.label(text="配对码在课程网页「连接 Blender」里生成，六位数字。", icon="INFO")
        box.label(text="先确认本机课堂已启动，网页能打开再配对。", icon="QUESTION")

    def execute(self, context):
        return _pair_operator(self, context, dialog=True)


class SKETCH_OT_unpair(bpy.types.Operator):
    bl_idname = "sketch.unpair"
    bl_label = "断开配对"
    bl_description = "清掉本机配对凭据，网页需要重新生成配对码"

    def execute(self, context):
        prefs = _prefs(context)
        if prefs is None:
            return {"CANCELLED"}
        prefs.access_token = ""
        prefs.last_error = ""
        _runner.configure(prefs.base_url, "", prefs.instance_id)
        _runner.stop()
        self.report({"INFO"}, "已断开配对。")
        return {"FINISHED"}


class SKETCH_OT_sync(bpy.types.Operator):
    bl_idname = "sketch.sync"
    bl_label = "立即同步"
    bl_description = "马上轮询一次，不必等下一个心跳"

    def execute(self, context):
        prefs = _prefs(context)
        _sync_runner(prefs)
        if not _runner.token:
            self.report({"ERROR"}, "还没有配对。")
            return {"CANCELLED"}
        _runner.pump()
        return {"FINISHED"}


class SKETCH_OT_locate_key(bpy.types.Operator):
    bl_idname = "sketch.locate_key"
    bl_label = "定位主光"
    bl_description = "在视口里选中主光，方便学生看清该动哪盏灯"

    def execute(self, context):
        try:
            roles.present_key_light()
        except roles.RoleError as exc:
            self.report({"ERROR"}, exc.message)
            return {"CANCELLED"}
        return {"FINISHED"}


# --------------------------------------------------------------------- 面板


class SKETCH_OT_add_still_life(bpy.types.Operator):
    bl_idname = "sketch.add_still_life"
    bl_label = "添加静物素材"
    bl_options = {"REGISTER", "UNDO"}

    asset: bpy.props.EnumProperty(
        name="素材", items=[(key, label, "") for key, label in still_life.ASSETS.items()],
    )

    @classmethod
    def poll(cls, context):
        return context.mode == "OBJECT" and bool(context.scene.get("sketch_asset_library"))

    def invoke(self, context, _event):
        return context.window_manager.invoke_props_dialog(self)

    def execute(self, context):
        try:
            still_life.insert(self.asset, context)
        except (OSError, ValueError, RuntimeError) as error:
            self.report({"ERROR"}, str(error))
            return {"CANCELLED"}
        return {"FINISHED"}


class SKETCH_OT_still_life_material(bpy.types.Operator):
    bl_idname = "sketch.still_life_material"
    bl_label = "切换静物材质"
    bl_options = {"REGISTER", "UNDO"}

    real: bpy.props.BoolProperty(name="真实材质")

    @classmethod
    def poll(cls, context):
        return (context.mode == "OBJECT" and context.object is not None
                and context.object.get(still_life.ASSET_ATTR) in still_life.ASSETS)

    def execute(self, context):
        still_life.set_real_material(context.object, self.real)
        return {"FINISHED"}


class SKETCH_OT_toggle_guide(bpy.types.Operator):
    bl_idname = "sketch.toggle_guide"
    bl_label = "切换视口本步指导"

    collapse: bpy.props.BoolProperty(default=False)

    def execute(self, _context):
        guide_hud.toggle(self.collapse)
        return {"FINISHED"}


class SKETCH_OT_toggle_right_wall(bpy.types.Operator):
    bl_idname = "sketch.toggle_right_wall"
    bl_label = "隐藏/显示右墙"
    bl_options = {"UNDO"}

    @classmethod
    def poll(cls, context):
        return (context.scene.get("sketch_unit") == "perspective"
                and perspective_model.right_wall(context.scene) is not None)

    def execute(self, context):
        wall = perspective_model.right_wall(context.scene)
        wall.hide_set(not wall.hide_get())
        return {"FINISHED"}


class SKETCH_OT_toggle_scene_guide(bpy.types.Operator):
    bl_idname = "sketch.toggle_scene_guide"
    bl_label = "切换参照线"

    @classmethod
    def poll(cls, context):
        return goal_ghost.has_guide(context.scene)

    def execute(self, context):
        scene = context.scene
        goal_ghost.set_guide_visible(scene, not goal_ghost.guide_visible(scene))
        return {"FINISHED"}


class SKETCH_PT_classroom(bpy.types.Panel):
    bl_label = "Sketch · 画室"
    bl_space_type = "VIEW_3D"
    bl_region_type = "UI"
    bl_category = "课堂"

    def draw(self, context):
        layout = self.layout
        if not guide_hud.suppressed():
            practice_ui.controls(layout, _runner)
        guide_hud.draw_panel(layout, context)
        if goal_ghost.has_guide(context.scene):
            visible = goal_ghost.guide_visible(context.scene)
            layout.operator("sketch.toggle_scene_guide", text="隐藏参照线" if visible else "显示参照线",
                            icon="HIDE_ON" if visible else "HIDE_OFF")
        if SKETCH_OT_toggle_right_wall.poll(context):
            wall = perspective_model.right_wall(context.scene)
            hidden = wall.hide_get()
            layout.operator("sketch.toggle_right_wall", text="显示右墙" if hidden else "隐藏右墙",
                            icon="HIDE_ON" if hidden else "HIDE_OFF")
        # 面板上直接写版本与会话：装上旧版时这里会显示旧号，一眼能看出没换成功；
        # 会话短号用来对照连接器 /status 里的目标窗口。
        layout.label(
            text="插件 v%s · 会话 %s" % (ADDON_VERSION, api.EXTENSION_SESSION[:8]),
            icon="INFO",
        )
        prefs = _prefs(context)
        if prefs is None:
            layout.label(text="读不到扩展偏好设置。", icon="ERROR")
            return

        # 随包更新（协议第 10 节）：只在课堂拉起的窗口里可用，清单来自课堂包。
        row = layout.row(align=True)
        row.operator("sketch.check_update", icon="FILE_REFRESH")
        if _update_ready:
            row.operator("sketch.install_update", icon="IMPORT")
        if _update_message:
            layout.label(text=_update_message)
        if context.scene.get("sketch_asset_library"):
            box = layout.box()
            box.operator("sketch.add_still_life", icon="MESH_UVSPHERE")
            if SKETCH_OT_still_life_material.poll(context):
                row = box.row(align=True)
                row.operator("sketch.still_life_material", text="石膏").real = False
                row.operator("sketch.still_life_material", text="真实材质").real = True

        if not prefs.access_token:
            box = layout.box()
            box.label(text="未接入课堂", icon="UNLINKED")
            # 主路径：地址来自本机登记，学生什么都不用抄。
            box.operator("sketch.attach_window", text="接入此窗口", icon="LINKED")
            box.label(text="先在课堂里点「启动并连接 Blender」，或直接在这里接入。")
            column = box.column(align=True)
            column.label(text="也可以手填配对码（课堂准备工具里生成）：")
            column.prop(prefs, "pairing_code", text="")
            column.operator("sketch.pair", text="用配对码连接", icon="URL")
            box.prop(prefs, "base_url", text="连接器")
            if prefs.last_error:
                box.label(text=prefs.last_error, icon="ERROR")
            return

        box = layout.box()
        online = _runner.online
        box.label(
            text="已连接连接器" if online else "已配对，等待连接器",
            icon="CHECKMARK" if online else "SORTTIME",
        )
        box.label(text="连接器：%s" % prefs.base_url)
        if _runner.superseded:
            box.label(text="课堂正在用另一扇 Blender 窗口，指令不会送到这里。", icon="ERROR")
            box.label(text="要用这一扇上课，点下面的「接入此窗口」。")
        if _runner.last_command:
            box.label(text="最近指令：%s" % _runner.last_command)
        if prefs.last_error:
            box.label(text=prefs.last_error, icon="ERROR")

        column = layout.column(align=True)
        column.operator("sketch.attach_window", text="接入此窗口", icon="LINKED")
        column.operator("sketch.sync", icon="FILE_REFRESH")
        column.operator("sketch.locate_key", icon="LIGHT")

        layout.separator()
        try:
            identity = roles.template_identity()
        except Exception:
            identity = None
        if identity:
            layout.label(text="练习模板：%s v%s" % identity, icon="SCENE_DATA")

        else:
            layout.label(text="当前文件不是课堂练习", icon="INFO")
        if bpy.data.filepath:
            layout.label(text=bpy.path.basename(bpy.data.filepath), icon="FILE_BLEND")


# --------------------------------------------------------------------- 入口


class SKETCH_MT_classroom(bpy.types.Menu):
    """顶部菜单栏的「课堂」入口，和「视图 / 选择 / 添加」并列。

    按钮放进 header 容易被挤到不可见区，菜单栏是固定位置、不会被裁。
    """

    bl_idname = "SKETCH_MT_classroom"
    bl_label = "课堂"

    def draw(self, context):
        layout = self.layout
        prefs = _prefs(context)
        paired = prefs is not None and bool(prefs.access_token)
        if not paired:
            # 主路径：地址来自本机登记，点一下就把这一扇交给课堂（第 9.3 节）。
            layout.operator("sketch.attach_window", text="接入此窗口", icon="LINKED")
            layout.separator()
            layout.operator("sketch.pair_dialog", text="用配对码连接…", icon="URL")
            layout.label(text="课堂没起来时先启动课堂，再点接入", icon="INFO")
            return
        practice_ui.controls(layout, _runner)
        state = "已连接" if _runner.online else "已配对，等待连接器"
        layout.label(text="状态：%s" % state, icon="CHECKMARK" if _runner.online else "SORTTIME")
        if _runner.superseded:
            layout.label(text="课堂正在用另一扇窗口", icon="ERROR")
        layout.separator()
        # 换窗与首次接入都走这一条：点了就是学生明确说了「用这一扇」。
        layout.operator("sketch.attach_window", text="接入此窗口", icon="LINKED")
        layout.operator("sketch.sync", text="立即同步", icon="FILE_REFRESH")
        layout.operator("sketch.locate_key", text="定位主光", icon="LIGHT")

        layout.separator()
        layout.operator("sketch.unpair", text="断开配对", icon="UNLINKED")


def _draw_classroom_menu(self, context):
    self.layout.menu("SKETCH_MT_classroom", text="课堂")
    if not guide_hud.suppressed():
        practice_ui.controls(self.layout, _runner, compact=True)


CLASSES = (
    SKETCH_AddonPreferences,
    SKETCH_OT_check_update,
    SKETCH_OT_install_update,
    SKETCH_OT_attach_window,
    SKETCH_OT_pair,
    SKETCH_OT_pair_dialog,
    SKETCH_OT_unpair,
    SKETCH_OT_sync,
    SKETCH_OT_locate_key,
    SKETCH_OT_add_still_life,
    SKETCH_OT_still_life_material,
    SKETCH_OT_toggle_guide,
    SKETCH_OT_toggle_scene_guide,
    SKETCH_OT_toggle_right_wall,
    *practice_ui.CLASSES,
    SKETCH_PT_classroom,
    SKETCH_MT_classroom,
)


_autoshow_done = False


def _autoshow_classroom_panel():
    """未接入时开机把侧栏「课堂」展开一次。

    以前这里弹的是配对码输入框；现在学生的动作是点「接入此窗口」（地址来自本机登记，
    不用抄码），所以不再弹框，只把入口摆在眼前。手填短码仍在侧栏和顶部菜单里。
    """
    global _autoshow_done
    if not _autoshow_done:
        _autoshow_done = True
        prefs = None if bpy.app.background else _prefs()
        if prefs is not None and not prefs.access_token:
            for area in classroom_view.window_areas("VIEW_3D"):
                for space in area.spaces:
                    if space.type == "VIEW_3D":
                        space.show_region_ui = True


def _restore_classroom_view():
    scene = bpy.context.scene
    if scene and (scene.get(classroom_view.DEFAULT_VIEW) == "RENDERED" or roles.template_identity()):
        classroom_view.show_rendered(scene)


@persistent
def _guard_after_load(_dummy):
    """每次加载文件后重挂关卡边界。

    学生完全可能直接双击 .blend 打开练习，不经过网页的 open_exercise。
    那种情况下守卫必须照样生效，否则参考形体、相机、地面都能被拖走，
    判分就失去了参照。handler 用 @persistent 才能在换文件后保留下来。
    """
    try:
        _restore_classroom_view()
        goal_ghost.clear()
        guide_hud.refresh_font()
        guides_overlay.clear()
        if roles.template_identity():
            roles.ensure_level_guards()
            goal_ghost.show_volume(bpy.context.scene)
            guides_overlay.activate(
                bpy.context.scene.get(guides_overlay.LESSON_ATTR), bpy.context.scene
            )
    except Exception:  # noqa: BLE001 - 加载期不能抛，宁可这次少锁一次
        traceback.print_exc()


@persistent
def _clamp_camera(_scene, _depsgraph=None):
    """每帧把相机推回静物正前方的半圆里。

    只有 `sketch_guard.operable[].cameraBounds` 这一段存在时才动；别的文件里
    `clamp_camera` 第一行就返回，所以挂全局也不影响普通 Blender 使用。
    """
    try:
        roles.clamp_camera()
    except Exception:  # noqa: BLE001 - 拖拽期间不能抛，宁可这一帧不钳
        pass


def register():
    for cls in CLASSES:
        bpy.utils.register_class(cls)
    bpy.types.VIEW3D_MT_editor_menus.append(_draw_classroom_menu)
    guide_hud.register()
    bpy.app.handlers.load_post.append(_guard_after_load)
    bpy.app.timers.register(_restore_classroom_view, first_interval=0.0)
    if _clamp_camera not in bpy.app.handlers.depsgraph_update_post:
        bpy.app.handlers.depsgraph_update_post.append(_clamp_camera)
    # 课堂拉起的窗口带一次性码：进来先自己兑换，学生不用手抄短码（第 9.2 节）。
    # 没有码时（学生自己双击打开）只把侧栏展开一次，接不接入由学生点按钮决定。
    if os.environ.get("SKETCH_CLASSROOM_STARTUP_CODE"):
        bpy.app.timers.register(_connect_from_classroom, first_interval=0.25)
    elif not bpy.app.background:
        bpy.app.timers.register(_autoshow_classroom_panel, first_interval=1.5)
    _start_timer()


def unregister():
    _stop_timer()
    _runner.stop()
    goal_ghost.clear()
    guides_overlay.clear()
    guide_hud.unregister()
    try:
        bpy.app.handlers.depsgraph_update_post.remove(_clamp_camera)
    except ValueError:
        pass
    for timer in (_autoshow_classroom_panel, _connect_from_classroom, _finish_startup_pair, _restore_classroom_view, _finish_update):
        if bpy.app.timers.is_registered(timer):
            bpy.app.timers.unregister(timer)
    try:
        bpy.app.handlers.load_post.remove(_guard_after_load)
    except ValueError:
        pass
    try:
        bpy.types.VIEW3D_MT_editor_menus.remove(_draw_classroom_menu)
    except (ValueError, AttributeError):
        pass
    for cls in reversed(CLASSES):
        bpy.utils.unregister_class(cls)
