"""场景角色与快照：稳定标签检索、世界变换、模板身份、练习文档。

对象显示名会被学生随手改掉，唯一可信的定位依据是 `.blend` 里写死的内存属性。
标签字段名与协议文档同步：`sketch_role`、`sketch_template_id`、`sketch_template_version`。
"""

import datetime
import json
import os
import uuid

import bpy
from bpy_extras.view3d_utils import location_3d_to_region_2d

ROLE_KEYS = ("key-light", "camera-main", "shape-cube", "shape-sphere")
ROLE_ATTR = "sketch_role"
TEMPLATE_ID_ATTR = "sketch_template_id"
TEMPLATE_VERSION_ATTR = "sketch_template_version"
# 单元副本把自己的边界规则写进场景：没有这一段就是老的光影模板，按第一关的默认走。
GUARD_ATTR = "sketch_guard"
UNIT_ATTR = "sketch_unit"

TEMPLATE_ID = "light"
TEMPLATE_VERSION = 1

# 第一关的可操作范围，与 P0-28 关卡配置一致：主光只许平移，且不能推出这个盒子。
# 相机、形体、地面、辅光一律锁死——学生要动的是灯和影子，不是场景本身。
LIGHT_ROLE = "key-light"
LIGHT_BOUNDS = {
    "x": (-9.0, 6.0),
    "y": (-4.0, 9.0),
    "z": (2.0, 8.0),
}
GUARD_CONSTRAINT = "Sketch Light Bounds"


class RoleError(Exception):
    """角色定位失败，code 直接进回执的 error.code。"""

    def __init__(self, code, message):
        Exception.__init__(self, message)
        self.code = code
        self.message = message


def _scene():
    return bpy.context.scene


def template_identity():
    """返回 (templateId, templateVersion) 或 None；只认本扩展支持的这一份模板。"""
    scene = _scene()
    if scene is None:
        return None
    template_id = scene.get(TEMPLATE_ID_ATTR)
    version = scene.get(TEMPLATE_VERSION_ATTR)
    if template_id != TEMPLATE_ID or version != TEMPLATE_VERSION:
        return None
    return (TEMPLATE_ID, TEMPLATE_VERSION)


def template_document():
    """协议里的 `document.template`：身份对不上就报 null，别把错的场景当课堂。"""
    identity = template_identity()
    if identity is None:
        return None
    return {"templateId": identity[0], "templateVersion": identity[1]}


def role_index():
    """一次遍历拿到所有标签；重复标签立刻报错，避免"猜一个用"。"""
    found = {}
    duplicates = set()
    for obj in _scene().objects if _scene() else []:
        role = obj.get(ROLE_ATTR)
        if not isinstance(role, str) or role not in ROLE_KEYS:
            continue
        if role in found:
            duplicates.add(role)
        else:
            found[role] = obj
    if duplicates:
        raise RoleError("duplicate_role", "场景里角色标签重复：%s。" % "、".join(sorted(duplicates)))
    return found


def find_role(role):
    index = role_index()
    obj = index.get(role)
    if obj is None:
        raise RoleError("object_missing", "场景里找不到 %s，请确认打开的是课堂练习文件。" % role)
    return obj


def current_path():
    """协议要求：空白未保存项目报 null，其余报 Windows 绝对路径。"""
    path = bpy.data.filepath
    if not path:
        return None
    return os.path.abspath(path).replace("/", "\\")


def document():
    return {"path": current_path(), "template": template_document()}


def _vec(values):
    return [round(float(value), 9) for value in values]


def world_transform(obj):
    location, rotation, scale = obj.matrix_world.decompose()
    return {
        "location": _vec(location),
        "rotationQuaternion": [
            round(float(rotation.w), 9),
            round(float(rotation.x), 9),
            round(float(rotation.y), 9),
            round(float(rotation.z), 9),
        ],
        "scale": _vec(scale),
    }


