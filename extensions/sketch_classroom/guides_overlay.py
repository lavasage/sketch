"""Blender 3D 视窗实时素描教学辅助线。

只负责在主线程通过 `SpaceView3D.draw_handler_add(..., 'WINDOW', 'POST_VIEW')`
绘制轻量的 3D 理论辅助线，不向场景添加任何物体：
- 透视关卡（`perspective-*`）：沿方盒三组棱边向远方延伸画出彩色透视辅助线
  （纵深收拢蓝线、左右横边灰线、竖直红线）与相机视平参考线；
- 光影关卡（`light-*`）：从主光向主体画出金色主射线与光锥辅助线，
  并在台面画出背光侧投影延伸方向引导线。

安全边界：
- 严禁在后台线程调用；仅由主线程 `runner._open_exercise` / `load_post` / `unregister` 驱动；
- `--background` 无头模式自动跳过 GPU handler 注册；
- 切关、重载文件、禁用插件自动注销旧 handler，防止重复绘制或崩溃。
"""

import math
import traceback

import bpy
import gpu
from gpu_extras.batch import batch_for_shader
from mathutils import Vector

from . import work_volume
from .student_objects import ROLE_ATTR, is_room_fixture, primitive_from_name, primitive_type, template_objects

LESSON_ATTR = "sketch_lesson_id"

MODE_PERSPECTIVE = "perspective"
MODE_LIGHT = "light"

# 透视辅助线沿棱边向两侧延伸的长度（米）
PERSPECTIVE_EXTENSION = 3.5

# 配色（RGBA）
COLOR_DEPTH = (0.20, 0.58, 1.0, 0.72)      # 纵深收拢蓝线
COLOR_HORIZONTAL = (0.76, 0.80, 0.86, 0.52)  # 左右横边灰线
COLOR_VERTICAL = (0.96, 0.32, 0.30, 0.65)  # 竖直红线
COLOR_HORIZON = (0.95, 0.78, 0.25, 0.55)   # 视平参考线（暖金）

COLOR_LIGHT_RAY = (1.0, 0.82, 0.18, 0.90)  # 主光照射主射线（金色）
COLOR_LIGHT_CONE = (1.0, 0.76, 0.22, 0.42)  # 光锥辅助线（淡金）
COLOR_SHADOW_DIR = (0.32, 0.62, 0.98, 0.68)  # 背光侧投影方向引导线（冷蓝）

# Blender bound_box 的 8 个角点索引对应的三组平行棱边
_X_EDGES = ((0, 4), (1, 5), (2, 6), (3, 7))
_Y_EDGES = ((0, 3), (1, 2), (4, 7), (5, 6))
_Z_EDGES = ((0, 1), (3, 2), (4, 5), (7, 6))

_handler = None
_scene_ptr = None
_mode = None
_lesson_id = None


def mode_for_lesson(lesson_id, scene=None):
    """根据关卡 ID（及场景模板身份）决定要开启哪一类 3D 辅助线。"""
    if isinstance(lesson_id, str) and lesson_id:
        if lesson_id.startswith("perspective-"):
            return MODE_PERSPECTIVE
        if lesson_id.startswith("light-") or lesson_id == "studio-room-shadow-tile":
            return MODE_LIGHT
        return None
    if scene is not None:
        stored = scene.get(LESSON_ATTR)
        if isinstance(stored, str) and stored:
            return mode_for_lesson(stored, None)
        if scene.get("sketch_template_id") == "light" and scene.get("sketch_unit") in (None, "light"):
            return MODE_LIGHT
    return None


def _is_visible(obj):
    if obj is None:
        return False
    try:
        return not obj.hide_viewport and not obj.hide_get()
    except Exception:
        return True


