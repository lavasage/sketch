"""生成画室底板、预置静物副本以及空台面的构图与明暗副本。"""

import argparse
import json
import sys
from pathlib import Path

import bpy
from mathutils import Vector

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parents[3] / "extensions" / "sketch_classroom"))

from build_studio import add_camera, add_light, link, mesh_box, mesh_drape, principled, reset_scene, stamp
from student_objects import ROLE_ATTR, ROOM_OBJECTS_ATTR, SETUP_ATTR

CAMERA_LOCATION = (0.0, -9.0, 2.1)
CAMERA_TARGET = (0.0, 0.0, 0.85)
SETUP = {
    "objects": [
        {"role": "subject-cube", "primitive": "cube", "location": [-0.65, 0.35, 0.8],
         "dimensions": [1.6, 1.6, 1.6], "rotationDeg": [0, 0, 0]},
        {"role": "subject-sphere", "primitive": "uv_sphere", "location": [1.0, -0.55, 0.6],
         "dimensions": [1.2, 1.2, 1.2], "rotationDeg": [0, 0, 0]},
    ],
    "camera": {"lens": 35},
}

VARIANTS = {
    "studio-room.blend": ("studio", [], False, {}),
    "studio-room-walk-around.blend": ("studio", [], True, {}),
    "studio-room-composition-sample.blend": (
        "composition", [{"role": "camera-main", "rotate": True}], False, SETUP,
    ),
    "studio-room-light.blend": ("light", [{"role": "key-light", "translate": True}], False, {}),
}


def box(scene, role, name, size, center, material):
    mesh = mesh_box(name, size)
    obj = link(scene, mesh, name, role, material)
    obj.location = center
    return obj


def aim(location, target):
    return (Vector(target) - Vector(location)).to_track_quat("-Z", "Y")


def build(out, unit, operable, preplaced, setup):
    scene = reset_scene()
    scene.name = "Sketch · 画室"
    scene.render.resolution_x = 1200
    scene.render.resolution_y = 900
    scene.tool_settings.use_snap = False

    wall = principled("暖灰墙面", (0.62, 0.59, 0.54, 1), 0.9)
    floor = principled("温灰地面", (0.34, 0.32, 0.29, 1), 0.85)
    wood = principled("暗色台架", (0.19, 0.14, 0.10, 1), 0.7)
    fabric = principled("灰白织物", (0.61, 0.60, 0.56, 1), 0.95)
    box(scene, "ground", "地面", (18, 18, 0.2), (0, -0.5, -1.4), floor)
    box(scene, "backdrop", "后墙", (18, 0.25, 6), (0, 5.8, 1.7), wall)
    box(scene, "wall-left", "左墙", (0.25, 15, 6), (-8.8, -1.5, 1.7), wall)
    box(scene, "wall-right", "右墙", (0.25, 15, 6), (8.8, -1.5, 1.7), wall)
    box(scene, "support", "静物台", (6.7, 4.3, 0.22), (0, 0, -0.115), wood)
    for i, (x, y) in enumerate([(-3, -1.8), (-3, 1.8), (3, -1.8), (3, 1.8)], start=1):
        box(scene, "table-leg-%d" % i, "台腿 %d" % i, (0.26, 0.26, 1.08), (x, y, -0.76), wood)
    cloth = mesh_drape("衬布", (-3.3, 3.3), (-2.13, 2.13), 0, 0.008)
    for vertex in cloth.vertices:
        damp = 1.0 - max(0.0, min(1.0, (2.0 - abs(vertex.co.x)) / 0.4))
        vertex.co.z *= damp
    link(scene, cloth, "素色衬布", "drape", fabric, smooth=True)

    for role, name, position, energy, size in [
        ("key-light", "主光", (-3.2, -3.7, 4.6), 1450, 2.1),
        ("fill-light", "辅光", (3.6, -1.6, 3.8), 450, 3.7),
    ]:
        add_light(scene, role, name, {
            "location": position, "quaternion": aim(position, (0, 0, 0.7)),
            "energy": energy, "size": size,
        })
    camera = add_camera(scene, "camera-main", "主相机", {"lens": 35, "sensor": 36},
                        location=CAMERA_LOCATION, target=CAMERA_TARGET)

    if preplaced:
        plaster = principled("石膏", (0.80, 0.77, 0.70, 1), 0.8)
        cube = SETUP["objects"][0]
        box(scene, "shape-cube", "立方体", cube["dimensions"], cube["location"], plaster)
        bpy.ops.mesh.primitive_uv_sphere_add(radius=0.6, location=(0.45, -0.55, 0.6))
        sphere = bpy.context.object
        sphere.name = "球体"
        sphere[ROLE_ATTR] = "shape-sphere"
        sphere.data.materials.append(plaster)
        for face in sphere.data.polygons:
            face.use_smooth = True

    stamp(scene, "light")
    scene["sketch_unit"] = unit
    scene["sketch_guard"] = json.dumps({"unit": unit, "operable": operable})
    scene[SETUP_ATTR] = json.dumps(setup)
    scene[ROOM_OBJECTS_ATTR] = {obj[ROLE_ATTR]: obj for obj in scene.objects}
    operations = {item["role"]: item for item in operable}
    for obj in scene.objects:
        flags = operations.get(obj[ROLE_ATTR], {})
        obj.lock_location = (not flags.get("translate"),) * 3
        obj.lock_rotation = (not flags.get("rotate"),) * 3
        obj.lock_scale = (True,) * 3
        obj.hide_select = not flags
        obj.select_set(False)
    bpy.context.view_layer.objects.active = None

    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type != "VIEW_3D":
                continue
            space = area.spaces.active
            space.overlay.show_extras = bool(operable)
            space.overlay.show_floor = False
            space.overlay.show_axis_x = False
            space.overlay.show_axis_y = False
            space.region_3d.view_location = CAMERA_TARGET
            space.region_3d.view_rotation = camera.rotation_euler.to_quaternion()
            space.region_3d.view_distance = 9.0
            space.region_3d.view_perspective = "PERSP"
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(out), compress=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out-dir", type=Path, required=True)
    options = parser.parse_args(sys.argv[sys.argv.index("--") + 1:])
    options.out_dir.mkdir(parents=True, exist_ok=True)
    for name, variant in VARIANTS.items():
        build(options.out_dir.resolve() / name, *variant)
