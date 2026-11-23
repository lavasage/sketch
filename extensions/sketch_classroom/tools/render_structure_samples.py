"""结构样件的近距取证：把当关新增件框满画面，渲 front／side／three-quarter 三个方向。

用法（真实 Blender 后台）：

    blender --background --python extensions/sketch_classroom/tools/render_structure_samples.py -- \
        --samples <样件目录> --out <输出目录>

只帧选带 `sketch_role` 的对象（学生新建件），不帧场景里原有的静物台与墙，
这样接缝、内腔、倒角这些要看的地方才够大。
"""

import argparse
import sys
from pathlib import Path

import bpy
from mathutils import Vector

ROLE_ATTR = "sketch_role"
VIEWS = {
    # 正视与侧视要几乎与台面齐平：略高的角度会把 3 厘米的悬空缝挡住。
    "front": (0.0, -1.0, 0.04),
    "side": (1.0, 0.0, 0.04),
    "three-quarter": (0.7, -0.8, 0.55),
}
RESOLUTION = 800
SAMPLES = 24


def framed_bounds():
    corners = [
        obj.matrix_world @ Vector(corner)
        for obj in bpy.context.scene.objects
        if obj.type == "MESH" and ROLE_ATTR in obj
        for corner in obj.bound_box
    ]
    if not corners:
        return None
    low = Vector(min(point[axis] for point in corners) for axis in range(3))
    high = Vector(max(point[axis] for point in corners) for axis in range(3))
    return low, high


def render(path, outdir, name):
    bpy.ops.wm.open_mainfile(filepath=str(path))
    bounds = framed_bounds()
    if bounds is None:
        print(f"SKIP {name}: 没有学生新建件")
        return 0
    low, high = bounds
    center = (low + high) / 2
    radius = max((high - low).length / 2, 0.02)

    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE_NEXT"
    scene.render.resolution_x = RESOLUTION
    scene.render.resolution_y = RESOLUTION
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.eevee.taa_render_samples = SAMPLES

    written = 0
    for view, direction in VIEWS.items():
        camera_data = bpy.data.cameras.new(f"QA {view}")
        camera_data.lens = 45.0
        camera = bpy.data.objects.new(f"QA {view}", camera_data)
        scene.collection.objects.link(camera)
        camera.location = center + Vector(direction).normalized() * (radius * 3.4)
        target = bpy.data.objects.new(f"QA {view} target", None)
        target.location = center
        scene.collection.objects.link(target)
        tracking = camera.constraints.new(type="TRACK_TO")
        tracking.target = target
        tracking.track_axis = "TRACK_NEGATIVE_Z"
        tracking.up_axis = "UP_Y"
        scene.camera = camera
        scene.render.filepath = str(outdir / f"{name}-{view}.png")
        bpy.ops.render.render(write_still=True)
        written += 1
        bpy.data.objects.remove(camera, do_unlink=True)
        bpy.data.objects.remove(target, do_unlink=True)
    print(f"VIEWS {name} {written}")
    return written


def main(argv):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--samples", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    options = parser.parse_args(argv[sys.argv.index("--") + 1:])
    options.out.mkdir(parents=True, exist_ok=True)
    files = sorted(options.samples.resolve().glob("structure-*.blend"))
    total = sum(render(path, options.out.resolve(), path.stem) for path in files)
    print(f"STRUCTURE-VIEWS {len(files)} samples, {total} images -> {options.out}")


if __name__ == "__main__":
    main(sys.argv)
