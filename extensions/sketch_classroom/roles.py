"""场景角色与快照：稳定标签检索、世界变换、模板身份、练习文档。

对象显示名会被学生随手改掉，唯一可信的定位依据是 `.blend` 里写死的内存属性。
标签字段名与协议文档同步：`sketch_role`、`sketch_template_id`、`sketch_template_version`。
"""

import datetime
import json
import math
import os
import uuid

import bpy
from bpy_extras.view3d_utils import location_3d_to_region_2d
from mathutils import Quaternion, Vector

from . import work_volume
from .student_objects import RESERVED_ROLES as ROLE_KEYS, ROLE_ATTR, added_objects, template_objects

TEMPLATE_ID_ATTR = "sketch_template_id"
TEMPLATE_VERSION_ATTR = "sketch_template_version"
# 单元副本把自己的边界规则写进场景：没有这一段就是老的光影模板，按第一关的默认走。
GUARD_ATTR = "sketch_guard"
UNIT_ATTR = "sketch_unit"
COMPOSITION_CAMERA_ATTR = "sketch_composition_camera"
COMPOSITION_LESSON_ATTR = "sketch_composition_lesson"
PRACTICE_LESSON_ATTR = "sketch_practice_lesson"
STUDIO_STILL_LIFE = ("shape-cube", "shape-sphere", "shape-cylinder", "shape-cone")
OBSERVE_LESSONS = ("studio-02-identify", "studio-01-walk-around")
COMPOSITION_PLACE = "composition-00-place"
COMPOSITION_SIZE = "composition-01-how-big"
COMPOSITION_POSITION = "composition-02-where"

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
    scene = _scene()
    members = template_objects(scene) if scene else None
    for obj in scene.objects if scene else []:
        if members is not None and obj not in members:
            continue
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


ROLE_LABELS = {
    "subject-cube": "练习方盒",
    "subject-sphere": "球体",
    "key-light": "主光",
    "fill-light": "辅光",
    "camera-main": "相机",
    "shape-cube": "参考方体",
    "shape-sphere": "参考球体",
}


def _role_label(role):
    return ROLE_LABELS.get(role, role)


def find_role(role):
    index = role_index()
    obj = index.get(role)
    if obj is None:
        raise RoleError("object_missing", "场景里找不到%s，请确认打开的是课堂练习文件。" % _role_label(role))
    return obj


def current_path():
    """协议要求：空白未保存项目报 null，其余报 Windows 绝对路径。"""
    path = bpy.data.filepath
    if not path:
        return None
    return os.path.abspath(path).replace("/", "\\")


def document():
    return {"path": current_path(), "template": template_document(), "protectsPersonalWork": True}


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


def _camera_intrinsics():
    """场景相机内参：判分把静物投到画框上要用，不靠渲染比对。

    键优先用角色标签（`camera-main`），没有标签才退回对象名。
    """
    scene = _scene()
    camera = scene.camera if scene is not None else None
    if camera is None or camera.type != "CAMERA":
        return {}
    render = scene.render
    scale = max(1, render.resolution_percentage) / 100.0
    width = max(1.0, render.resolution_x * scale)
    height = max(1.0, render.resolution_y * scale)
    role = camera.get(ROLE_ATTR)
    key = "camera-main" if scene.get(PRACTICE_LESSON_ATTR) == "creation-01" else role or camera.name
    data = camera.data
    projection = {}
    if data.type in ("PERSP", "ORTHO"):
        # 直接读取 Blender 的取景框，兼容竖幅、感光元件适配、镜头偏移与像素宽高比。
        frame = data.view_frame(scene=scene)
        x, y = zip(*((point.x / -point.z, point.y / -point.z)
                     if data.type == "PERSP" else (point.x, point.y) for point in frame))
        projection = {"projection": {
            "type": data.type, "min": [min(x), min(y)], "max": [max(x), max(y)],
        }}
    return {
        key: {
            "lens": round(float(camera.data.lens), 6),
            "sensorWidth": round(float(camera.data.sensor_width), 6),
            "aspect": round(width * render.pixel_aspect_x / (height * render.pixel_aspect_y), 6),
            **projection,
            "dof": {
                "enabled": bool(camera.data.dof.use_dof),
                "focus": (
                    camera.data.dof.focus_object.get("sketch_role")
                    if camera.data.dof.focus_object is not None
                    and isinstance(camera.data.dof.focus_object.get("sketch_role"), str)
                    else (
                        camera.data.dof.focus_object.name
                        if camera.data.dof.focus_object is not None
                        else None
                    )
                ),
                "aperture": round(float(camera.data.dof.aperture_fstop), 3),
            },
        }
    }