def _now():
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def snapshot(session_id, attempt_id):
    identity = template_identity()
    if identity is None:
        raise RoleError("template_not_found", "当前文件不是光影课堂模板，读不到练习身份。")
    objects = {role: world_transform(find_role(role)) for role in ROLE_KEYS}
    return {
        "sessionId": str(uuid.UUID(session_id)),
        "attemptId": str(uuid.UUID(attempt_id)),
        "templateId": identity[0],
        "templateVersion": identity[1],
        "capturedAt": _now(),
        "objects": objects,
    }


def same_path(left, right):
    if not left or not right:
        return False
    return os.path.normcase(os.path.abspath(left)) == os.path.normcase(os.path.abspath(right))


def select(role):
    """选中并把角色对象设为活动对象；不用 operator，后台模式也成立。"""
    obj = find_role(role)
    view_layer = bpy.context.view_layer
    for other in view_layer.objects:
        other.select_set(False)
    obj.select_set(True)
    view_layer.objects.active = obj
    return obj


def _frame_key_light(space, region, key_light, scene):
    """Keep working in Blender's viewport when the shot cuts the light out."""
    view = space.region_3d
    key_position = key_light.matrix_world.translation
    position = location_3d_to_region_2d(region, view, key_position)
    if (
        view.view_perspective != "CAMERA"
        and position is not None
        and 32 < position.x < region.width - 32
        and 32 < position.y < region.height - 32
    ):
        return

    cube = find_role("shape-cube")
    sphere = find_role("shape-sphere")
    study_area = (cube.matrix_world.translation + sphere.matrix_world.translation) / 2
    view.view_perspective = "PERSP"
    if scene.camera is not None:
        view.view_rotation = scene.camera.matrix_world.to_quaternion()
    view.view_location = (key_position + study_area) / 2
    view.view_distance = max(8.0, (key_position - study_area).length * 1.7)


def present_key_light():
    """Select the light and activate Blender's standard Move tool in the working view."""
    if template_identity() is None:
        raise RoleError("template_not_found", "请先打开光影课程练习。")
    context = bpy.context
    if context.mode != "OBJECT":
        raise RoleError("edit_in_progress", "请先结束当前编辑，在视口按 Tab 回到物体模式。")
    ensure_level_guards()
    key_light = select(LIGHT_ROLE)
    manager = context.window_manager
    if manager is None:
        return key_light
    for window in manager.windows:
        if window.scene != context.scene:
            continue
        view_layer = window.view_layer
        if view_layer != context.view_layer and view_layer.objects.get(key_light.name):
            for obj in view_layer.objects.selected:
                obj.select_set(False, view_layer=view_layer)
            key_light.select_set(True, view_layer=view_layer)
            view_layer.objects.active = key_light
        if window.screen is None:
            continue
        for area in window.screen.areas:
            if area.type != "VIEW_3D":
                continue
            region = next((item for item in area.regions if item.type == "WINDOW"), None)
            if region is None:
                continue
            space = area.spaces.active
            space.overlay.show_overlays = True
            space.show_gizmo = True
            space.show_gizmo_context = True
            space.show_gizmo_tool = True
            with context.temp_override(window=window, area=area, region=region):
                _frame_key_light(space, region, key_light, context.scene)
                if bpy.ops.wm.tool_set_by_id.poll():
                    bpy.ops.wm.tool_set_by_id(name="builtin.move")
            area.tag_redraw()
    return key_light


def _apply_bounds(obj, bounds=None):
    """给主光挂一个世界空间的位移边界；已经挂过就只更新数值。"""
    ranges = bounds or LIGHT_BOUNDS
    constraint = obj.constraints.get(GUARD_CONSTRAINT)
    if constraint is None:
        constraint = obj.constraints.new("LIMIT_LOCATION")
        constraint.name = GUARD_CONSTRAINT
        constraint.owner_space = "WORLD"
    constraint.use_transform_limit = True
    for axis in ("x", "y", "z"):
        low, high = ranges[axis]
        setattr(constraint, "use_min_%s" % axis, True)
        setattr(constraint, "use_max_%s" % axis, True)
        setattr(constraint, "min_%s" % axis, low)
        setattr(constraint, "max_%s" % axis, high)
    return constraint


