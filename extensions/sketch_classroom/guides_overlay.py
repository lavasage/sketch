"""Blender 3D 视窗实时素描教学辅助线（REQ-012 古典素描动态透视 + 光影引导）。

主线程通过 `SpaceView3D.draw_handler_add` 绘制轻量的实时理论辅助线，不向场景添加任何物体：
- 透视关卡（`perspective-*`）：使用 `POST_PIXEL` + `blf` 实时投影方盒 8 个世界角点与当前视口相机，
  以 60 FPS 动态绘制古典素描风格透视构造线：
  - 石墨视平线（`视平线`）
  - 精准止于真实消失点（`V.P. 消失点`）的铅笔收敛线与朱红消失点标记（平行于画面的轴改画短平行参考刻度）
  - 蓝铅虚线顶/底面对角线与竖直中轴
  - 动态区分可见主棱（2B 炭笔粗线）与背面透明结构棱（细灰虚线）
- 光影关卡（`light-*`）：使用 `POST_VIEW` 从主光向主体画出金色主射线、光锥辅助线与台面投影方向引导线。

安全边界：
- 严禁在后台线程调用；仅由主线程 `runner._open_exercise` / `load_post` / `unregister` 驱动；
- `--background` 无头模式自动跳过 GPU/BLF handler 注册；
- `_draw_view` 与 `_draw_pixel` 均包裹 `try/except`，异常绝不崩视窗；
- `clear()` / `deactivate()` / `unregister()` 幂等注销 `POST_VIEW` 与 `POST_PIXEL` 两个 handler。
"""

import math
import traceback

import blf
import bpy
import gpu
from bpy_extras.view3d_utils import location_3d_to_region_2d
from gpu_extras.batch import batch_for_shader
from mathutils import Vector

from . import guide_hud, work_volume
from .perspective_model import MODEL_ROLE
from .student_objects import ROLE_ATTR, is_room_fixture, primitive_from_name, primitive_type, template_objects

LESSON_ATTR = "sketch_lesson_id"

MODE_PERSPECTIVE = "perspective"
MODE_LIGHT = "light"

# 轴向与相机视线点积低于此阈值时视为平行于画面（例如一点透视的横向轴），不画伪消失点
PARALLEL_DOT_THRESHOLD = 0.08
# 远景消失点与视平线投影距离（米）
FAR_PROJECTION_DISTANCE = 5000.0

# 古典素描透视辅助线配色（RGBA）
COLOR_HORIZON = (0.19, 0.16, 0.14, 0.84)         # 深石墨视平线
COLOR_CONVERGING = (0.23, 0.20, 0.18, 0.58)      # 细铅笔收敛线
COLOR_PARALLEL_TICK = (0.23, 0.20, 0.18, 0.45)   # 平行于画面时的短构造刻度
COLOR_VP_MARKER = (0.78, 0.27, 0.16, 0.95)       # 朱红消失点圆点
COLOR_VP_CROSS = (0.78, 0.27, 0.16, 0.65)        # 朱红消失点十字准星
COLOR_VP_HALO = (0.97, 0.95, 0.92, 0.92)         # 朱红点外侧纸白描边
COLOR_BLUE_PENCIL = (0.17, 0.36, 0.51, 0.62)     # 蓝铅虚线（对角线与中轴）
COLOR_VISIBLE_EDGE = (0.12, 0.10, 0.09, 0.92)    # 2B 炭笔可见主棱
COLOR_HIDDEN_EDGE = (0.28, 0.26, 0.24, 0.55)     # 细灰虚线背面透明棱
COLOR_LABEL_BG = (0.96, 0.94, 0.91, 0.84)        # 标签纸色底衬
COLOR_LABEL_BORDER = (0.45, 0.42, 0.38, 0.38)    # 标签细边框
COLOR_LABEL_TEXT = (0.19, 0.16, 0.14, 0.95)      # 标签石墨文字

