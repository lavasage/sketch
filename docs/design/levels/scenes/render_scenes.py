"""出图：主页五阶段素描图与构图看图题。

用法（Windows，Git Bash）：

  blender -b <still-life.blend> --factory-startup --python render_scenes.py -- \
      --out <dir> --set stages

  blender -b <composition.blend> --factory-startup --python render_scenes.py -- \
      --out <dir> --set composition

两件事：

1. **五阶段**：起稿、结构、明暗、空间、完成。每张都从同一场景出两遍——一遍 EEVEE 灰度
   着色，一遍 Freestyle 线稿（film_transparent，线落在 alpha 里），再按阶段用不同的合成
   配方叠到纸色底上。全流程不需要手绘，重跑得到同样的图。
2. **构图看图题**：同一机位换焦距出三张，主体很小 / 约占一半 / 顶到纸边。

合成配方集中在 `STAGES` 里，改画面观感先改那张表。
"""

import json
import math
import os
import sys

import bpy
import numpy as np
from bpy_extras.object_utils import world_to_camera_view

# 纸色与铅笔色。纸偏暖、铅笔偏冷，两者一压才有"画在纸上"的意思。
PAPER = np.array([0.955, 0.945, 0.915], dtype=np.float32)
GRAPHITE = np.array([0.16, 0.16, 0.18], dtype=np.float32)
# 结构辅助线用蓝铅：比石墨线更醒目，学生一眼能分出「结构」这一步多出来的东西。
CONSTRUCTION = np.array([0.30, 0.38, 0.52], dtype=np.float32)

STAGES = [
    # id, 中文名, 着色权重, 线稿深度, 纸纹强度, 空间虚实, 调子曲线, 量化级数, 结构线
    # 每张只讲一件事，相邻两张要能一眼分开（P0-39）：
    #   起稿＝只有形体的线；结构＝同一套线＋蓝铅辅助线；明暗＝三大面色块；
    #   空间＝色块＋前后虚实；完成＝整幅素描（连续调子、细线、边缘过渡）。
    ("outline", "起稿", 0.00, 1.00, 0.28, 0.0, 1.0, 0, 0.0),
    ("structure", "结构", 0.55, 0.92, 0.28, 0.0, 1.0, 0, 1.00),
    ("value", "明暗", 1.00, 0.10, 0.26, 0.0, 1.85, 3, 0.0),
    ("space", "空间", 0.95, 0.08, 0.24, 1.0, 1.75, 3, 0.0),
    ("finish", "完成", 1.00, 0.30, 0.20, 0.30, 1.70, 0, 0.0),
]


def args():
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    parsed = {"out": ".", "set": "stages", "width": "1200"}
    index = 0
    while index < len(argv):
        parsed[argv[index].lstrip("-")] = argv[index + 1]
        index += 2
    return parsed


# ---------------------------------------------------------------- 渲染通道


def setup(width, height, samples=48):
    scene = bpy.context.scene
    scene.render.resolution_x = width
    scene.render.resolution_y = height
    scene.render.resolution_percentage = 100
    scene.render.engine = "BLENDER_EEVEE_NEXT"
    scene.render.film_transparent = False
    scene.render.use_freestyle = False
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"
    scene.render.image_settings.color_depth = "8"
    try:
        scene.eevee.taa_render_samples = samples
    except Exception:
        pass
    return scene


def render_to(path):
    bpy.context.scene.render.filepath = path
    bpy.ops.render.render(write_still=True)


def read_png(path):
    """把渲染结果读成 0..1 的 float 数组。走 bpy 读图，避免依赖外部图像库。"""
    image = bpy.data.images.load(path, check_existing=False)
    try:
        width, height = image.size
        buffer = np.empty(width * height * 4, dtype=np.float32)
        image.pixels.foreach_get(buffer)
        return buffer.reshape(height, width, 4)[::-1]  # Blender 自下而上，翻成图像顺序
    finally:
        bpy.data.images.remove(image)


def shading_pass(path, width, height):
    scene = setup(width, height)
    scene.render.film_transparent = False
    scene.render.use_freestyle = False
    render_to(path)
    return read_png(path)


