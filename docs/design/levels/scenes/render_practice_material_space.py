"""Render REQ-029 units 06–08 from the classroom template in Blender 4.5.

blender -b --factory-startup --disable-autoexec -P render_practice_material_space.py -- <temporary-folder>
Then run label_practice_material_space.py on that folder with Python and Pillow.
"""
import json
import math
import sys
from pathlib import Path

import bpy
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Vector

ROOT = Path(__file__).resolve().parents[4]
SCRATCH = Path(sys.argv[sys.argv.index("--") + 1]).resolve()
SCRATCH.mkdir(parents=True, exist_ok=True)
sys.path.insert(0, str(ROOT / "extensions"))
from sketch_classroom import creation, student_objects

WIDTH, HEIGHT = 960, 720


def room(lesson=None, template_name="studio-room-structure.blend"):
    template = ROOT / "apps/web/public/blender-lessons" / template_name
    bpy.ops.wm.open_mainfile(filepath=str(template), load_ui=False, use_scripts=False)
    scene = bpy.context.scene
    if lesson:
        student_objects.ensure_requested_subjects(scene, lesson)
    return scene


def subject(scene, role):
    return next(obj for obj in scene.objects if obj.get("sketch_role") == role)


def edit(obj, **values):
    if not obj.active_material:
        obj.data.materials.append(student_objects._make_principled_material("学生材质"))
    node = next(n for n in obj.active_material.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    for name, value in values.items():
        node.inputs[name].default_value = value


def shoot(scene, name, size=None):
    if size is None:
        # Paired views share a wide master; the labelled plate uses two portrait crops.
        paired = name.endswith(("-before", "-after", "-front", "-middle"))
        size = (960, 624) if paired else (WIDTH, HEIGHT)
    scene.render.engine = "CYCLES"
    prefs = bpy.context.preferences.addons["cycles"].preferences
    if "OPTIX" in {t[0] for t in prefs.get_device_types(bpy.context)}:
        prefs.compute_device_type = "OPTIX"
        prefs.refresh_devices()
        for device in prefs.devices:
            device.use = device.type == "OPTIX"
        if any(d.use for d in prefs.devices):
            scene.cycles.device = "GPU"
    scene.cycles.samples = 32
    scene.cycles.use_denoising = True
    scene.render.resolution_x, scene.render.resolution_y = size
    scene.render.resolution_percentage = 100
    scene.render.use_stamp = False
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"
    scene.render.filepath = str(SCRATCH / (name + ".png"))
    bpy.context.view_layer.update()
    bpy.ops.render.render(write_still=True)


def materials():
    lessons = ["material-01-value", "material-02-roughness", "material-03-metal"]
    edits = [{"Base Color": (.3, .3, .3, 1)}, {"Roughness": .75}, {"Metallic": 1}]
    for index, (lesson, values) in enumerate(zip(lessons, edits), 1):
        s = room(lesson)
        shoot(s, f"06-{index}-before")
        edit(subject(s, "jar"), **values)
        shoot(s, f"06-{index}-after")
    s = room("material-04-glass")
    cup = subject(s, "cup")
    edit(cup, **{"Transmission Weight": 1})
    bounds = student_objects.object_world_bounds(cup)
    center = Vector([(a + b) / 2 for a, b in zip(bounds["min"], bounds["max"])])
    cam = s.camera
    cam.location = center + Vector((0, -.72, .14))
    creation._aim(cam, center)
    cam.data.lens = 94
    shoot(s, "06-4")
    s = room("material-05-assign")
    for role, rough, metal, trans in [("jar", .70, 0, 0), ("middle", .25, 1, 0), ("cup", .10, 0, 1)]:
        edit(subject(s, role), Roughness=rough, Metallic=metal, **{"Transmission Weight": trans})
    shoot(s, "06-5")
    bpy.ops.wm.save_as_mainfile(filepath=str(SCRATCH / "material-study.blend"), copy=True)


def mark_points(scene):
    marks = []
    for role, fraction in [("front", .76), ("middle", .48), ("back", .68)]:
        obj = subject(scene, role)
        bounds = student_objects.object_world_bounds(obj)
        lo, hi = Vector(bounds["min"]), Vector(bounds["max"])
        p = lo.lerp(hi, .5)
        p.z = lo.z + fraction * (hi.z - lo.z)
        cam = scene.camera
        # Only mark pixels whose first visible surface really belongs to this object.
        hit, _, _, _, actual, _ = scene.ray_cast(
            bpy.context.evaluated_depsgraph_get(), cam.location, (p - cam.location).normalized())
        assert hit and actual == obj, role
        uv = world_to_camera_view(scene, cam, p)
        marks.append((round(uv.x * WIDTH), round((1 - uv.y) * HEIGHT)))
    (SCRATCH / "07-4-marks.json").write_text(json.dumps(marks), encoding="utf-8")


def space():
    s = room("space-01-layers")
    front, mid, back = [subject(s, r) for r in ("front", "middle", "back")]
    front.location.y, back.location.y = -.22, .22
    cam = s.camera
    # High angle reveals the Y positions; low camera in later cards reveals overlap.
    cam.location = (0, -.88, .92)
    cam.rotation_euler = (Vector((0, 0, .075)) - cam.location).to_track_quat("-Z", "Y").to_euler()
    cam.data.lens = 44
    shoot(s, "07-1")

    s = room("space-02-overlap")
    front, mid = [subject(s, r) for r in ("front", "middle")]
    shoot(s, "07-2-apart")
    front.location.x = -.07
    shoot(s, "07-2")
    dof = s.camera.data.dof
    dof.use_dof = True
    dof.aperture_fstop = 2.8
    for role in ("front", "middle"):
        dof.focus_object = subject(s, role)
        shoot(s, "07-3-" + role)
    dof.use_dof = False
    front.location.x = -.15
    shoot(s, "07-4")
    mark_points(s)
    shoot(s, "07-5", (960, 540))


def graduation():
    s = room(template_name="studio-room-creation.blend")
    creation.prepare({"attemptId": "practice-render"})
    front, jar, back = [subject(s, r) for r in ("front", "middle", "back")]
    front.location = (-.12, -.075, 0)
    back.location = (.15, .09, 0)
    back.rotation_euler.z = math.radians(-24)
    shoot(s, "08-1")
    camera = s.camera
    camera.location = (.23, -1.13, .39)
    creation._aim(camera, (0, 0, .092))
    camera.data.lens = 61
    shoot(s, "08-2")
    key = subject(s, "key-light")
    key.location = (-.48, -.20, .58)
    creation._aim(key, (0, 0, .08))
    key.data.energy = 28
    subject(s, "fill-light").data.energy = 8
    edit(front, Roughness=.31, **{"Base Color": (.11, .11, .11, 1)})
    edit(jar, Roughness=.78, **{"Base Color": (.58, .58, .58, 1)})
    shoot(s, "08-3")
    camera.location = (.16, -1.08, .34)
    creation._aim(camera, (.018, 0, .088))
    camera.data.lens = 62
    shoot(s, "08-4")


if __name__ == "__main__":
    units = sys.argv[sys.argv.index("--") + 2:] or ["06", "07", "08"]
    for unit in units:
        {"06": materials, "07": space, "08": graduation}[unit]()
