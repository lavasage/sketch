"""按现有石膏几何体示范图的黑白灰口径，批量渲染画室素材。"""

import argparse
import json
import math
import sys
from pathlib import Path

import bpy
from mathutils import Euler, Quaternion, Vector

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from build_studio import PLASTER, link, mesh_box, mesh_uv_sphere, principled
from build_studio_room import neutral


VARIANTS = (
    "studio-room-walk-around",
    "studio-room",
    "studio-room-composition-sample",
    "studio-room-light",
)


def render(scene, target):
    scene.render.engine = "BLENDER_EEVEE_NEXT"
    scene.render.film_transparent = False
    scene.render.use_freestyle = False
    scene.eevee.taa_render_samples = 48
    scene.render.image_settings.file_format = "JPEG" if target.suffix == ".jpg" else "PNG"
    scene.render.image_settings.quality = 92
    scene.render.image_settings.color_mode = "RGB"
    scene.render.filepath = str(target)
    bpy.ops.render.render(write_still=True)


def load(source):
    bpy.ops.wm.open_mainfile(filepath=str(source))
    return bpy.context.scene


def view_camera(camera, target, distance, azimuth):
    angle = math.radians(azimuth) / 2
    orbit = Quaternion((0, 0, 1), angle * 2) @ Quaternion((1, 0, 0), math.radians(74))
    camera.location = Vector(target) + orbit @ Vector((0, 0, distance))
    camera.rotation_mode = "QUATERNION"
    camera.rotation_quaternion = orbit


def render_lesson_references(blends, out, levels, samples):
    views = json.loads((levels / "studio-frame.levels.json").read_text(encoding="utf-8"))
    walk = next(item for item in views["levels"] if item["id"] == "studio-01-walk-around")
    center = walk["solution"]["views"][1]
    scene = load(blends / "studio-room-walk-around.blend")
    scene.camera.data.lens = 34
    for name, angle in (("front", 0), ("oblique", 35), ("side", 78)):
        view_camera(scene.camera, center["viewLocation"], center["viewDistance"], angle)
        render(scene, out / f"studio-view-{name}.jpg")

    scene = load(blends / "studio-room-composition.blend")
    material = principled("石膏", neutral(PLASTER), 0.68)
    if samples["placed"]["added"]:
        for shape in samples["placed"]["added"]:
            dimensions = shape["dimensions"]
            if shape["primitive"] == "cube":
                mesh = mesh_box(shape["name"], dimensions)
                obj = link(scene, mesh, shape["name"], shape["role"], material)
            elif shape["primitive"] == "uv_sphere":
                mesh = mesh_uv_sphere(shape["name"])
                obj = link(scene, mesh, shape["name"], shape["role"], material, smooth=True)
                obj.scale = [size / 2 for size in dimensions]
            else:
                continue
            obj.location = shape["location"]
            obj.rotation_mode = "XYZ"
            obj.rotation_euler = Euler(tuple(math.radians(angle) for angle in shape["rotationDeg"]))
    for name, intent in (("small", "open"), ("fit", "balanced"), ("full", "full")):
        snapshot = samples["size"][intent]
        camera = snapshot["objects"]["camera-main"]
        scene.camera.location = camera["location"]
        scene.camera.rotation_mode = "QUATERNION"
        scene.camera.rotation_quaternion = camera["rotationQuaternion"]
        scene.camera.data.lens = snapshot["cameras"]["camera-main"]["lens"]
        render(scene, out / f"composition-{name}.jpg")

    scene = load(blends / "studio-room-shadow-tile.blend")
    key = next(obj for obj in scene.objects if obj.get("sketch_role") == "key-light")
    light = json.loads((levels / "light-unit.levels.json").read_text(encoding="utf-8"))
    tile = next(item for item in light["levels"] if item["id"] == "light-01-shadow-tile")
    render(scene, out / "light-01-shadow-tile-start.jpg")
    key.location = tile["solution"]["key-light"]["location"]
    render(scene, out / "light-01-shadow-tile-solved.jpg")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--blend-dir", type=Path, required=True)
    parser.add_argument("--out-dir", type=Path, required=True)
    parser.add_argument("--levels", type=Path)
    parser.add_argument("--composition-samples", type=Path)
    options = parser.parse_args(sys.argv[sys.argv.index("--") + 1:])
    options.out_dir.mkdir(parents=True, exist_ok=True)
    blends, out = options.blend_dir.resolve(), options.out_dir.resolve()
    if options.levels or options.composition_samples:
        if not options.levels or not options.composition_samples:
            parser.error("课程示范图需要同时给出关卡目录和构图样例。")
        samples = json.loads(options.composition_samples.read_text(encoding="utf-8"))
        render_lesson_references(blends, out, options.levels, samples)
    else:
        for name in VARIANTS:
            render(load(blends / (name + ".blend")), out / (name + ".png"))