def snapshot(session_id, attempt_id):
    identity = template_identity()
    if identity is None:
        raise RoleError("template_not_found", "当前文件不是光影课堂模板，读不到练习身份。")
    scene = _scene()
    members = template_objects(scene)
    index = role_index()
    if members is not None:
        for obj in scene.objects:
            if obj.type == "MESH" and obj.mode == "EDIT":
                obj.update_from_editmode()
        bpy.context.view_layer.update()
    free_creation = scene.get(PRACTICE_LESSON_ATTR) == "creation-01"
    if free_creation and scene.camera is not None:
        index["camera-main"] = scene.camera
    objects = {}
    for role in ROLE_KEYS:
        obj = index.get(role)
        if obj is not None:
            objects[role] = world_transform(obj)
        elif members is None or role == "camera-main" or (role == "key-light" and not free_creation):
            raise RoleError("object_missing", "场景里找不到%s。" % _role_label(role))
    result = {
        "sessionId": str(uuid.UUID(session_id)),
        "attemptId": str(uuid.UUID(attempt_id)),
        "templateId": identity[0],
        "templateVersion": identity[1],
        "capturedAt": _now(),
        "objects": objects,
        "cameras": _camera_intrinsics(),
    }
    if scene.get(PRACTICE_LESSON_ATTR) in OBSERVE_LESSONS:
        still_life = {
            obj[ROLE_ATTR]: obj for obj in members or ()
            if obj.get(ROLE_ATTR) in STUDIO_STILL_LIFE
        }
        view_layer = bpy.context.view_layer
        active = view_layer.objects.active
        selected = next(
            (role for role, obj in still_life.items() if obj == active and obj.select_get()),
            None,
        )
        result["studioObservation"] = {
            "objects": [
                {"role": role, "name": still_life[role].name}
                for role in STUDIO_STILL_LIFE if role in still_life
            ],
            "selectedRole": selected,
        }
        right_wall = next((obj for obj in members or () if obj.get(ROLE_ATTR) == "wall-right"), None)
        if right_wall is not None:
            result["studioObservation"]["wallRightVisible"] = right_wall.visible_get(view_layer=view_layer)
    if members is not None:
        inside, outside = work_volume.split(scene, members, bpy.context.evaluated_depsgraph_get())
        result["added"] = added_objects(scene, inside, outside)
        volume = work_volume.read(scene)
        if volume is not None:
            low, high = volume["min"], volume["max"]
            # 台面中心在工作区底面。学生物体的世界坐标减去它，才对得上标定里的相对位置。
            result["tableOrigin"] = [
                round((low[0] + high[0]) / 2, 6),
                round((low[1] + high[1]) / 2, 6),
                round(low[2], 6),
            ]
            origin = result["tableOrigin"]
            for item in result["added"]:
                item["tableLocation"] = [
                    round(item["location"][axis] - origin[axis], 9) for axis in range(3)
                ]
                if "bounds" in item:
                    item["tableBounds"] = {
                        "min": [round(item["bounds"]["min"][axis] - origin[axis], 6) for axis in range(3)],
                        "max": [round(item["bounds"]["max"][axis] - origin[axis], 6) for axis in range(3)],
                    }
            from .student_objects import object_dimensions, object_world_bounds, primitive_type

            result["outside"] = []
            for obj in outside:
                _location, rotation, scale = obj.matrix_world.decompose()
                world = _vec(obj.matrix_world.translation)
                item = {
                    "name": obj.name,
                    "location": world,
                    "primitive": primitive_type(obj),
                    "rotationDeg": [round(math.degrees(value), 9) for value in rotation.to_euler("XYZ")],
                    "dimensions": [round(value, 9) for value in object_dimensions(obj, scale)],
                    "bounds": object_world_bounds(obj),
                    "renderVisible": not obj.hide_render and obj.visible_get(),
                    "tableLocation": [
                        round(world[axis] - origin[axis], 9) for axis in range(3)
                    ],
                }
                role = obj.get(ROLE_ATTR)
                if isinstance(role, str) or role is None:
                    item["role"] = role
                result["outside"].append(item)
    lights = {}
    for obj in scene.objects:
        if obj.type != "LIGHT" or obj.data is None:
            continue
        role = obj.get(ROLE_ATTR)
        key = role if isinstance(role, str) and role else obj.name
        color = obj.data.color
        lights[key] = {
            "type": str(obj.data.type),
            "energy": round(float(obj.data.energy), 4),
            "color": [round(float(color[channel]), 4) for channel in range(3)],
            "size": round(float(obj.data.size if obj.data.type == "AREA"
                                else getattr(obj.data, "shadow_soft_size", 0.0)), 4),
            "location": _vec(obj.matrix_world.translation),
            "direction": _vec(obj.matrix_world.to_quaternion() @ Vector((0.0, 0.0, -1.0))),
        }
    if not free_creation and "key-light" in lights and "fill-light" not in lights:
        extras = [name for name in lights if name != "key-light"]
        if len(extras) == 1:
            lights["fill-light"] = dict(lights[extras[0]])
    if lights:
        result["lights"] = lights
    try:
        view = capture_view_state()
    except Exception:
        view = None
    if view is not None:
        result["viewport"] = view["view"]["viewPerspective"]
        result["viewportRotation"] = view["view"]["viewRotation"]
        result["viewportCardinal"] = _view_cardinal(view["view"]["viewRotation"])
        if "orthographicSubjectVisible" in view:
            result["orthographicSubjectVisible"] = view["orthographicSubjectVisible"]
        camera = scene.camera
        if camera is not None and camera.type == "CAMERA":
            result["cameraAlignDeg"] = _align_degrees(camera, view["view"]["viewRotation"])
    return result