def _find_subject_box(scene):
    """查找当前用于辅助线的方盒：优先 subject-cube，回退学生新建方体，再回退 shape-cube。"""
    if scene is None:
        return None
    for obj in scene.objects:
        if obj.type == "MESH" and obj.get(ROLE_ATTR) == "subject-cube" and _is_visible(obj):
            return obj
    members = template_objects(scene)
    student_meshes = [
        obj
        for obj in scene.objects
        if obj.type == "MESH"
        and _is_visible(obj)
        and not is_room_fixture(obj)
        and (members is None or obj not in members)
    ]
    for obj in student_meshes:
        if primitive_type(obj) == "cube" or primitive_from_name(obj.name) == "cube":
            return obj
    if student_meshes:
        return student_meshes[0]
    for fallback_role in ("shape-cube", "shape-sphere"):
        for obj in scene.objects:
            if obj.type == "MESH" and obj.get(ROLE_ATTR) == fallback_role and _is_visible(obj):
                return obj
    return None


def _find_key_light(scene):
    """查找当前主光：优先 sketch_role == 'key-light'，否则取场景中第一盏灯。"""
    if scene is None:
        return None
    first_light = None
    for obj in scene.objects:
        if obj.type != "LIGHT" or not _is_visible(obj):
            continue
        if obj.get(ROLE_ATTR) == "key-light":
            return obj
        if first_light is None:
            first_light = obj
    return first_light


def _table_plane_z(scene):
    volume = work_volume.read(scene) if scene is not None else None
    if volume is not None and isinstance(volume.get("min"), (list, tuple)) and len(volume["min"]) == 3:
        return float(volume["min"][2])
    return 0.0


def _extended_edge_coords(corners, pairs, extension=PERSPECTIVE_EXTENSION):
    coords = []
    for i, j in pairs:
        a = corners[i]
        b = corners[j]
        delta = b - a
        length = delta.length
        if length < 1e-6:
            continue
        direction = delta / length
        coords.append(tuple(a - direction * extension))
        coords.append(tuple(b + direction * extension))
    return coords


def compute_perspective_lines(scene):
    """计算透视关卡的 3D 辅助线段，返回 [(color, line_width, coords), ...]。"""
    box = _find_subject_box(scene)
    if box is None:
        return []
    corners = [box.matrix_world @ Vector(corner) for corner in box.bound_box]
    if len(corners) != 8:
        return []

    batches = []
    depth_coords = _extended_edge_coords(corners, _Y_EDGES)
    horiz_coords = _extended_edge_coords(corners, _X_EDGES)
    vert_coords = _extended_edge_coords(corners, _Z_EDGES)

    if depth_coords:
        batches.append((COLOR_DEPTH, 2.0, depth_coords))
    if horiz_coords:
        batches.append((COLOR_HORIZONTAL, 1.5, horiz_coords))
    if vert_coords:
        batches.append((COLOR_VERTICAL, 1.8, vert_coords))

    # 台面/相机视平参考线：取相机高度（无相机则取方盒中心上方），沿相机横向在远景画出一条视平线
    center = sum(corners, Vector((0.0, 0.0, 0.0))) / 8.0
    camera = getattr(scene, "camera", None)
    if camera is not None and camera.type == "CAMERA":
        cam_loc = camera.matrix_world.translation
        cam_rot = camera.matrix_world.to_quaternion()
        forward = cam_rot @ Vector((0.0, 0.0, -1.0))
        right = cam_rot @ Vector((1.0, 0.0, 0.0))
        forward_h = Vector((forward.x, forward.y, 0.0))
        right_h = Vector((right.x, right.y, 0.0))
        if forward_h.length < 1e-5:
            forward_h = Vector((0.0, 1.0, 0.0))
        else:
            forward_h.normalize()
        if right_h.length < 1e-5:
            right_h = Vector((1.0, 0.0, 0.0))
        else:
            right_h.normalize()
        eye_z = float(cam_loc.z)
        anchor = Vector((center.x, center.y, eye_z)) + forward_h * 2.5
        horizon_coords = [
            tuple(anchor - right_h * 4.5),
            tuple(anchor + right_h * 4.5),
        ]
    else:
        eye_z = float(center.z) + 0.15
        horizon_coords = [
            (center.x - 4.5, center.y + 2.5, eye_z),
            (center.x + 4.5, center.y + 2.5, eye_z),
        ]
    batches.append((COLOR_HORIZON, 1.8, horizon_coords))
    return batches


