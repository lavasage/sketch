"""Keep each student's space-study meshes and fill only absent depth layers."""

import json
import math
from pathlib import Path

import bpy
from mathutils import Vector

from . import still_life, student_objects

LAYERS = (
    ("front", "book", "asset-book", "前景书", -0.22, -0.22),
    ("middle", "jar", "asset-pottery-jar", "中景陶罐", 0.0, 0.0),
    ("back", "asset-vase", "asset-vase", "后景花瓶", 0.20, 0.22),
)


def _separate_jar(scene):
    if not bpy.data.filepath:
        return None
    path = Path(bpy.data.filepath).with_name("space-jar-source.blend")
    if not path.is_file():
        return None
    name = json.loads(scene.get(student_objects.SETUP_ATTR, "{}")).get("jarSourceName")
    with bpy.data.libraries.load(str(path), link=False) as (source, loaded):
        # Legacy exercises may store the role inside the .blend but have no name in the readback.
        loaded.objects = [name] if name in source.objects else source.objects
    jar = next((obj for obj in loaded.objects if obj and obj.type == "MESH" and obj.get("sketch_role") == "jar"), None)
    if jar is not None:
        scene.collection.objects.link(jar)
        bpy.context.view_layer.update()
        matrix = jar.matrix_world.copy()
        jar.parent = None
        jar.matrix_world = matrix
    bpy.data.batch_remove([obj for obj in loaded.objects if obj is not None and obj != jar])
    return jar


def prepare(scene, lesson):
    by_role = {obj.get("sketch_role"): obj for obj in scene.objects if obj.type == "MESH"}
    # A checkpoint's camera and all established layer placements belong to the student.
    first_setup = not any(role in by_role for role, *_ in LAYERS)
    if first_setup and scene.camera:
        camera = scene.camera
        camera.location = (0, -1.45, 0.39)
        camera.rotation_euler = (Vector((0, 0, 0.105)) - camera.location).to_track_quat("-Z", "Y").to_euler()
        camera.data.lens = 56
    for role, upstream, asset, name, x, y in LAYERS:
        if role in by_role:
            continue
        obj = by_role.get(upstream)
        if obj is None and role == "middle":
            obj = _separate_jar(scene)
        if obj is None:
            obj = still_life.load_object(asset, scene.collection)
            obj.name = name
            still_life.set_real_material(obj, True)
            if role == "front":
                obj.rotation_euler.z = math.radians(-28)
                obj.scale.z = 1.65
        # Use the mesh's actual support plane: hand-modelled geometry may have a centred origin.
        bottom = min((obj.matrix_world.to_3x3() @ Vector(corner)).z for corner in obj.bound_box)
        student_objects._place_on_table(scene, obj, (x, 0 if lesson == "space-01-layers" else y, -bottom))
        obj["sketch_role"] = role
        obj.hide_render = False
        if scene == bpy.context.scene:
            obj.hide_set(False)
    # Other structure work stays intact in the copy without interrupting the three silhouettes.
    for obj in by_role.values():
        if str(obj.get("sketch_role", "")).startswith(("lamp-", "subject-")):
            obj.hide_render = True
            obj.hide_set(True)
