"""素材指定视角取证：把静物从三个固定方向各渲一张，供 QA 核对内腔、书脊等视角特征。

用法（真实 Blender 后台）：

    blender --background --python extensions/sketch_classroom/tools/render_asset_views.py \
        -- --assets extensions/sketch_classroom/still-life-assets --out <输出目录> \
           [--only pottery-jar,book]

视角口径（与教室里的观察习惯一致）：
- `front`：从 -Y 正对台面看（书脊朝右）；
- `side`：从 +X 看（书脊对着镜头，用来看书脊倒角）；
- `three-quarter`：从 -Y+X 略高俯视（用来看陶罐内腔与口沿厚度）。
只读素材、不改原文件；每张图 800×800，EEVEE 16 采样，够看清形体。
"""

import argparse
import math
import sys
from pathlib import Path

import bpy
from mathutils import Vector

VIEWS = {
    # 方向向量（相机相对目标的方向）、仰角修正、用途说明
    "front": {"direction": (0.0, -1.0, 0.22), "purpose": "正视：整体比例与书脊朝向"},
    "side": {"direction": (1.0, 0.0, 0.22), "purpose": "侧视：书脊倒角与罐口收边"},
    "three-quarter": {"direction": (0.75, -0.85, 0.62), "purpose": "斜俯视：陶罐内腔与口沿厚度"},
}
RESOLUTION = 800
SAMPLES = 16


def mesh_bounds():
    corners = [
        obj.matrix_world @ Vector(corner)
        for obj in bpy.context.scene.objects
        if obj.type == "MESH"
        for corner in obj.bound_box
    ]
    if not corners:
        return None
    low = Vector(min(point[axis] for point in corners) for axis in range(3))
    high = Vector(max(point[axis] for point in corners) for axis in range(3))
    return low, high


def ensure_light_and_world():
    """素材本身不带灯：补一盏太阳光和一个中性灰环境，出图只求形体清楚。"""
    scene = bpy.context.scene
    if not any(obj.type == "LIGHT" for obj in scene.objects):
        light_data = bpy.data.lights.new("QA Sun", type="SUN")
        light_data.energy = 3.0
        light = bpy.data.objects.new("QA Sun", light_data)
        light.rotation_euler = (math.radians(52), 0.0, math.radians(35))
        scene.collection.objects.link(light)
    world = scene.world or bpy.data.worlds.new("QA World")
    scene.world = world
    world.use_nodes = True
    background = next((node for node in world.node_tree.nodes if node.type == "BACKGROUND"), None)
    if background is not None:
        background.inputs[0].default_value = (0.05, 0.05, 0.06, 1.0)
        background.inputs[1].default_value = 1.0


def place_camera(center, radius, direction):
    camera_data = bpy.data.cameras.new("QA Camera")
    # 45mm + 3.4 倍包围球半径：书这类扁长物件在侧视时不会顶到画框。
    camera_data.lens = 45.0
    camera = bpy.data.objects.new("QA Camera", camera_data)
    bpy.context.scene.collection.objects.link(camera)
    offset = Vector(direction).normalized() * (radius * 3.4)
    camera.location = center + offset
    tracking = camera.constraints.new(type="TRACK_TO")
    target = bpy.data.objects.new("QA Target", None)
    target.location = center
    bpy.context.scene.collection.objects.link(target)
    tracking.target = target
    tracking.track_axis = "TRACK_NEGATIVE_Z"
    tracking.up_axis = "UP_Y"
    bpy.context.scene.camera = camera
    return camera, target


def render_asset(path, outdir, name):
    bpy.ops.wm.open_mainfile(filepath=str(path))
    bounds = mesh_bounds()
    if bounds is None:
        print(f"SKIP {name}: 没有网格对象")
        return []
    low, high = bounds
    center = (low + high) / 2
    radius = max((high - low).length / 2, 0.03)

    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE_NEXT"
    scene.render.resolution_x = RESOLUTION
    scene.render.resolution_y = RESOLUTION
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.eevee.taa_render_samples = SAMPLES
    ensure_light_and_world()

    written = []
    for view, spec in VIEWS.items():
        camera, target = place_camera(center, radius, spec["direction"])
        scene.render.filepath = str(outdir / f"{name}-{view}.png")
        bpy.ops.render.render(write_still=True)
        written.append(scene.render.filepath)
        print(f"VIEW {name} {view} -> {scene.render.filepath}")
        bpy.data.objects.remove(camera, do_unlink=True)
        bpy.data.objects.remove(target, do_unlink=True)
    return written


def main(argv):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--assets", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--only", default="", help="逗号分隔的素材名（不含 asset- 前缀），默认全部")
    options = parser.parse_args(argv[sys.argv.index("--") + 1:])

    options.out.mkdir(parents=True, exist_ok=True)
    wanted = [item.strip() for item in options.only.split(",") if item.strip()]
    files = sorted(options.assets.resolve().glob("asset-*.blend"))
    if wanted:
        files = [path for path in files if path.stem.replace("asset-", "") in wanted]
    if not files:
        raise SystemExit("没有匹配的素材")

    total = 0
    for path in files:
        name = path.stem.replace("asset-", "")
        total += len(render_asset(path, options.out.resolve(), name))
    print(f"VIEWS {len(files)} assets, {total} images -> {options.out}")


if __name__ == "__main__":
    main(sys.argv)