# 光影关卡 3D 辅助线配色（RGBA）
COLOR_LIGHT_RAY = (1.0, 0.82, 0.18, 0.90)        # 主光照射主射线（金色）
COLOR_LIGHT_CONE = (1.0, 0.76, 0.22, 0.42)       # 光锥辅助线（淡金）
COLOR_SHADOW_DIR = (0.32, 0.62, 0.98, 0.68)      # 背光侧投影方向引导线（冷蓝）

# Blender bound_box 8 个角点索引对应的三组平行棱边
# 0:(-x,-y,-z) 1:(-x,-y,+z) 2:(-x,+y,+z) 3:(-x,+y,-z)
# 4:(+x,-y,-z) 5:(+x,-y,+z) 6:(+x,+y,+z) 7:(+x,+y,-z)
_X_EDGES = ((0, 4), (1, 5), (2, 6), (3, 7))
_Y_EDGES = ((0, 3), (1, 2), (4, 7), (5, 6))
_Z_EDGES = ((0, 1), (3, 2), (4, 5), (7, 6))
_ALL_EDGES = _X_EDGES + _Y_EDGES + _Z_EDGES

# 方盒 6 个面（每面 4 个角点索引）
_FACES = (
    (0, 1, 2, 3),  # 0: -X
    (4, 5, 6, 7),  # 1: +X
    (0, 1, 5, 4),  # 2: -Y
    (3, 2, 6, 7),  # 3: +Y
    (0, 3, 7, 4),  # 4: -Z (底面)
    (1, 2, 6, 5),  # 5: +Z (顶面)
)

# 每条棱边相邻的两个面索引
_EDGE_ADJACENT_FACES = {
    (0, 4): (2, 4),
    (1, 5): (2, 5),
    (2, 6): (3, 5),
    (3, 7): (3, 4),
    (0, 3): (0, 4),
    (1, 2): (0, 5),
    (4, 7): (1, 4),
    (5, 6): (1, 5),
    (0, 1): (0, 2),
    (3, 2): (0, 3),
    (4, 5): (1, 2),
    (7, 6): (1, 3),
}

_handler_view = None
_handler_pixel = None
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


def _default_camera_pose(scene, target):
    """无 RegionView3D 时（如无头单元测试）从场景相机或默认正面高位机位推导视点。"""
    camera = getattr(scene, "camera", None) if scene is not None else None
    if camera is not None and camera.type == "CAMERA":
        cam_loc = camera.matrix_world.translation.copy()
        cam_fwd = (camera.matrix_world.to_3x3() @ Vector((0.0, 0.0, -1.0))).normalized()
        return cam_loc, cam_fwd
    cam_loc = target + Vector((0.0, -2.5, 0.45))
    cam_fwd = (target - cam_loc).normalized()
    return cam_loc, cam_fwd


def _classify_cube_edges(corners, center, cam_loc, cam_fwd=None, is_perspective=True):
    """按可见面朝向动态区分可见主棱与背面透明棱；极端退化时回退最远角点判定。"""
    farthest_idx = max(range(len(corners)), key=lambda idx: (corners[idx] - cam_loc).length_squared)

    face_visible = []
    for a, b, c, d in _FACES:
        fc = (corners[a] + corners[b] + corners[c] + corners[d]) * 0.25
        normal = (corners[b] - corners[a]).cross(corners[d] - corners[a])
        if normal.length < 1e-8:
            normal = fc - center
        if normal.dot(fc - center) < 0.0:
            normal = -normal
        if is_perspective:
            view_vec = cam_loc - fc
        else:
            view_vec = -(cam_fwd if cam_fwd is not None else (center - cam_loc))
        face_visible.append(normal.dot(view_vec) > 1e-6)

    visible_edges = []
    hidden_edges = []
    if any(face_visible) and not all(face_visible):
        for edge in _ALL_EDGES:
            f0, f1 = _EDGE_ADJACENT_FACES[edge]
            if face_visible[f0] or face_visible[f1]:
                visible_edges.append(edge)
            else:
                hidden_edges.append(edge)
    else:
        for edge in _ALL_EDGES:
            if farthest_idx in edge:
                hidden_edges.append(edge)
            else:
                visible_edges.append(edge)

    return visible_edges, hidden_edges, farthest_idx


