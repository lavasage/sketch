"""Blender 4.5 background: -P render_practice_studio.py -- <scratch-dir> [card ...].

Writes raw renders and camera-projected landmarks. Finish with label_practice_studio.py.
"""
from sketch_classroom import roles, student_objects
import json
import math
import sys
from pathlib import Path

import bpy
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Vector, geometry

ROOT = Path(__file__).resolve().parents[4]
LESSONS = ROOT / "apps/web/public/blender-lessons"
sys.path.insert(0, str(ROOT / "extensions"))

args = sys.argv[sys.argv.index("--") + 1:]
scratch = Path(args[0])
scratch.mkdir(parents=True, exist_ok=True)
cards = set(args[1:])
WIDTH, HEIGHT = 960, 720


def load(name):
    bpy.ops.wm.open_mainfile(filepath=str(
        LESSONS / f"studio-room-{name}.blend"))
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE_NEXT"
    scene.eevee.taa_render_samples = 16
    scene.render.resolution_x = WIDTH
    scene.render.resolution_y = HEIGHT
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"
    scene.render.use_stamp = False
    scene.render.film_transparent = False
    return scene


def role(scene, name):
    return next(obj for obj in scene.objects if obj.get("sketch_role") == name)


def aim(camera, eye, target, lens=35, ortho=None):
    camera.rotation_mode = "XYZ"
    camera.location = eye
    camera.rotation_euler = (Vector(target) - Vector(eye)
                             ).to_track_quat("-Z", "Y").to_euler()
    camera.data.type = "ORTHO" if ortho else "PERSP"
    camera.data.lens = lens
    if ortho:
        camera.data.ortho_scale = ortho
    bpy.context.view_layer.update()


def project(scene, point):
    p = world_to_camera_view(scene, scene.camera, Vector(point))
    return (p.x * WIDTH, (1 - p.y) * HEIGHT)


def shoot(scene, key, **points):
    if cards and key not in cards:
        return
    scene.render.filepath = str(scratch / f"{key}.png")
    bpy.ops.render.render(write_still=True)
    (scratch / f"{key}.json").write_text(json.dumps(points), encoding="utf-8")


def studio():
    scene = load("walk-around")
    camera = scene.camera
    aim(camera, (-0.48, -1.94, 0.85), (0, 0.06, 0.16), 36)
    sphere = role(scene, "shape-sphere")
    vertices = [Vector(project(scene, sphere.matrix_world @ v.co))
                for v in sphere.data.vertices]
    hull = [list(vertices[i]) for i in geometry.convex_hull_2d(vertices)]
    shoot(scene, "01-1", hull=hull)
    for step, eye, target, scale in (
        (2, (0, -5, .16), (0, 0, .16), 1.60),
        (3, (5, 0, .16), (0, 0, .16), 1.25),
        (4, (0, 0, 4), (0, 0, 0), 1.80),
    ):
        role(scene, "wall-right").hide_render = step == 3
        aim(camera, eye, target, ortho=scale)
        shoot(scene, f"01-{step}")


def composition():
    scene = load("composition")
    student_objects.ensure_requested_subjects(scene, roles.COMPOSITION_SIZE)
    roles.activate_composition_lesson(roles.COMPOSITION_SIZE)
    camera = scene.camera
    camera.data.lens = 42
    shoot(scene, "02-2-wide")
    camera.data.lens = 75
    shoot(scene, "02-2")
    roles.activate_composition_lesson(roles.COMPOSITION_POSITION)
    camera.rotation_mode = "XYZ"
    camera.rotation_euler = tuple(map(math.radians, (75.5, 0, 2.4)))
    shoot(scene, "02-3")
    cube, sphere = (role(scene, f"subject-{name}")
                    for name in ("cube", "sphere"))
    cube.dimensions = (.25, .25, .25)
    cube.location = (-.16, 0, .125)
    sphere.dimensions = (.2, .2, .2)
    sphere.location = (.09, -.06, .1)
    aim(camera, (0, -1.08, .40), (-.038, 0, .1), lens=46)
    shoot(scene, "02-1")


def building():
    scene = load("composition")
    student_objects.ensure_requested_subjects(scene, "perspective-01-face")
    box = role(scene, "subject-cube")
    camera = scene.camera
    camera.data.driver_remove("shift_y")
    camera.data.shift_y = 0
    # Model coordinates are in metres, with the centre at Z=.07 and floor at Z=0.

    def corners():
        return {f"{side}{end}{level}": project(scene, box.matrix_world @ Vector((x, y, z)))
                for side, x in (("l", -.12), ("r", .12))
                for end, y in (("f", -.08), ("b", .08))
                for level, z in (("t", .07), ("g", -.07))}

    aim(camera, (.32, -.52, .32), (0, 0, .065), 50)
    shoot(scene, "03-1", **corners())
    aim(camera, (.13, -.44, .115), (0, 0, .06), 40)
    shoot(scene, "03-2", **corners())
    aim(camera, (0, -.48, .19), (0, 0, .19), 35)
    camera.data.shift_y = -.20
    shoot(scene, "03-3", **corners())
    box.rotation_euler.z = math.radians(45)
    aim(camera, (0, -.32, .163), (0, 0, .163), 17)
    camera.data.shift_y = -.14
    shoot(scene, "03-4", **corners())
    camera.data.shift_y = 0
    eye = (0, -.44, .07 + .44*math.tan(math.radians(25)))
    aim(camera, eye, (0, 0, .07), 36)
    shoot(scene, "03-5", **corners())
    aim(camera, eye, (0, 0, .07), ortho=.43)
    shoot(scene, "03-6", **corners())


for unit, draw in (("01", studio), ("02", composition), ("03", building)):
    if not cards or any(key.startswith(unit + "-") for key in cards):
        draw()
