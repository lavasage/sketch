"""Sketch 课堂扩展：把 Blender 变成光影课的练习场。

本文件只放 UI 与生命周期：配对、面板、计时器。
轮询线程与指令执行在 runner，场景读写在 roles，HTTP 在 api。
"""

import json
import os
import re
import traceback
import uuid

import bpy
from bpy.app.handlers import persistent

from . import api, roles, runner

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

_runner = runner.Runner()
_TIMER_INTERVAL = 0.25


def _prefs(context=None):
    context = context or bpy.context
    addon = context.preferences.addons.get(__package__)
    return addon.preferences if addon else None


def _version_string():
    return "%d.%d.%d" % tuple(bpy.app.version[:3])


def _announced_base_url():
    """读连接器写在状态目录里的地址。

    地址只有一个（演示环境与打包版都是 5188），学生不该被要求记住它。
    配对框留空时用这个地址；读不到就交给手填。
    """
    local = os.environ.get("LOCALAPPDATA")
    if not local:
        return ""
    path = os.path.join(local, "Sketch", "BlenderClassroom", "endpoint.json")
    try:
        with open(path, "r", encoding="utf-8") as handle:
            data = json.load(handle)
    except (OSError, ValueError):
        return ""
    address = str(data.get("baseUrl") or "").strip()
    if not re.match(r"^http://(127\.0\.0\.1|localhost):\d+$", address):
        return ""
    return address


def _ensure_instance_id(prefs):
    if not prefs.instance_id:
        prefs.instance_id = str(uuid.uuid4())
    return prefs.instance_id


def _sync_runner(prefs):
    """把偏好里的连接参数同步给轮询线程，必要时起线程。"""
    if prefs is None:
        return
    if _runner.configure(prefs.base_url, prefs.access_token, prefs.instance_id):
        if prefs.access_token:
            _runner.start()
        else:
            _runner.stop()
    elif prefs.access_token and not _runner.running:
        _runner.start()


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


class SKETCH_OT_pair(bpy.types.Operator):
    bl_idname = "sketch.pair"
    bl_label = "配对"
    bl_description = "用课程网页生成的六位短码配对这台 Blender"

    def execute(self, context):
        prefs = _prefs(context)
        if prefs is None:
            self.report({"ERROR"}, "读不到扩展偏好设置。")
            return {"CANCELLED"}
        ok, message = _pair_with(prefs, prefs.base_url, prefs.pairing_code)
        self.report({"INFO"} if ok else {"ERROR"}, message)
        return {"FINISHED"} if ok else {"CANCELLED"}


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
        prefs = _prefs(context)
        if prefs is None:
            self.report({"ERROR"}, "读不到扩展偏好设置。")
            return {"CANCELLED"}
        ok, message = _pair_with(prefs, self.base_url, self.pairing_code)
        self.report({"INFO"} if ok else {"ERROR"}, message)
        return {"FINISHED"} if ok else {"CANCELLED"}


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


class SKETCH_PT_classroom(bpy.types.Panel):
    bl_label = "Sketch 课堂"
    bl_space_type = "VIEW_3D"
    bl_region_type = "UI"
    bl_category = "课堂"

    def draw(self, context):
        layout = self.layout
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

        if not prefs.access_token:
            box = layout.box()
            box.label(text="未配对", icon="UNLINKED")
            box.prop(prefs, "base_url", text="连接器")
            box.label(text="在课程网页生成六位配对码，填到这里：")
            box.prop(prefs, "pairing_code", text="")
            box.operator("sketch.pair", icon="LINKED")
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
            box.label(text="本窗口已被另一个 Blender 接管，指令不会送到这里。", icon="ERROR")
            box.label(text="请关掉本窗口，或到准备页重新配对。")
        if _runner.last_command:
            box.label(text="最近指令：%s" % _runner.last_command)
        if prefs.last_error:
            box.label(text=prefs.last_error, icon="ERROR")

        column = layout.column(align=True)
        column.operator("sketch.sync", icon="FILE_REFRESH")
        column.operator("sketch.locate_key", icon="LIGHT")

        layout.separator()
        try:
            identity = roles.template_identity()
        except Exception:
            identity = None
        if identity:
            layout.label(text="练习模板：%s v%s" % identity, icon="SCENE_DATA")
            layout.label(text="在视口拖动移动工具的绿色 Y 箭头。")
            layout.label(text="也可以按 N，打开「项目 → 变换 → 位置 Y」。")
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
            layout.operator("sketch.pair_dialog", text="配对这台 Blender…", icon="LINKED")
            layout.separator()
            layout.label(text="先在课程网页生成六位配对码", icon="INFO")
            return
        state = "已连接" if _runner.online else "已配对，等待连接器"
        layout.label(text="状态：%s" % state, icon="CHECKMARK" if _runner.online else "SORTTIME")
        layout.separator()
        layout.operator("sketch.sync", text="立即同步", icon="FILE_REFRESH")
        layout.operator("sketch.locate_key", text="定位主光", icon="LIGHT")
        if roles.template_identity() is not None:
            layout.label(text="拖动视口里的绿色 Y 箭头")
            layout.label(text="或按 N → 项目 → 变换 → 位置 Y")
        layout.separator()
        layout.operator("sketch.unpair", text="断开配对", icon="UNLINKED")


def _draw_classroom_menu(self, context):
    self.layout.menu("SKETCH_MT_classroom", text="课堂")


CLASSES = (
    SKETCH_AddonPreferences,
    SKETCH_OT_pair,
    SKETCH_OT_pair_dialog,
    SKETCH_OT_unpair,
    SKETCH_OT_sync,
    SKETCH_OT_locate_key,
    SKETCH_PT_classroom,
    SKETCH_MT_classroom,
)


_autoshow_done = False


def _autoshow_pair_dialog():
    """未配对时开机自动弹一次配对框。

    只弹一次：学生点「取消」之后不再打扰，之后还能从顶部按钮或侧栏叫回来。
    """
    global _autoshow_done
    if _autoshow_done:
        return None
    _autoshow_done = True
    if bpy.app.background:
        return None
    prefs = _prefs()
    if prefs is None or prefs.access_token:
        return None
    for window in bpy.context.window_manager.windows:
        for area in window.screen.areas:
            if area.type != "VIEW_3D":
                continue
            for space in area.spaces:
                if space.type == "VIEW_3D":
                    space.show_region_ui = True
    try:
        bpy.ops.sketch.pair_dialog("INVOKE_DEFAULT")
    except Exception:
        traceback.print_exc()
    return None


@persistent
def _guard_after_load(_dummy):
    """每次加载文件后重挂关卡边界。

    学生完全可能直接双击 .blend 打开练习，不经过网页的 open_exercise。
    那种情况下守卫必须照样生效，否则参考形体、相机、地面都能被拖走，
    判分就失去了参照。handler 用 @persistent 才能在换文件后保留下来。
    """
    try:
        if roles.template_identity():
            roles.ensure_level_guards()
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
    bpy.app.handlers.load_post.append(_guard_after_load)
    if _clamp_camera not in bpy.app.handlers.depsgraph_update_post:
        bpy.app.handlers.depsgraph_update_post.append(_clamp_camera)
    if not bpy.app.background:
        bpy.app.timers.register(_autoshow_pair_dialog, first_interval=1.5)
    _start_timer()


def unregister():
    _stop_timer()
    _runner.stop()
    try:
        bpy.app.handlers.depsgraph_update_post.remove(_clamp_camera)
    except ValueError:
        pass
    if bpy.app.timers.is_registered(_autoshow_pair_dialog):
        bpy.app.timers.unregister(_autoshow_pair_dialog)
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