def compute_perspective_geometry(scene, cam_loc=None, cam_fwd=None, is_perspective=True):
    """纯 3D 透视构造几何计算（无头模式下也可完整单测）。

    返回 dict：
    - corners: 8 个世界坐标角点
    - center: 方盒世界中心
    - x_axis, y_axis, z_axis: 方盒局部三轴的世界单位方向
    - x_edges, y_edges, z_edges: 三组平行棱索引对
    - visible_edges, hidden_edges: 动态区分的可见主棱与背面虚线棱索引对
    - diagonals: 顶面与底面的 4 条对角线世界端点对
    - center_axis: 竖直中轴的世界端点对（略超出顶底面中心）
    - bottom_center, top_center: 底面与顶面中心
    - farthest_corner: 距相机最远角点索引
    - cam_loc, cam_fwd: 本次判定使用的视点与视线方向
    """
    box = next((obj for obj in scene.objects if obj.get(ROLE_ATTR) == MODEL_ROLE and _is_visible(obj)), None)
    if box is None:
        return None
    corners = [box.matrix_world @ Vector(corner) for corner in box.bound_box]
    if len(corners) != 8:
        return None

    center = sum(corners, Vector((0.0, 0.0, 0.0))) / 8.0
    if cam_loc is None or cam_fwd is None:
        default_loc, default_fwd = _default_camera_pose(scene, center)
        cam_loc = default_loc if cam_loc is None else Vector(cam_loc)
        cam_fwd = default_fwd if cam_fwd is None else Vector(cam_fwd).normalized()

    rot_mat = box.matrix_world.to_quaternion().to_matrix()
    x_axis = (rot_mat @ Vector((1.0, 0.0, 0.0))).normalized()
    y_axis = (rot_mat @ Vector((0.0, 1.0, 0.0))).normalized()
    z_axis = (rot_mat @ Vector((0.0, 0.0, 1.0))).normalized()

    visible_edges, hidden_edges, farthest_idx = _classify_cube_edges(
        corners, center, cam_loc, cam_fwd, is_perspective=is_perspective
    )

    bottom_center = (corners[0] + corners[3] + corners[4] + corners[7]) * 0.25
    top_center = (corners[1] + corners[2] + corners[5] + corners[6]) * 0.25
    axis_vec = top_center - bottom_center
    axis_ext = axis_vec * 0.18 if axis_vec.length > 1e-5 else Vector((0.0, 0.0, 0.0))

    diagonals = [
        (corners[0], corners[7]),  # 底面对角线 1
        (corners[3], corners[4]),  # 底面对角线 2
        (corners[1], corners[6]),  # 顶面对角线 1
        (corners[2], corners[5]),  # 顶面对角线 2
    ]

    return {
        "corners": corners,
        "center": center,
        "x_axis": x_axis,
        "y_axis": y_axis,
        "z_axis": z_axis,
        "x_edges": _X_EDGES,
        "y_edges": _Y_EDGES,
        "z_edges": _Z_EDGES,
        "visible_edges": visible_edges,
        "hidden_edges": hidden_edges,
        "diagonals": diagonals,
        "center_axis": (bottom_center - axis_ext, top_center + axis_ext),
        "bottom_center": bottom_center,
        "top_center": top_center,
        "farthest_corner": farthest_idx,
        "cam_loc": cam_loc,
        "cam_fwd": cam_fwd,
    }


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
            shadow_vec = farthest_hit - base_pt
            if shadow_vec.length > 1e-4:
                s_dir = shadow_vec.normalized()
                tip_ext = farthest_hit + s_dir * min(0.35, shadow_vec.length * 0.25)
                shadow_coords.append(tuple(base_pt))
                shadow_coords.append(tuple(tip_ext))
                s_perp = Vector((-s_dir.y, s_dir.x, 0.0))
                if s_perp.length > 1e-5:
                    s_perp.normalize()
                    shadow_coords.append(tuple(farthest_hit - s_perp * 0.06))
                    shadow_coords.append(tuple(farthest_hit + s_perp * 0.06))
            shadow_coords.append(tuple(farthest_corner))
            shadow_coords.append(tuple(farthest_hit))

    batches = [
        (COLOR_LIGHT_RAY, 2.5, main_ray_coords),
        (COLOR_LIGHT_CONE, 1.3, cone_coords),
    ]
    if shadow_coords:
        batches.append((COLOR_SHADOW_DIR, 2.0, shadow_coords))
    return batches