def guard_spec():
    """读单元副本写进场景的边界规则；老场景没有这一段就返回 None。"""
    scene = _scene()
    raw = scene.get(GUARD_ATTR) if scene is not None else None
    if not isinstance(raw, str) or not raw:
        return None
    try:
        spec = json.loads(raw)
    except ValueError:
        return None
    if not isinstance(spec, dict) or not isinstance(spec.get("operable", []), list):
        return None
    return spec


def ensure_level_guards():
    """按单元副本的规则锁住不该动的对象，只放开这一单元允许的操作。

    两套规则：

    - 场景里带 `sketch_guard`（P0-33 的单元副本）：照其中 `operable` 逐项放开
      平移／旋转／缩放，其余对象一律锁死并取消选择。
    - 没有这一段（P0-30 的光影模板）：沿用第一关口径——主光只许平移，其余全锁。

    幂等：打开练习时挂一次，之后每次读场景再挂一次。学生若在偏好里关掉锁定后
    手动解锁，下一次网页检查会重新锁上——关卡边界不靠一次性的"设置"维持。
    """
    index = role_index()
    spec = guard_spec()
    if spec is not None:
        return _apply_spec_guards(spec)

    key_light = index.get(LIGHT_ROLE)
    if key_light is None:
        raise RoleError("object_missing", "场景里找不到 key-light，无法建立关卡边界。")
    scene = _scene()
    locked = 0
    for obj in scene.objects:
        if obj is key_light:
            continue
        obj.lock_location = (True, True, True)
        obj.lock_rotation = (True, True, True)
        obj.lock_scale = (True, True, True)
        obj.hide_select = True
        locked += 1
    # 主光只放开平移；旋转和缩放会改变投影形状，不属于这一关的操作。
    key_light.lock_location = (False, False, False)
    key_light.lock_rotation = (True, True, True)
    key_light.lock_scale = (True, True, True)
    _apply_bounds(key_light)
    return {"lockedObjects": locked, "movableRole": LIGHT_ROLE}


def _apply_spec_guards(spec):
    """单元副本的边界：逐个角色照 `operable` 放开，其余锁死。"""
    scene = _scene()
    operable = {}
    for item in spec.get("operable", []):
        if isinstance(item, dict) and isinstance(item.get("role"), str):
            operable[item["role"]] = item
    locked = 0
    unlocked = []
    for obj in scene.objects:
        role = obj.get(ROLE_ATTR)
        rule = operable.get(role) if isinstance(role, str) else None
        if rule is None:
            obj.lock_location = (True, True, True)
            obj.lock_rotation = (True, True, True)
            obj.lock_scale = (True, True, True)
            obj.hide_select = True
            locked += 1
            continue
        obj.lock_location = (False, False, False) if rule.get("translate") else (True, True, True)
        obj.lock_rotation = (False, False, False) if rule.get("rotate") else (True, True, True)
        obj.lock_scale = (False, False, False) if rule.get("scale") else (True, True, True)
        obj.hide_select = False
        unlocked.append(role)
        bounds = rule.get("bounds")
        if isinstance(bounds, dict) and all(axis in bounds for axis in ("x", "y", "z")):
            _apply_bounds(obj, bounds)
    return {
        "lockedObjects": locked,
        "operableRoles": sorted(unlocked),
        "unit": spec.get("unit"),
    }


def light_out_of_bounds():
    """主光当前是否被推到了关卡范围外；用来给网页一个明确的原因。"""
    obj = find_role(LIGHT_ROLE)
    location = obj.matrix_world.translation
    for axis in ("x", "y", "z"):
        low, high = LIGHT_BOUNDS[axis]
        value = float(getattr(location, axis))
        if value < low - 1e-6 or value > high + 1e-6:
            return axis, value, low, high
    return None