def _view_cardinal(rotation):
    """视口朝向是否接近前、右、顶。小键盘 1、3、7。"""
    from mathutils import Quaternion, Vector

    quat = Quaternion(tuple(rotation))
    forward = quat @ Vector((0.0, 0.0, -1.0))
    aligned = 0.996  # 数字键视图应在标准轴向约 5° 内。
    if forward.z < -aligned:
        return "top"
    if forward.y > aligned:
        return "front"
    if forward.x < -aligned:
        return "side"
    return "other"


def _align_degrees(camera, rotation):
    """相机相对当前视口偏了多少度。对齐当前视角之后应接近 0。"""
    import math

    view = Quaternion(tuple(rotation))
    dot = min(1.0, abs(float(camera.matrix_world.to_quaternion().dot(view))))
    return round(math.degrees(2 * math.acos(dot)), 3)


def _rotation_quaternion(obj):
    if obj.rotation_mode == "QUATERNION":
        return obj.rotation_quaternion.copy()
    if obj.rotation_mode == "AXIS_ANGLE":
        angle, *axis = obj.rotation_axis_angle
        return Quaternion(axis, angle)
    return obj.rotation_euler.to_quaternion()


def expose_rotation_degrees(obj):
    """保留朝向，把学生需要填写的旋转项显示为 XYZ 欧拉角。"""
    if obj.rotation_mode != "XYZ":
        euler = _rotation_quaternion(obj).to_euler("XYZ")
        obj.rotation_mode = "XYZ"
        obj.rotation_euler = euler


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