# ---------------------------------------------------------------------------
# 2D 投影与绘制辅助工具（用于 POST_PIXEL 古典素描透视辅助线）
# ---------------------------------------------------------------------------


def _project_point_2d(region, rv3d, point_3d, cam_loc, cam_fwd, is_perspective):
    """安全将 3D 点投影到 2D 视窗像素坐标；透视模式下剔除相机背后的点。"""
    if is_perspective and (point_3d - cam_loc).dot(cam_fwd) <= 1e-3:
        return None
    projected = location_3d_to_region_2d(region, rv3d, point_3d)
    if projected is None:
        return None
    x, y = float(projected.x), float(projected.y)
    if not (math.isfinite(x) and math.isfinite(y)):
        return None
    return (x, y)


def _clip_segment_2d(p0, p1, width, height, pad=0.0):
    """Liang-Barsky 2D 线段裁剪到 [pad, width-pad] x [pad, height-pad]。"""
    x0, y0 = p0
    x1, y1 = p1
    dx = x1 - x0
    dy = y1 - y0
    xmin, xmax = pad, width - pad
    ymin, ymax = pad, height - pad
    t0, t1 = 0.0, 1.0
    for p, q in ((-dx, x0 - xmin), (dx, xmax - x0), (-dy, y0 - ymin), (dy, ymax - y0)):
        if abs(p) < 1e-9:
            if q < 0.0:
                return None
        else:
            r = q / p
            if p < 0.0:
                if r > t1:
                    return None
                if r > t0:
                    t0 = r
            else:
                if r < t0:
                    return None
                if r < t1:
                    t1 = r
    return ((x0 + t0 * dx, y0 + t0 * dy), (x0 + t1 * dx, y0 + t1 * dy))


def _clip_infinite_line_2d(p0, p1, width, height):
    """把过 p0, p1 的无限直线裁剪到视窗矩形 [0, width] x [0, height]。"""
    dx = p1[0] - p0[0]
    dy = p1[1] - p0[1]
    length = math.hypot(dx, dy)
    if length < 1e-6:
        return None
    ux, uy = dx / length, dy / length
    span = max(width, height) * 4.0 + length
    a = (p0[0] - ux * span, p0[1] - uy * span)
    b = (p0[0] + ux * span, p0[1] + uy * span)
    return _clip_segment_2d(a, b, width, height, pad=0.0)


def _dash_segment_2d(p0, p1, dash_len=7.0, gap_len=5.0):
    """把 2D 线段切分为虚线段列表（返回偶数量 2D 顶点，用于 LINES 批量绘制）。"""
    dx = p1[0] - p0[0]
    dy = p1[1] - p0[1]
    total = math.hypot(dx, dy)
    if total < 1e-3:
        return []
    ux, uy = dx / total, dy / total
    step = dash_len + gap_len
    coords = []
    pos = 0.0
    while pos < total:
        end = min(pos + dash_len, total)
        coords.append((p0[0] + ux * pos, p0[1] + uy * pos))
        coords.append((p0[0] + ux * end, p0[1] + uy * end))
        pos += step
    return coords


def _draw_lines_2d(shader, color, width, coords):
    if not coords:
        return
    gpu.state.line_width_set(float(width))
    shader.uniform_float("color", color)
    batch_for_shader(shader, "LINES", {"pos": coords}).draw(shader)