def line_pass(path, width, height, thickness, contour_only=False):
    """线稿：同一场景再出一遍，只多开 Freestyle。

    不靠 alpha 取线——EEVEE 存出来的 RGBA 是整片不透明的（实测 alpha 恒为 1），
    所以改成把这一遍与纯着色那遍相减：被线压暗的像素就是线。

    `contour_only` 只画外轮廓与边界，用于「起稿」那一张：那一步学生只该看到形。
    """
    # 采样数与着色那遍保持一致：两遍若差一个采样，阴影里的噪点会被当成线。
    scene = setup(width, height, samples=48)
    scene.render.film_transparent = False
    scene.render.use_freestyle = True
    view_layer = bpy.context.view_layer
    view_layer.use_freestyle = True
    settings = view_layer.freestyle_settings
    if not settings.linesets:
        settings.linesets.new("Sketch")
    lineset = settings.linesets[0]
    if lineset.linestyle is None:
        lineset.linestyle = bpy.data.linestyles.new("SketchLine")
    for flag in ("select_silhouette", "select_border", "select_crease"):
        setattr(lineset, flag, not contour_only or flag != "select_crease")
    lineset.select_edge_mark = False
    # 只认硬折边（立方体的棱）。衬布上的软褶约 170°，不该被画成线。
    settings.crease_angle = math.radians(135.0)
    lineset.linestyle.color = (0.0, 0.0, 0.0)
    lineset.linestyle.thickness = thickness
    render_to(path)
    return luma(read_png(path))


def line_weight(shade, lined, depth=0.32):
    """两遍相减得到线：着色被压暗的地方就是线，再按深度拉成 0..1 的权重。"""
    drop = np.clip((shade - lined) / depth, 0.0, 1.0)
    # 线通常只有一两个像素，先模糊一点再抬高对比，避免锯齿，也不至于糊成灰雾。
    soft = box_blur(drop, 1)
    return np.clip(soft * 1.35, 0.0, 1.0)


def line_weight(shade, lined, depth=0.32):
    """两遍相减得到线：着色被压暗的地方就是线，再按深度拉成 0..1 的权重。"""
    drop = np.clip((shade - lined) / depth, 0.0, 1.0)
    # 线通常只有一两个像素，先模糊一点再抬高对比，避免锯齿，也不至于糊成灰雾。
    soft = box_blur(drop, 1)
    return np.clip(soft * 1.35, 0.0, 1.0)


def contact_overlay(scene, width, height):
    """落桌那一圈线：Freestyle 不给，得自己画。

    形体的底面正好落在台面上，那条底边在视图图里既不算外轮廓也不算折边，
    Freestyle 一条都不画——学生看到的方体、圆柱、圆锥是悬在纸上的，底下缺线。

    这里按几何自己补：方体补底面的四条棱，圆柱与圆锥补底圆的**朝向相机那半边**
    （背面的半圈被形体挡住，画出来就成了透视透明）。
    """
    canvas = np.zeros((height, width), dtype=np.float32)
    from mathutils import Vector

    camera_position = scene.camera.matrix_world.translation.copy()

    def role(name):
        for obj in scene.objects:
            if obj.get("sketch_role") == name:
                return obj
        return None

    def visible(mid, centre):
        """这一段是不是朝着相机的一侧。"""
        return (mid - centre).dot(camera_position - centre) > 0.0

    def rim(centre, half, radius, segments):
        low = centre.z - half
        points = []
        if radius is None:
            # 方体：底面四边形
            for sx, sy in ((1, 1), (-1, 1), (-1, -1), (1, -1), (1, 1)):
                points.append(Vector((centre.x + sx * half, centre.y + sy * half, low)))
        else:
            for step in range(segments + 1):
                angle = step / float(segments) * math.tau
                points.append(
                    Vector(
                        (
                            centre.x + math.cos(angle) * radius,
                            centre.y + math.sin(angle) * radius,
                            low,
                        )
                    )
                )
        for index in range(len(points) - 1):
            start, end = points[index], points[index + 1]
            mid = (start + end) * 0.5
            if not visible(mid, centre):
                continue
            draw_line(
                canvas,
                project(scene, start, width, height),
                project(scene, end, width, height),
                1.0,
                1.6,
                0.62,
                wobble=0.35,
                seed=0.4,
            )

    cube = role("shape-cube")
    if cube is not None:
        centre = Vector(cube.matrix_world.translation)
        rim(centre, cube.dimensions.z * 0.5, None, 0)

    for name in ("shape-cylinder", "shape-cone"):
        obj = role(name)
        if obj is None:
            continue
        centre = Vector(obj.matrix_world.translation)
        rim(centre, obj.dimensions.z * 0.5, obj.dimensions.x * 0.5, 96)
    return canvas