def _project_to_plane(point, light_pos, plane_z):
    dz = light_pos.z - point.z
    if dz <= 1e-4:
        return None
    t = (light_pos.z - plane_z) / dz
    if t < 0.0 or t > 20.0:
        return None
    return Vector((
        light_pos.x + t * (point.x - light_pos.x),
        light_pos.y + t * (point.y - light_pos.y),
        plane_z + 0.002,
    ))


def compute_light_lines(scene):
    """计算光影关卡的 3D 辅助线段，返回 [(color, line_width, coords), ...]。"""
    light = _find_key_light(scene)
    subject = _find_subject_box(scene)
    if light is None or subject is None:
        return []

    light_pos = light.matrix_world.translation.copy()
    corners = [subject.matrix_world @ Vector(corner) for corner in subject.bound_box]
    if len(corners) != 8:
        return []
    center = sum(corners, Vector((0.0, 0.0, 0.0))) / 8.0
    ray = center - light_pos
    distance = ray.length
    if distance < 1e-4:
        return []
    ray_dir = ray / distance

    # 正交基，用于画箭头与光锥
    up_hint = Vector((0.0, 0.0, 1.0)) if abs(ray_dir.z) < 0.95 else Vector((1.0, 0.0, 0.0))
    u_axis = ray_dir.cross(up_hint).normalized()
    v_axis = ray_dir.cross(u_axis).normalized()

    radius = max(0.08, max((corner - center).length for corner in corners) * 0.85)
    arrow_tip = center - ray_dir * min(radius * 0.9, distance * 0.25)
    arrow_len = min(0.14, max(0.05, distance * 0.08))
    arrow_w = arrow_len * 0.45

    main_ray_coords = [
        tuple(light_pos),
        tuple(arrow_tip),
        tuple(arrow_tip),
        tuple(arrow_tip - ray_dir * arrow_len + u_axis * arrow_w),
        tuple(arrow_tip),
        tuple(arrow_tip - ray_dir * arrow_len - u_axis * arrow_w),
        tuple(arrow_tip),
        tuple(arrow_tip - ray_dir * arrow_len + v_axis * arrow_w),
        tuple(arrow_tip),
        tuple(arrow_tip - ray_dir * arrow_len - v_axis * arrow_w),
    ]

    # 光锥辅助线：从主光发出的 6 条外包射线 + 主体周边一圈柔和光环
    cone_coords = []
    ring_points = []
    ring_steps = 12
    for index in range(ring_steps):
        angle = math.tau * index / ring_steps
        ring_pt = center + (u_axis * math.cos(angle) + v_axis * math.sin(angle)) * radius
        ring_points.append(ring_pt)
        if index % 2 == 0:
            cone_coords.append(tuple(light_pos))
            cone_coords.append(tuple(ring_pt))
    for index in range(ring_steps):
        cone_coords.append(tuple(ring_points[index]))
        cone_coords.append(tuple(ring_points[(index + 1) % ring_steps]))

    # 背光侧投影延伸方向引导线
    plane_z = _table_plane_z(scene)
    shadow_coords = []
    if light_pos.z > plane_z + 0.02:
        base_pt = Vector((center.x, center.y, plane_z + 0.002))
        projected = []
        for corner in corners:
            hit = _project_to_plane(corner, light_pos, plane_z)
            if hit is not None:
                projected.append((corner, hit))
        if projected:
            farthest_corner, farthest_hit = max(
                projected, key=lambda pair: (pair[1] - base_pt).length
            )
            # 台面投影方向主引导线（从主体底面中心指向最远投影尖端并略微延伸）
            shadow_vec = farthest_hit - base_pt
            if shadow_vec.length > 1e-4:
                s_dir = shadow_vec.normalized()
                tip_ext = farthest_hit + s_dir * min(0.35, shadow_vec.length * 0.25)
                shadow_coords.append(tuple(base_pt))
                shadow_coords.append(tuple(tip_ext))
                # 投影尖端小横标
                s_perp = Vector((-s_dir.y, s_dir.x, 0.0))
                if s_perp.length > 1e-5:
                    s_perp.normalize()
                    shadow_coords.append(tuple(farthest_hit - s_perp * 0.06))
                    shadow_coords.append(tuple(farthest_hit + s_perp * 0.06))
            # 最远角点到投影尖端的切线
            shadow_coords.append(tuple(farthest_corner))
            shadow_coords.append(tuple(farthest_hit))

    batches = [
        (COLOR_LIGHT_RAY, 2.5, main_ray_coords),
        (COLOR_LIGHT_CONE, 1.3, cone_coords),
    ]
    if shadow_coords:
        batches.append((COLOR_SHADOW_DIR, 2.0, shadow_coords))
    return batches