def _draw_vp_marker_2d(shader, pt, radius=4.5, with_crosshair=True):
    """绘制古典素描朱红消失点圆点 + 纸白细边 + 十字准星。"""
    cx, cy = pt
    segments = 24
    # 十字准星
    if with_crosshair:
        arm = radius + 6.5
        cross_coords = [
            (cx - arm, cy), (cx + arm, cy),
            (cx, cy - arm), (cx, cy + arm),
        ]
        _draw_lines_2d(shader, COLOR_VP_CROSS, 1.1, cross_coords)

    # 纸白外环
    halo_r = radius + 1.4
    halo_fan = [(cx, cy)]
    for i in range(segments + 1):
        ang = math.tau * i / segments
        halo_fan.append((cx + math.cos(ang) * halo_r, cy + math.sin(ang) * halo_r))
    shader.uniform_float("color", COLOR_VP_HALO)
    batch_for_shader(shader, "TRI_FAN", {"pos": halo_fan}).draw(shader)

    # 朱红实心圆点
    fill_fan = [(cx, cy)]
    for i in range(segments + 1):
        ang = math.tau * i / segments
        fill_fan.append((cx + math.cos(ang) * radius, cy + math.sin(ang) * radius))
    shader.uniform_float("color", COLOR_VP_MARKER)
    batch_for_shader(shader, "TRI_FAN", {"pos": fill_fan}).draw(shader)


def _draw_label_pill_2d(shader, text, x, y, width, height, font_size=12, align="left"):
    """绘制带纸色半透明底衬的 `blf` 中英文标签，自动钳制在视窗安全区内。"""
    font_id = 0
    blf.size(font_id, int(font_size))
    tw, th = blf.dimensions(font_id, text)
    pad_x = 6.0
    pad_y = 3.5
    box_w = tw + pad_x * 2.0
    box_h = th + pad_y * 2.0

    if align == "center":
        bx = x - box_w * 0.5
    elif align == "right":
        bx = x - box_w
    else:
        bx = x
    by = y

    # 钳制在视窗安全边距内
    margin = 8.0
    bx = max(margin, min(bx, width - box_w - margin))
    by = max(margin, min(by, height - box_h - margin))

    # 纸色底衬矩形
    rect_tris = [
        (bx, by), (bx + box_w, by), (bx + box_w, by + box_h),
        (bx, by), (bx + box_w, by + box_h), (bx, by + box_h),
    ]
    shader.bind()
    shader.uniform_float("color", COLOR_LABEL_BG)
    batch_for_shader(shader, "TRIS", {"pos": rect_tris}).draw(shader)

    # 细边框
    border_lines = [
        (bx, by), (bx + box_w, by),
        (bx + box_w, by), (bx + box_w, by + box_h),
        (bx + box_w, by + box_h), (bx, by + box_h),
        (bx, by + box_h), (bx, by),
    ]
    _draw_lines_2d(shader, COLOR_LABEL_BORDER, 1.0, border_lines)

    # blf 文字（blf 内部会切换 shader，绘制完后调用方如需继续用 shader 会重新 bind）
    blf.color(font_id, *COLOR_LABEL_TEXT)
    blf.position(font_id, bx + pad_x, by + pad_y + 1.0, 0.0)
    blf.draw(font_id, text)


def _draw_view():
    """SpaceView3D POST_VIEW 回调（仅主线程执行，负责光影关卡 3D 引导线）。"""
    scene = getattr(bpy.context, "scene", None)
    if scene is None or _mode != MODE_LIGHT or (_scene_ptr is not None and scene.as_pointer() != _scene_ptr):
        return
    try:
        batches = compute_light_lines(scene)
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


