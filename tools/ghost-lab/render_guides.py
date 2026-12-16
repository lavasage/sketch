"""Render practice examples from the same dimensions used by the viewport guides.
Run in background Blender with --factory-startup -P tools/ghost-lab/render_guides.py.
"""
import json
import math
from pathlib import Path

import bmesh
import bpy
from mathutils import Vector

ROOT = Path(__file__).resolve().parents[2]
LEVELS = json.loads((ROOT / "curriculum/levels/modeling.levels.json").read_text("utf8"))["levels"]
OUT = ROOT / "apps/web/public/blender-lessons/levels/practice"
assert bpy.app.background and not bpy.data.filepath


def jar_mesh(target):
    width, depth, height = target["dimensions"]
    profile = target["profile"]
    rings = [(ratio, height * (i / (len(profile) - 1) - .5)) for i, ratio in enumerate(profile)]
    rim = profile[-1] * .82
    rings.extend([(rim, height * .5), (rim, height * .36)])
    points = [(r * width / 2 * math.cos(a), r * depth / 2 * math.sin(a), z)
              for r, z in rings for a in (math.tau * j / 32 for j in range(32))]
    faces = [tuple(reversed(range(32)))]
    for i in range(len(rings) - 1):
        for j in range(32):
            a, b = i * 32 + j, i * 32 + (j + 1) % 32
            faces.append((a, b, b + 32, a + 32))
    faces.append(tuple(range(len(points) - 32, len(points))))
    mesh = bpy.data.meshes.new("Jar")
    mesh.from_pydata(points, [], faces)
    return mesh


def subject(target):
    role = target["role"]
    if role == "jar":
        obj = bpy.data.objects.new(role, jar_mesh(target))
        bpy.context.scene.collection.objects.link(obj)
    else:
        getattr(bpy.ops.mesh, "primitive_" + target["primitive"] + "_add")()
        obj = bpy.context.object
        obj.dimensions = target["dimensions"]
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    obj.location = target["location"]
    if role in ("jar", "subject-sphere"):
        for face in obj.data.polygons:
            face.use_smooth = True
    if role == "book":
        bm = bmesh.new()
        bm.from_mesh(obj.data)
        edge = next(e for e in bm.edges if all(v.co.x < 0 and v.co.z > 0 for v in e.verts))
        bmesh.ops.bevel(bm, geom=[edge], offset=.006, segments=1, affect="EDGES")
        bm.to_mesh(obj.data)
        bm.free()
    return obj


def render(file, lesson, angle, scale):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    level = next(item for item in LEVELS if item["id"] == lesson)
    targets = (level.get("sceneGuide") or level["lampGuide"])["objects"]
    objects = [subject(t) for t in targets]
    bpy.context.view_layer.update()
    corners = [obj.matrix_world @ Vector(v) for obj in objects for v in obj.bound_box]
    center = Vector([(min(c) + max(c)) / 2 for c in zip(*corners)])
    bpy.ops.mesh.primitive_plane_add(size=30)
    mat = bpy.data.materials.new("Warm grey")
    mat.diffuse_color = (.37, .36, .35, 1)
    bpy.context.object.data.materials.append(mat)
    scene.world = bpy.data.worlds.new("Studio")
    scene.world.color = (.46, .46, .46)
    bpy.ops.object.light_add(type="AREA", location=center + Vector((-.68, -.54, .95)))
    light = bpy.context.object
    light.rotation_euler = (center - light.location).to_track_quat("-Z", "Y").to_euler()
    light.data.energy = 25
    light.data.shape = "DISK"
    light.data.size = .46
    bpy.ops.object.camera_add(location=center + Vector(angle))
    cam = scene.camera = bpy.context.object
    cam.rotation_euler = (center - cam.location).to_track_quat("-Z", "Y").to_euler()
    cam.data.type = "ORTHO"
    cam.data.ortho_scale = scale
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 12
    scene.cycles.use_denoising = True
    scene.render.resolution_x, scene.render.resolution_y = 1200, 900
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "JPEG"
    scene.render.image_settings.quality = 92
    scene.render.filepath = str(OUT / (file + ".jpg"))
    bpy.ops.render.render(write_still=True)


render("04-2", "structure-02-jar", (.28, -1, .48), .365)
render("04-1", "structure-01-lamp-frame", (.38, -1, .26), .505)
render("04-3", "structure-03-book", (-.95, -.48, .72), .34)
render("02-1", "composition-00-place", (.27, -1, .41), .80)