def _draw():
    """SpaceView3D POST_VIEW 回调（仅主线程执行）。任何异常都被捕获，绝不崩视窗。"""
    scene = getattr(bpy.context, "scene", None)
    if scene is None or _mode is None or (_scene_ptr is not None and scene.as_pointer() != _scene_ptr):
        return
    try:
        if _mode == MODE_PERSPECTIVE:
            batches = compute_perspective_lines(scene)
        elif _mode == MODE_LIGHT:
            batches = compute_light_lines(scene)
        else:
            return
        if not batches:
            return
        gpu.state.blend_set("ALPHA")
        gpu.state.depth_test_set("LESS_EQUAL")
        try:
            shader = gpu.shader.from_builtin("UNIFORM_COLOR")
            shader.bind()
            for color, width, coords in batches:
                if not coords:
                    continue
                gpu.state.line_width_set(float(width))
                shader.uniform_float("color", color)
                batch_for_shader(shader, "LINES", {"pos": coords}).draw(shader)
        finally:
            gpu.state.line_width_set(1.0)
            gpu.state.depth_test_set("NONE")
            gpu.state.blend_set("NONE")
    except Exception:
        traceback.print_exc()


def _redraw():
    wm = getattr(bpy.context, "window_manager", None)
    if wm is None:
        return
    for window in wm.windows:
        if window.screen is None:
            continue
        for area in window.screen.areas:
            if area.type == "VIEW_3D":
                area.tag_redraw()


def clear():
    """安全注销旧 handler 并清空状态；多次调用幂等无副作用。"""
    global _handler, _scene_ptr, _mode, _lesson_id
    if _handler is not None:
        try:
            bpy.types.SpaceView3D.draw_handler_remove(_handler, "WINDOW")
        except (ValueError, RuntimeError):
            pass
    _handler = None
    _scene_ptr = None
    _mode = None
    _lesson_id = None
    _redraw()


deactivate = clear


def activate(lesson_id, scene=None):
    """按关卡 ID 开启对应 3D 教学辅助线；无关卡或无头模式安全跳过。"""
    global _handler, _scene_ptr, _mode, _lesson_id
    scene = scene or getattr(bpy.context, "scene", None)
    mode = mode_for_lesson(lesson_id, scene)
    if mode is None or scene is None:
        clear()
        return None
    if _scene_ptr is not None and _scene_ptr != scene.as_pointer():
        clear()
    _scene_ptr = scene.as_pointer()
    _mode = mode
    _lesson_id = lesson_id
    if not getattr(bpy.app, "background", False) and _handler is None:
        _handler = bpy.types.SpaceView3D.draw_handler_add(_draw, (), "WINDOW", "POST_VIEW")
    _redraw()
    return mode


def current_mode():
    return _mode


def is_active():
    return _mode is not None