def _draw_pixel():
    """SpaceView3D POST_PIXEL 回调（仅主线程执行，负责透视关卡古典素描动态构造线与标签）。"""
    scene = getattr(bpy.context, "scene", None)
    if scene is None or _mode != MODE_PERSPECTIVE or (_scene_ptr is not None and scene.as_pointer() != _scene_ptr):
        return
    region = getattr(bpy.context, "region", None)
    rv3d = getattr(bpy.context, "region_data", None)
    if region is None or rv3d is None or region.width <= 0 or region.height <= 0:
        return

    try:
        width = float(region.width)
        height = float(region.height)
        is_persp = bool(getattr(rv3d, "is_perspective", True))

        view_inv = rv3d.view_matrix.inverted()
        cam_loc = view_inv.translation.copy()
        view_rot = view_inv.to_3x3()
        cam_fwd = (view_rot @ Vector((0.0, 0.0, -1.0))).normalized()
        cam_right = (view_rot @ Vector((1.0, 0.0, 0.0))).normalized()

        geom = compute_perspective_geometry(
            scene, cam_loc=cam_loc, cam_fwd=cam_fwd, is_perspective=is_persp
        )
        if geom is None:
            return

        corners_3d = geom["corners"]
        corners_2d = [
            _project_point_2d(region, rv3d, pt, cam_loc, cam_fwd, is_persp)
            for pt in corners_3d
        ]
        center_2d = _project_point_2d(region, rv3d, geom["center"], cam_loc, cam_fwd, is_persp)

        # 1. 视平线（仅透视视图且视线不垂直于地面时绘制）
        horizon_seg = None
        if is_persp:
            fwd_h = Vector((cam_fwd.x, cam_fwd.y, 0.0))
            right_h = Vector((cam_right.x, cam_right.y, 0.0))
            if fwd_h.length > 1e-3:
                fwd_h.normalize()
                if right_h.length < 1e-3:
                    right_h = fwd_h.cross(Vector((0.0, 0.0, 1.0))).normalized()
                else:
                    right_h.normalize()
                h_left_3d = cam_loc + (fwd_h - right_h * 0.15).normalized() * FAR_PROJECTION_DISTANCE
                h_right_3d = cam_loc + (fwd_h + right_h * 0.15).normalized() * FAR_PROJECTION_DISTANCE
                h_left_2d = _project_point_2d(region, rv3d, h_left_3d, cam_loc, cam_fwd, True)
                h_right_2d = _project_point_2d(region, rv3d, h_right_3d, cam_loc, cam_fwd, True)
                if h_left_2d is not None and h_right_2d is not None:
                    horizon_seg = _clip_infinite_line_2d(h_left_2d, h_right_2d, width, height)

        # 2. 水平 X / Y 轴消失点与收敛铅笔线（或平行于画面时的短构造刻度）
        converging_coords = []
        parallel_tick_coords = []
        vp_markers = []  # [(pt_2d, on_screen, label_text, align)]

        if is_persp:
            for axis_dir, edge_pairs in (
                (geom["x_axis"], geom["x_edges"]),
                (geom["y_axis"], geom["y_edges"]),
            ):
                dot = axis_dir.dot(cam_fwd)
                if abs(dot) < PARALLEL_DOT_THRESHOLD:
                    # 平行于画面：在棱边两端外侧画短虚线平行参考刻度
                    for i, j in edge_pairs:
                        pi, pj = corners_2d[i], corners_2d[j]
                        if pi is None or pj is None:
                            continue
                        dx, dy = pj[0] - pi[0], pj[1] - pi[1]
                        seg_len = math.hypot(dx, dy)
                        if seg_len < 4.0:
                            continue
                        ux, uy = dx / seg_len, dy / seg_len
                        tick_len = min(38.0, max(18.0, seg_len * 0.14))
                        for a, b in (
                            ((pi[0] - ux * tick_len, pi[1] - uy * tick_len), (pi[0] - ux * 4.0, pi[1] - uy * 4.0)),
                            ((pj[0] + ux * 4.0, pj[1] + uy * 4.0), (pj[0] + ux * tick_len, pj[1] + uy * tick_len)),
                        ):
                            clipped = _clip_segment_2d(a, b, width, height)
                            if clipped is not None:
                                parallel_tick_coords.extend(_dash_segment_2d(clipped[0], clipped[1], 5.0, 4.0))
                    continue

                vp_dir = axis_dir if dot > 0.0 else -axis_dir
                vp_world = cam_loc + vp_dir * FAR_PROJECTION_DISTANCE
                vp_2d = _project_point_2d(region, rv3d, vp_world, cam_loc, cam_fwd, True)
                if vp_2d is None:
                    continue

                on_screen = 2.0 <= vp_2d[0] <= width - 2.0 and 2.0 <= vp_2d[1] <= height - 2.0

                for i, j in edge_pairs:
                    pi, pj = corners_2d[i], corners_2d[j]
                    if pi is None or pj is None:
                        continue
                    # 从靠近消失点的背侧角点画向消失点，避免覆盖方盒自身棱线，并精准止于 V.P.
                    if (corners_3d[j] - corners_3d[i]).dot(vp_dir) >= 0.0:
                        start_pt = pj
                    else:
                        start_pt = pi
                    if math.hypot(vp_2d[0] - start_pt[0], vp_2d[1] - start_pt[1]) < 2.0:
                        continue
                    clipped = _clip_segment_2d(start_pt, vp_2d, width, height)
                    if clipped is not None:
                        converging_coords.append(clipped[0])
                        converging_coords.append(clipped[1])

                if on_screen:
                    vp_markers.append((vp_2d, True, "V.P. 消失点", "center"))
                else:
                    # 消失点落在视窗外：在视平线（或射线）与视窗边界交点处放朱红边缘提示
                    edge_pt = None
                    if horizon_seg is not None and abs(vp_dir.z) < 0.08:
                        ha, hb = horizon_seg
                        dist_a = math.hypot(ha[0] - vp_2d[0], ha[1] - vp_2d[1])
                        dist_b = math.hypot(hb[0] - vp_2d[0], hb[1] - vp_2d[1])
                        edge_pt = ha if dist_a < dist_b else hb
                    elif center_2d is not None:
                        clipped = _clip_segment_2d(center_2d, vp_2d, width, height, pad=4.0)
                        if clipped is not None:
                            edge_pt = clipped[1]
                    if edge_pt is not None:
                        ex = max(5.0, min(width - 5.0, edge_pt[0]))
                        ey = max(5.0, min(height - 5.0, edge_pt[1]))
                        if vp_2d[0] < width * 0.5:
                            vp_markers.append(((ex, ey), False, "← V.P. 消失点", "left"))
                        else:
                            vp_markers.append(((ex, ey), False, "V.P. 消失点 →", "right"))

        # 3. 内部透明结构：蓝铅虚线（顶/底面对角线 + 竖直中轴）
        blue_dash_coords = []
        for a_3d, b_3d in list(geom["diagonals"]) + [geom["center_axis"]]:
            pa = _project_point_2d(region, rv3d, a_3d, cam_loc, cam_fwd, is_persp)
            pb = _project_point_2d(region, rv3d, b_3d, cam_loc, cam_fwd, is_persp)
            if pa is None or pb is None:
                continue
            clipped = _clip_segment_2d(pa, pb, width, height)
            if clipped is not None:
                blue_dash_coords.extend(_dash_segment_2d(clipped[0], clipped[1], 6.0, 4.5))

        # 4. 方盒背面透明棱（细灰虚线）与可见主棱（2B 炭笔粗线）
        hidden_dash_coords = []
        for i, j in geom["hidden_edges"]:
            pi, pj = corners_2d[i], corners_2d[j]
            if pi is None or pj is None:
                continue
            clipped = _clip_segment_2d(pi, pj, width, height)
            if clipped is not None:
                hidden_dash_coords.extend(_dash_segment_2d(clipped[0], clipped[1], 6.0, 4.5))

        visible_solid_coords = []
        for i, j in geom["visible_edges"]:
            pi, pj = corners_2d[i], corners_2d[j]
            if pi is None or pj is None:
                continue
            clipped = _clip_segment_2d(pi, pj, width, height)
            if clipped is not None:
                visible_solid_coords.append(clipped[0])
                visible_solid_coords.append(clipped[1])

        # 5. 按层级绘制（底层辅助线 → 内部结构 → 可见轮廓 → 消失点标记 → 文字标签）
        gpu.state.blend_set("ALPHA")
        gpu.state.depth_test_set("NONE")
        try:
            shader = gpu.shader.from_builtin("UNIFORM_COLOR")
            shader.bind()

            if horizon_seg is not None:
                _draw_lines_2d(shader, COLOR_HORIZON, 1.5, [horizon_seg[0], horizon_seg[1]])

            _draw_lines_2d(shader, COLOR_CONVERGING, 1.1, converging_coords)
            _draw_lines_2d(shader, COLOR_PARALLEL_TICK, 1.0, parallel_tick_coords)
            _draw_lines_2d(shader, COLOR_BLUE_PENCIL, 1.2, blue_dash_coords)
            _draw_lines_2d(shader, COLOR_HIDDEN_EDGE, 1.2, hidden_dash_coords)
            _draw_lines_2d(shader, COLOR_VISIBLE_EDGE, 2.2, visible_solid_coords)

            for pt, on_screen, _, _ in vp_markers:
                _draw_vp_marker_2d(shader, pt, radius=4.5 if on_screen else 3.8, with_crosshair=on_screen)

            # 文字标签（blf 会重置内部 shader，每次调用 _draw_label_pill_2d 内部会重新 bind）
            if horizon_seg is not None:
                ha, hb = horizon_seg
                left_pt = ha if ha[0] <= hb[0] else hb
                _draw_label_pill_2d(shader, "视平线", left_pt[0] + 12.0, left_pt[1] + 8.0, width, height, font_size=12, align="left")

            for pt, on_screen, label_text, align in vp_markers:
                if on_screen:
                    lx, ly = pt[0], pt[1] + 12.0
                else:
                    # 视窗边缘的画外消失点标签放在视平线下方，避免与左侧「视平线」标签重叠
                    lx = pt[0] + (10.0 if align == "left" else -10.0)
                    ly = pt[1] - 28.0
                _draw_label_pill_2d(shader, label_text, lx, ly, width, height, font_size=12, align=align)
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