def capture_view_state():
    """读回学生当前 3D 视口的观察状态，供网页「拍一张」。

    只读：不改视角、不改选择、不碰场景相机。观察容器是 `region_3d`：
    `view_rotation` 是视口朝向，`view_location` 是旋转中心，眼睛在它沿视图 +Z
    退 `view_distance` 处——与判分参考实现的 `viewEye` 同口径。

    画幅比例取这块视口的宽高比，出图才和学生看到的一致。
    """
    context = bpy.context
    scene = context.scene
    windows = [
        window
        for window in context.window_manager.windows
        if window.scene is scene and window.screen is not None
    ]
    # 当前窗口优先：多开窗口时学生正在看的那块才是「现在的位置」。
    active = context.window
    if active in windows:
        windows.remove(active)
        windows.insert(0, active)
    for window in windows:
        for area in window.screen.areas:
            if area.type != "VIEW_3D" or area.height <= 0:
                continue
            space = area.spaces.active
            view = space.region_3d
            if view is None:
                continue
            rotation = view.view_rotation
            location = view.view_location
            result = {
                "view": {
                    "viewRotation": [
                        round(float(rotation.w), 6),
                        round(float(rotation.x), 6),
                        round(float(rotation.y), 6),
                        round(float(rotation.z), 6),
                    ],
                    "viewLocation": [
                        round(float(location.x), 6),
                        round(float(location.y), 6),
                        round(float(location.z), 6),
                    ],
                    "viewDistance": round(float(view.view_distance), 6),
                    "viewPerspective": str(view.view_perspective),
                },
                # 视口自带的焦距：拍下的画面才和这一眼里的大小一致。
                "lens": float(space.lens),
                # 画幅比例按「高／宽」给：出图时高度 = 1200 × 这个数。
                "frameAspect": round(float(area.height) / float(area.width), 6),
            }
            if view.view_perspective == "ORTHO" and scene.get(PRACTICE_LESSON_ATTR) == "perspective-04-ortho":
                model = next((obj for obj in scene.objects if obj.get(ROLE_ATTR) == "perspective-box"), None)
                visible = _ortho_subject_visible(view.perspective_matrix, model)
                if visible is not None:
                    result["orthographicSubjectVisible"] = visible
            return result
    raise RoleError(
        "viewport_missing",
        "找不到 3D 视口。请把 Blender 的 3D 视图切到前面，再点「拍一张」。",
    )


def _ortho_subject_visible(projection, model):
    # A stale matrix can still describe a perspective view before Blender redraws the region.
    if any(abs(projection[3][axis]) > 1e-6 for axis in range(3)):
        return None
    if model is None or not model.visible_get():
        return False
    matrix = projection @ model.matrix_world
    points = [matrix @ Vector((*corner, 1.0)) for corner in model.bound_box]
    if any(abs(point.w) < 1e-6 for point in points):
        return False
    for axis in (0, 1, 2):
        coords = [point[axis] / point.w for point in points]
        low, high = min(coords), max(coords)
        covered = min(1.0, high) - max(-1.0, low)
        if covered <= 0 or covered < (high - low) * 0.5:
            return False
        if axis < 2 and covered < 0.04:
            return False
    return True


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


def set_practice_lesson(lesson):
    scene = _scene()
    if lesson in (*OBSERVE_LESSONS, "perspective-04-ortho", "space-05-finish", "creation-01"):
        if scene.get(PRACTICE_LESSON_ATTR) != lesson:
            scene[PRACTICE_LESSON_ATTR] = lesson
    elif PRACTICE_LESSON_ATTR in scene:
        del scene[PRACTICE_LESSON_ATTR]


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
    practice = scene.get(PRACTICE_LESSON_ATTR)
    if practice in OBSERVE_LESSONS:
        spec["operable"] = [{"role": role} for role in STUDIO_STILL_LIFE]
    elif practice == "creation-01":
        spec["operable"] = [{"role": role, "translate": True, "rotate": True}
                            for role in ("camera-main", "key-light", "fill-light")]
    elif practice == "space-05-finish":
        spec["operable"] = [{"role": "camera-main", "translate": True, "rotate": True}]
    elif scene.get(COMPOSITION_CAMERA_ATTR) is not None:
        spec["operable"] = [{
            "role": "camera-main",
            "rotate": scene.get(COMPOSITION_LESSON_ATTR) == COMPOSITION_POSITION,
        }]
    return spec


