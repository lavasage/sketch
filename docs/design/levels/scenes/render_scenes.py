"""出图：主页五阶段素描图与构图看图题。

用法（Windows，Git Bash）：

  blender -b apps/web/public/blender-lessons/studio-room-walk-around.blend --python render_scenes.py -- \
      --out <dir> --set stages

  blender -b <composition.blend> --factory-startup --python render_scenes.py -- \
      --out <dir> --set composition

两件事：

1. **五阶段**：起稿、结构、明暗、空间、完成。每张都从同一场景出两遍——一遍 EEVEE 灰度
   着色，一遍 Freestyle 线稿（独立可见线通道），再按阶段用不同的合成
   配方叠到纸色底上。全流程不需要手绘，重跑得到同样的图。
2. **构图看图题**：同一机位换焦距出三张，主体很小 / 约占一半 / 顶到纸边。

合成配方集中在 `STAGES` 里，改画面观感先改那张表。
"""

from collections import Counter
import json
import math
import os
import sys

import bpy
import numpy as np
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Vector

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


def line_pass(path, width, height):
    """让 Freestyle 在同一次可见性求解中处理轮廓、底边和布面转折。"""
    scene = setup(width, height)
    scene.render.use_freestyle = True
    layer = bpy.context.view_layer
    layer.use_freestyle = True
    settings = layer.freestyle_settings
    settings.as_render_pass = True
    settings.crease_angle = math.radians(135)
    lineset = settings.linesets[0] if settings.linesets else settings.linesets.new("Sketch")
    lineset.select_by_visibility = True
    lineset.visibility = "VISIBLE"
    lineset.select_silhouette = lineset.select_border = lineset.select_crease = True
    lineset.select_edge_mark = True
    if lineset.linestyle is None:
        lineset.linestyle = bpy.data.linestyles.new("SketchLine")
    lineset.linestyle.thickness = 1.8

    raised = []
    for obj in scene.objects:
        role = obj.get("sketch_role")
        if role in ("shape-cube", "shape-cone", "shape-cylinder"):
            mesh = obj.data
            bottom = min(v.co.z for v in mesh.vertices)
            for edge in mesh.edges:
                edge.use_freestyle_mark = all(mesh.vertices[i].co.z <= bottom + 1e-6 for i in edge.vertices)
            # 底面与布面共面会随机吞掉可见底边。仅在线通道分离 0.4 mm。
            raised.append((obj, obj.location.z))
            obj.location.z += 0.0004
        elif role == "drape":
            mesh = obj.data
            # 平铺布面的外周只被一个平面面片使用，排除内部三角扇的辐射边。
            flat_edges = Counter(
                key for face in mesh.polygons
                if all(abs(mesh.vertices[i].co.z) < 1e-6 for i in face.vertices)
                for key in face.edge_keys
            )
            for edge in mesh.edges:
                edge.use_freestyle_mark = flat_edges[edge.key] == 1

    previous_nodes = scene.use_nodes
    scene.use_nodes = True
    nodes = scene.node_tree.nodes
    output = next(n for n in nodes if n.type == "COMPOSITE")
    image_input = output.inputs["Image"]
    original = image_input.links[0].from_socket if image_input.is_linked else None
    layer_node = nodes.new("CompositorNodeRLayers")
    scene.node_tree.links.new(layer_node.outputs["Freestyle"], image_input)
    scene.render.image_settings.color_mode = "RGBA"
    try:
        render_to(path)
        return read_png(path)[:, :, 3]
    finally:
        for obj, z in raised:
            obj.location.z = z
        nodes.remove(layer_node)
        if original:
            scene.node_tree.links.new(original, image_input)
        scene.use_nodes = previous_nodes
        layer.update()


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
    integral = padded.cumsum(0, dtype=np.float64).cumsum(1)
    integral = np.pad(integral, ((1, 0), (1, 0)), mode="constant")
    height, width = field.shape
    size = 2 * radius + 1
    total = (
        integral[size : size + height, size : size + width]
        - integral[0:height, size : size + width]
        - integral[size : size + height, 0:width]
        + integral[0:height, 0:width]
    )
    return (total / (size * size)).astype(field.dtype)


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


def project(scene, point, width, height):
    """世界坐标 → 像素坐标。返回 (x, y)，y 从上往下。"""
    camera = scene.camera
    coords = world_to_camera_view(scene, camera, point)
    return (coords.x * width, (1.0 - coords.y) * height)


def construction_overlay(scene, width, height):
    """只在本物体可见的部分画蓝铅中轴与球体前半圈纬线。"""
    canvas = np.zeros((height, width), dtype=np.float32)
    camera = scene.camera.matrix_world.translation
    depsgraph = bpy.context.evaluated_depsgraph_get()

    def guide(owner, start, end, dashed=False):
        a, b = (project(scene, p, width, height) for p in (start, end))
        length = math.dist(a, b)
        steps = max(1, math.ceil(length * 2))
        for i in range(steps + 1):
            t = i / steps
            if dashed and t * length % (height / 75) > height / 130:
                continue
            point = start.lerp(end, t)
            hit, _, _, _, first, _ = scene.ray_cast(depsgraph, camera, (point - camera).normalized())
            if not hit or first != owner:
                continue
            x, y = (round(v) for v in project(scene, point, width, height))
            if 1 <= x < width - 1 and 1 <= y < height - 1:
                canvas[y - 1:y + 1, x - 1:x + 1] = 0.8

    for obj in scene.objects:
        role = obj.get("sketch_role")
        if role not in ("shape-cube", "shape-cylinder", "shape-sphere", "shape-cone"):
            continue
        centre = obj.matrix_world.translation
        half_axis = Vector((0, 0, obj.dimensions.z / 2))
        guide(obj, centre - half_axis, centre + half_axis, dashed=True)
        if role == "shape-sphere":
            radius = obj.dimensions.x / 2
            points = [
                centre + radius * Vector((math.cos(i * math.tau / 96), math.sin(i * math.tau / 96), 0))
                for i in range(97)
            ]
            for a, b in zip(points, points[1:]):
                mid = (a + b) / 2
                if (mid - centre).dot(camera - mid) > 0:
                    guide(obj, a, b)
    return box_blur(canvas, 1)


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
    tooth = paper_tooth((height, width))
    lines = graphite(line_pass(lines_path, width, height), tooth)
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
        line_field = np.clip(lines * line_depth, 0.0, 1.0)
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
