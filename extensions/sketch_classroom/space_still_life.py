"""Keep each student's space-study meshes and fill only absent depth layers."""

import math

import bpy
from mathutils import Vector

from . import still_life, student_objects

LAYERS = (
    ("front", "asset-book", "前景书", -0.22, -0.22),
    ("middle", "asset-pottery-jar", "中景陶罐", 0.0, 0.0),
    ("back", "asset-vase", "后景花瓶", 0.20, 0.22),
)


def prepare(scene, lesson):
    by_role = {obj.get("sketch_role"): obj for obj in scene.objects if obj.type == "MESH"}
    # A checkpoint's camera and all established layer placements belong to the student.
    first_setup = not any(role in by_role for role, *_ in LAYERS)
    if first_setup and scene.camera:
        camera = scene.camera
        camera.location = (0, -1.45, 0.39)
        camera.rotation_euler = (Vector((0, 0, 0.105)) - camera.location).to_track_quat("-Z", "Y").to_euler()
        camera.data.lens = 56
    for role, asset, name, x, y in LAYERS:
        if role in by_role:
            continue
        obj = still_life.load_object(asset, scene.collection)
        obj.name = name
        still_life.set_real_material(obj, True)
        if role == "front":
            obj.rotation_euler.z = math.radians(-28)
            obj.scale.z = 1.65
            if lesson == "space-02-overlap":
                x = -0.23  # Start near tangency, between the clear-gap and overlap goals.
        # Use the mesh's actual support plane: hand-modelled geometry may have a centred origin.
        bottom = min((obj.matrix_world.to_3x3() @ Vector(corner)).z for corner in obj.bound_box)
        student_objects._place_on_table(scene, obj, (x, 0 if lesson == "space-01-layers" else y, -bottom))
        obj["sketch_role"] = role
        obj.hide_render = False
        if scene == bpy.context.scene:
            obj.hide_set(False)