# ---------------------------------------------------------------- 合成工具


def luma(rgba):
    return rgba[:, :, :3] @ np.array([0.2126, 0.7152, 0.0722], dtype=np.float32)


def normalize(field, bright=0.92):
    """把着色按亮部归一：受光面当成纸白，暗部才往下压，整张纸不会被罩成灰。"""
    reference = float(np.quantile(field, bright))
    if reference <= 1e-6:
        return field
    return np.clip(field / reference, 0.0, 1.0)


def box_blur(field, radius):
    """积分图版方框模糊，半径按像素给。够用且不引第三方库。"""
    if radius <= 0:
        return field
    padded = np.pad(field, radius, mode="edge")
    integral = padded.cumsum(0).cumsum(1)
    integral = np.pad(integral, ((1, 0), (1, 0)), mode="constant")
    height, width = field.shape
    size = 2 * radius + 1
    total = (
        integral[size : size + height, size : size + width]
        - integral[0:height, size : size + width]
        - integral[size : size + height, 0:width]
        + integral[0:height, 0:width]
    )
    return total / (size * size)


def posterize(field, levels):
    """把连续调子压成几块面：明暗与空间那两张只讲三大面，越干脆越像课堂示范。

    最暗一块不压到黑（0.28），最亮一块不到纸白（0.97），留出铅笔能到的范围。
    """
    if levels <= 0:
        return field
    edges = np.linspace(0.0, 1.0, levels + 1)
    values = np.linspace(0.28, 0.97, levels).astype(np.float32)
    index = np.clip(np.digitize(field, edges[1:-1]), 0, levels - 1)
    return box_blur(values[index].astype(np.float32), 1)


TOOTH_CACHE = {}


