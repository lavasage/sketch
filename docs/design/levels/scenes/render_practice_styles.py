"""Blender -b --factory-startup -P render_practice_styles.py -- <output directory>."""
import math
import sys
from pathlib import Path

import bpy

ROOT = Path(__file__).resolve().parents[4]
sys.path.insert(0, str(ROOT / "extensions"))
from sketch_classroom import lighting, roles, student_objects

OUTPUT = Path(sys.argv[sys.argv.index("--") + 1])
OUTPUT.mkdir(parents=True, exist_ok=True)


def load(template):
    bpy.ops.wm.open_mainfile(filepath=str(
        ROOT / "apps/web/public/blender-lessons" / f"studio-room-{template}.blend"))
    return bpy.context.scene


def render(name, width, height):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 20
    scene.cycles.use_denoising = True
    scene.render.resolution_x, scene.render.resolution_y = width, height
    scene.render.resolution_percentage = 100
    scene.render.use_stamp = False
    scene.render.use_stamp_filename = False
    scene.render.image_settings.file_format = "JPEG"
    scene.render.image_settings.color_mode = "BW"
    scene.render.image_settings.quality = 88
    scene.render.filepath = str(OUTPUT / f"{name}.jpg")
    bpy.ops.render.render(write_still=True)


scene = load("composition")
student_objects.ensure_requested_subjects(scene, roles.COMPOSITION_SIZE)
roles.activate_composition_lesson(roles.COMPOSITION_SIZE)
for label, lens in (("open", 42), ("full", 94)):
    scene.camera.data.lens = lens
    render(f"02-2-{label}", 960, 720)

roles.activate_composition_lesson(roles.COMPOSITION_POSITION)
scene.camera.rotation_mode = "XYZ"
for label, angle in (("left", -6), ("right", 11)):
    scene.camera.rotation_euler = tuple(map(math.radians, (75.5, 0, angle)))
    render(f"02-3-{label}", 960, 720)

scene = load("shadow-tile")
lighting.prepare(scene, "light-06-real-source")
key = next(obj for obj in scene.objects if obj.get("sketch_role") == "key-light")
key.data.type = "POINT"
key.location = (.05, -.25, .47)
key.data.energy = 80
key.data.color = (1, .85, .65)
scene.camera.data.shift_y += .04
render("05-5-desk-lamp", 840, 546)

scene = load("shadow-tile")
lighting.prepare(scene, "light-07-contrast")
fill = next(obj for obj in scene.objects if obj.get("sketch_role") == "fill-light")
fill.data.energy = 6
render("05-6-strong", 840, 546)