def _remove_handler(handle):
    if handle is not None:
        try:
            bpy.types.SpaceView3D.draw_handler_remove(handle, "WINDOW")
        except (ValueError, RuntimeError):
            pass


def clear():
    """安全注销所有旧 handler（POST_VIEW 与 POST_PIXEL）并清空状态；多次调用幂等无副作用。"""
    global _handler_view, _handler_pixel, _scene_ptr, _mode, _lesson_id
    _remove_handler(_handler_view)
    _remove_handler(_handler_pixel)
    _handler_view = None
    _handler_pixel = None
    _scene_ptr = None
    _mode = None
    _lesson_id = None
    _redraw()


deactivate = clear
unregister = clear


def activate(lesson_id, scene=None):
    """按关卡 ID 开启对应 3D 教学辅助线；无关卡或无头模式安全跳过。"""
    global _handler_view, _handler_pixel, _scene_ptr, _mode, _lesson_id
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

    if not getattr(bpy.app, "background", False):
        if mode == MODE_PERSPECTIVE:
            if _handler_view is not None:
                _remove_handler(_handler_view)
                _handler_view = None
            if _handler_pixel is None:
                _handler_pixel = bpy.types.SpaceView3D.draw_handler_add(_draw_pixel, (), "WINDOW", "POST_PIXEL")
        elif mode == MODE_LIGHT:
            if _handler_pixel is not None:
                _remove_handler(_handler_pixel)
                _handler_pixel = None
            if _handler_view is None:
                _handler_view = bpy.types.SpaceView3D.draw_handler_add(_draw_view, (), "WINDOW", "POST_VIEW")
        guide_hud.above_scene_overlays()
    _redraw()
    return mode


def current_mode():
    return _mode


def is_active():
    return _mode is not None