def activate_composition_lesson(lesson):
    scene = _scene()
    baseline = scene.get(COMPOSITION_CAMERA_ATTR)
    if baseline is None or lesson not in (COMPOSITION_PLACE, COMPOSITION_SIZE, COMPOSITION_POSITION):
        raise RoleError("invalid_request", "这份文件没有指定的构图关卡。")
    previous = scene.get(COMPOSITION_LESSON_ATTR)
    if lesson == previous:
        return
    camera = find_role("camera-main")
    if previous == COMPOSITION_SIZE:
        scene["sketch_size_lens"] = camera.data.lens
    elif previous == COMPOSITION_POSITION:
        scene["sketch_position_rotation"] = tuple(_rotation_quaternion(camera))
    camera.rotation_mode = "QUATERNION"
    camera.rotation_quaternion = (
        scene.get("sketch_position_rotation", baseline["positionRotation"])
        if lesson == COMPOSITION_POSITION else baseline["rotation"]
    )
    camera.data.lens = (
        baseline["positionLens"] if lesson == COMPOSITION_POSITION
        else scene.get("sketch_size_lens", baseline["lens"]) if lesson == COMPOSITION_SIZE
        else baseline["lens"]
    )
    scene[COMPOSITION_LESSON_ATTR] = lesson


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
    # 老模板没有相机半圆这一段；换到老模板时把上一份的钳制清掉。
    _clear_camera_clamp()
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
    _clear_camera_clamp()
    operable = {}
    for item in spec.get("operable", []):
        if isinstance(item, dict) and isinstance(item.get("role"), str):
            operable[item["role"]] = item
    locked = 0
    unlocked = []
    members = template_objects(scene)
    for obj in scene.objects:
        if members is not None and obj not in members:
            continue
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
        camera_bounds = rule.get("cameraBounds")
        if isinstance(camera_bounds, dict):
            _set_camera_clamp(obj, camera_bounds)
    return {
        "lockedObjects": locked,
        "operableRoles": sorted(unlocked),
        "unit": spec.get("unit"),
    }


# ------------------------------------------------------------ 相机半圆边界

# 只记当前这份课堂副本要钳制的相机。别写成 class：换文件时 state 对象也要换。
_camera_clamp = {"object": None, "scene": None, "bounds": None, "busy": False}


def _set_camera_clamp(obj, bounds):
    _camera_clamp["object"] = obj
    _camera_clamp["scene"] = _scene()
    _camera_clamp["bounds"] = bounds


def _clear_camera_clamp():
    _camera_clamp["object"] = None
    _camera_clamp["scene"] = None
    _camera_clamp["bounds"] = None


def clamp_camera():
    """把相机推回静物正前方的半圆里。

    「放在哪里」这一关允许学生挪机位，但只能在正面看静物：越过中线、离得太近或
    太远、抬得太高，都推回边界上。由 depsgraph 处理器每帧调用，所以学生的拖拽
    一停下就在界内，不用等下一次「检查」。

    只在本扩展认得的课堂副本里生效；别的文件、别的场景一概不碰。
    """
    state = _camera_clamp
    obj = state["object"]
    bounds = state["bounds"]
    if obj is None or bounds is None or state["busy"]:
        return
    scene = getattr(bpy.context, "scene", None)
    if scene is None or scene is not state["scene"]:
        return
    location = obj.location
    center_x = float(bounds.get("centerX", 0.0))
    center_y = float(bounds.get("centerY", 0.0))
    front = float(bounds.get("frontSign", -1.0))
    min_radius = float(bounds.get("minRadius", 0.0))
    max_radius = float(bounds.get("maxRadius", 1e9))
    x = float(location.x) - center_x
    y = float(location.y) - center_y
    radius = math.hypot(x, y)
    if radius <= 1e-9:
        x, y, radius = 0.0, front, 1.0
    nx, ny = x / radius, y / radius
    if ny * front < 0.0:
        # 越到静物背面了：压回中线，半径不变。
        nx, ny = (1.0 if nx >= 0.0 else -1.0), 0.0
    radius = min(max(radius, min_radius), max_radius)
    z = min(max(float(location.z), float(bounds.get("minZ", -1e9))), float(bounds.get("maxZ", 1e9)))
    target = (
        center_x + nx * radius,
        center_y + ny * radius,
        z,
    )
    if (
        abs(target[0] - float(location.x)) < 1e-6
        and abs(target[1] - float(location.y)) < 1e-6
        and abs(target[2] - float(location.z)) < 1e-6
    ):
        return
    state["busy"] = True
    try:
        obj.location = target
    finally:
        state["busy"] = False