def paper_tooth(shape, seed=20261118):
    """纸的牙口：细颗粒 + 纸浆纤维 + 低频起伏，-1..1。

    铅笔是「蹭在纸的凸处」才挂住的，所以这张图既要做纸纹，也要拿来打断笔触：
    线条乘上它以后会自然断续、起灰，比均匀的实线像素描。
    """
    key = (shape, seed)
    if key in TOOTH_CACHE:
        return TOOTH_CACHE[key]
    rng = np.random.default_rng(seed)
    height, width = shape
    fine = rng.normal(0.0, 1.0, shape).astype(np.float32)
    # 纸浆纤维：把一条窄噪声横向拉长，看出「丝」的方向感。
    strip = rng.normal(0.0, 1.0, (height, max(2, width // 40))).astype(np.float32)
    fibres = np.repeat(strip, 40, axis=1)[:, :width]
    if fibres.shape[1] < width:
        fibres = np.pad(fibres, ((0, 0), (0, width - fibres.shape[1])), mode="edge")
    coarse = rng.normal(0.0, 1.0, (height // 6 + 2, width // 6 + 2)).astype(np.float32)
    coarse = np.kron(coarse, np.ones((6, 6), dtype=np.float32))[:height, :width]
    tooth = 0.58 * fine + 0.30 * box_blur(fibres, 1) + 0.12 * box_blur(coarse, 2)
    tooth = tooth / (np.abs(tooth).max() + 1e-6)
    TOOTH_CACHE[key] = tooth
    return tooth


def graphite(lines, tooth, pressure_gain=0.85):
    """把硬边线变成铅笔线：按笔段压出轻重，再让纸牙口把线条打断。

    轻重来自「这条线有多长、周围还有多少线」——沿一条长线中段更重、端点更轻，
    孤立的噪点几乎压不出来，正好是铅笔起收笔的样子。
    """
    soft = box_blur(lines, 22)
    peak = float(soft.max())
    if peak <= 1e-6:
        return lines
    pressure = 0.55 + pressure_gain * (soft / peak)
    grit = np.clip(1.0 + 0.42 * tooth, 0.0, 1.5)
    return np.clip(lines * pressure * grit, 0.0, 1.0)


def pencil_finish(stroke, second=0.32, soft=0.45, shift=1):
    """再落一笔：主线旁边补一道更淡的重线，再整体柔化一点。

    真实铅笔不是一条等宽黑线：手上会回来补第二遍，边缘也带点石墨的灰。
    这一步不改形体，只改线的手感。
    """
    if second <= 0.0:
        mixed = stroke
    else:
        shifted = np.zeros_like(stroke)
        shifted[shift:, shift:] = stroke[:-shift, :-shift]
        mixed = np.clip(stroke + shifted * second, 0.0, 1.0)
    return np.clip(mixed * (1.0 - soft) + box_blur(mixed, 1) * soft, 0.0, 1.0)


PENCIL = {
    # 起稿用 2H：线淡、看得见纸；结构是 HB 加蓝铅辅助；后三张线只是收边。
    "outline": {"second": 0.55, "soft": 0.55},
    "structure": {"second": 0.42, "soft": 0.45},
    "value": {"second": 0.25, "soft": 0.35},
    "space": {"second": 0.22, "soft": 0.35},
    "finish": {"second": 0.30, "soft": 0.30},
}


def paper_grain(shape, strength, seed=20261118):
    """纸纹：低频起伏加一点细颗粒。固定种子，重跑完全一样。"""
    rng = np.random.default_rng(seed)
    coarse = rng.normal(0.0, 1.0, (shape[0] // 8 + 2, shape[1] // 8 + 2)).astype(np.float32)
    coarse = np.kron(coarse, np.ones((8, 8), dtype=np.float32))[: shape[0], : shape[1]]
    fine = rng.normal(0.0, 1.0, shape).astype(np.float32)
    grain = 0.7 * box_blur(coarse, 2) + 0.3 * fine
    grain = grain / (np.abs(grain).max() + 1e-6)
    return 1.0 + grain * strength * 0.06


def draw_line(canvas, start, end, color, width=1.0, alpha=0.5, dashed=False, wobble=0.0, seed=0.0):
    """在画布上画一条细线；`wobble` 给一点手抖，让辅助线不像 CAD 画的。"""
    height, width_px = canvas.shape[:2]
    length = math.hypot(end[0] - start[0], end[1] - start[1])
    steps = max(2, int(length * 2))
    for index in range(steps + 1):
        t = index / steps
        if dashed and (t * 100) % 14 > 8:
            continue
        drift_x = math.sin(t * 9.0 + seed) * wobble
        drift_y = math.cos(t * 7.0 + seed * 1.7) * wobble
        x = start[0] + (end[0] - start[0]) * t + drift_x
        y = start[1] + (end[1] - start[1]) * t + drift_y
        # 压力随笔画走：中段略重、起收笔轻。
        pressure = alpha * (0.78 + 0.22 * math.sin(math.pi * t))
        if not (0 <= x < width_px and 0 <= y < height):
            continue
        radius = max(0, int(round(width / 2.0)))
        x0, x1 = max(0, int(x) - radius), min(width_px, int(x) + radius + 1)
        y0, y1 = max(0, int(y) - radius), min(height, int(y) + radius + 1)
        canvas[y0:y1, x0:x1] = canvas[y0:y1, x0:x1] * (1 - pressure) + color * pressure


def project(scene, point, width, height):
    """世界坐标 → 像素坐标。返回 (x, y)，y 从上往下。"""
    camera = scene.camera
    coords = world_to_camera_view(scene, camera, point)
    return (coords.x * width, (1.0 - coords.y) * height)


def construction_overlay(scene, width, height):
    """结构阶段的辅助线：形体中轴、球体等分椭圆、接触线、竖向延长线。

    画布是"线的覆盖度"，所以从 0 起画；画成 1 再往上叠，会让整张图被辅助色糊满。
    """
    canvas = np.zeros((height, width), dtype=np.float32)
    from mathutils import Vector

    def role(name):
        for obj in scene.objects:
            if obj.get("sketch_role") == name:
                return obj
        return None

    def axis_mark(obj, top_extra=0.0):
        location = obj.matrix_world.translation
        half = obj.dimensions.z / 2.0
        low = project(scene, Vector((location.x, location.y, location.z - half)), width, height)
        high = project(scene, Vector((location.x, location.y, location.z + half + top_extra)), width, height)
        draw_line(canvas, low, high, 1.0, 1.4, 0.55, dashed=True, wobble=0.6, seed=1.7)

    for name, extra in (("shape-cone", 0.35), ("shape-cylinder", 0.2), ("shape-cube", 0.25)):
        obj = role(name)
        if obj is not None:
            axis_mark(obj, extra)

    sphere = role("shape-sphere")
    if sphere is not None:
        centre = sphere.matrix_world.translation
        radius = sphere.dimensions.x / 2.0
        points = []
        for step in range(25):
            angle = step / 24.0 * math.tau
            point = (
                centre.x + math.cos(angle) * radius,
                centre.y,
                centre.z + math.sin(angle) * radius,
            )
            points.append(project(scene, Vector(point), width, height))
        for index in range(len(points) - 1):
            draw_line(canvas, points[index], points[index + 1], 1.0, 1.4, 0.50, wobble=0.5, seed=0.9)
        axis_mark(sphere, radius * 0.4)

    # 落点横线：只在每件物体的接触点两侧拉一小段。整幅拉通会从球体中间穿过去，
    # 反而看不出"谁站在哪里"。
    for name, half in (("shape-cone", 0.85), ("shape-cube", 1.05), ("shape-sphere", 1.15), ("shape-cylinder", 0.7)):
        obj = role(name)
        if obj is None:
            continue
        centre = obj.matrix_world.translation
        left = project(scene, Vector((centre.x - half, centre.y, 0.0)), width, height)
        right = project(scene, Vector((centre.x + half, centre.y, 0.0)), width, height)
        draw_line(canvas, left, right, 1.0, 1.4, 0.45, wobble=0.4, seed=2.6)
    return canvas


def compose(stage_id, shade, lines, construction, paper_strength, space_mix, gamma=1.0):
    """按阶段配方合成。返回 0..1 的 RGB。

    `gamma` 是调子曲线：素描靠明暗层次说话，一张高亮无灰的渲染直接当明暗图会显得脸色发白，
    所以明暗／空间／完成三张用大于 1 的指数把暗部压下去，亮部保持纸白。
    """
    height, width = lines.shape

    value = np.clip(shade, 0.0, 1.0) ** gamma
    value = 0.18 + value * 0.82
    if space_mix > 0.0:
        # 空间：越往上（越远）越糊越亮，前面的形体保持深、实。
        # 系数比「明暗」那张明显更重，两张并排时一眼能看出虚实差。
        depth = np.linspace(1.0, 0.0, height, dtype=np.float32)[:, None]
        far = box_blur(value, 16)
        # 远处：更糊更亮（空气透视）；近处：压深一档，前后才分得开。
        value = value * (1.0 - space_mix * depth * 0.92) + far * (space_mix * depth * 0.92)
        value = value * (1.0 - space_mix * depth * 0.55) + (space_mix * depth * 0.55)
        value = value * (1.0 - (1.0 - depth) * space_mix * 0.22)

    base = PAPER[None, None, :] * value[:, :, None]
    tooth = paper_tooth((height, width))
    stroke = lines[:, :, None] if lines.ndim == 2 else lines
    # 铅笔：压出轻重、被纸牙口打断；石墨色带一点点冷，和暖纸分开。
    pencil = np.clip(stroke * (1.0 + 0.16 * tooth[:, :, None]), 0.0, 1.0)
    image = base * (1.0 - pencil * 0.88) + GRAPHITE[None, None, :] * (pencil * 0.88)

    if construction is not None:
        overlay = np.clip(construction[:, :, None] * (1.0 + 0.22 * tooth[:, :, None]), 0.0, 1.0)
        # 结构线叠到 0.8：单独一步只多这一层，得让学生一眼看出来多的是什么。
        image = image * (1.0 - overlay * 0.80) + CONSTRUCTION[None, None, :] * (overlay * 0.80)

    grain = 1.0 + tooth * paper_strength * 0.09
    image = image * grain[:, :, None]
    return np.clip(image, 0.0, 1.0)


def write_png(path, image):
    height, width = image.shape[:2]
    rgba = np.ones((height, width, 4), dtype=np.float32)
    rgba[:, :, :3] = image
    buffer = rgba[::-1].reshape(-1)  # 翻回 Blender 的自下而上
    out = bpy.data.images.new("out", width=width, height=height, alpha=False)
    out.pixels.foreach_set(buffer)
    out.file_format = "PNG"
    out.filepath_raw = path
    out.save()
    bpy.data.images.remove(out)


def write_jpg(path, image, quality=92):
    height, width = image.shape[:2]
    rgba = np.ones((height, width, 4), dtype=np.float32)
    rgba[:, :, :3] = image
    buffer = rgba[::-1].reshape(-1)
    out = bpy.data.images.new("out", width=width, height=height, alpha=False)
    out.pixels.foreach_set(buffer)
    out.file_format = "JPEG"
    out.filepath_raw = path
    scene = bpy.context.scene
    previous = scene.render.image_settings.file_format
    scene.render.image_settings.file_format = "JPEG"
    scene.render.image_settings.quality = quality
    out.save()
    scene.render.image_settings.file_format = previous
    bpy.data.images.remove(out)


# ---------------------------------------------------------------- 两套图


def render_stages(out_dir, width=1200, height=900):
    scene = bpy.context.scene
    record = []
    shading_path = os.path.join(out_dir, "_shading.png")
    lines_path = os.path.join(out_dir, "_lines.png")

    raw_shade = luma(shading_pass(shading_path, width, height))
    # 一套线：外轮廓 + 边界 + 硬折边，落桌那一圈也在里面。起稿只上这套线，
    # 结构再叠蓝铅辅助线，后面几张按阶段把线压淡。
    lines = line_weight(raw_shade, line_pass(lines_path, width, height, 1.8))
    # Freestyle 不画「落桌那一圈」，按几何补上，否则方体、圆柱、圆锥都像悬空的。
    contact = contact_overlay(scene, width, height)
    # 铅笔化：压出轻重、被纸牙口打断，两张都走同一条处理，风格才一致。
    tooth = paper_tooth((height, width))
    lines = graphite(lines, tooth)
    contact = graphite(contact, tooth, pressure_gain=0.5)
    shade = normalize(raw_shade)
    construction = construction_overlay(scene, width, height)

    for index, stage in enumerate(STAGES):
        (
            stage_id,
            title,
            shade_mix,
            line_depth,
            paper,
            space,
            gamma,
            bands,
            structure,
        ) = stage
        # 起稿与结构这两张，形体只留很淡的着色，靠线立住形。
        value = 1.0 - (1.0 - shade) * shade_mix
        value = posterize(value, bands)
        line_field = np.clip((lines + contact) * line_depth, 0.0, 1.0)
        config = PENCIL.get(stage_id, {})
        line_field = pencil_finish(
            line_field,
            second=config.get("second", 0.3),
            soft=config.get("soft", 0.4),
        )
        overlay = construction * structure if structure > 0.0 else None
        image = compose(stage_id, value, line_field, overlay, paper, space, gamma)
        image = np.clip(image, 0.0, 1.0)
        path = os.path.join(out_dir, "still-life-%s.jpg" % stage_id)
        write_jpg(path, image)
        record.append(
            {
                "stage": stage_id,
                "title": title,
                "file": os.path.basename(path),
                "order": index,
                "bands": bands,
            }
        )

    for temporary in (shading_path, lines_path):
        try:
            os.remove(temporary)
        except OSError:
            pass
    return record


def render_composition(out_dir, width=1200, height=900):
    """三张看图题：24 / 57 / 85 毫米。57 是关卡配置里"约占一半"的参考解。"""
    scene = bpy.context.scene
    camera = scene.camera
    origin = camera.data.lens
    record = []
    for suffix, lens, note in (
        ("small", 24.0, "主体很小"),
        ("fit", 57.0, "主体约占一半"),
        ("full", 85.0, "顶到纸边"),
    ):
        camera.data.lens = lens
        path = os.path.join(out_dir, "_composition-%s.png" % suffix)
        shading_pass(path, width, height)
        image = read_png(path)
        value = np.clip(luma(image), 0.0, 1.0)
        write_jpg(os.path.join(out_dir, "composition-%s.jpg" % suffix), image[:, :, :3])
        record.append(
            {"id": "composition-%s" % suffix, "lens": lens, "note": note, "file": "composition-%s.jpg" % suffix, "meanValue": float(value.mean())}
        )
        os.remove(path)
    camera.data.lens = origin
    return record


def main():
    options = args()
    out_dir = os.path.abspath(options["out"])
    os.makedirs(out_dir, exist_ok=True)
    width = int(options.get("width", 1200))
    height = int(options.get("height", 900))
    others = []
    if options["set"] in ("stages", "all"):
        others.append(render_stages(out_dir, width, height))
    if options["set"] in ("composition", "all"):
        others.append(render_composition(out_dir, width, height))
    print("RENDER_JSON_BEGIN")
    print(json.dumps(others, ensure_ascii=False))
    print("RENDER_JSON_END")


if __name__ == "__main__":
    main()
