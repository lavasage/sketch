"""Run in background Blender. Score the real composition and perspective scene snapshots with Node."""

import json
import math
from pathlib import Path
import subprocess
import sys
import tempfile
import uuid

import bpy
from mathutils import Vector
from bpy_extras.object_utils import world_to_camera_view

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "extensions"))
from sketch_classroom import guides_overlay, roles, student_objects as students, work_volume

TEMPLATES = ROOT / "apps/web/public/blender-lessons"
CASES = []
SESSION = str(uuid.uuid4())
ATTEMPT = str(uuid.uuid4())
BOX = "perspective-00-box"
FACE, CORNER, PITCH, ORTHO = (
    "perspective-01-face", "perspective-02-corner", "perspective-03-pitch", "perspective-04-ortho"
)


def load(variant):
    bpy.ops.wm.open_mainfile(filepath=str(TEMPLATES / ("studio-room-%s.blend" % variant)))
    return bpy.context.scene


def snap():
    return roles.snapshot(SESSION, ATTEMPT)


def start(scene, lesson):
    if lesson.startswith("perspective-"):
        objects = [{"role": "subject-cube", "primitive": "cube", "location": [0, 0, 0.07]}] if lesson == BOX else []
        scene[students.SETUP_ATTR] = json.dumps({"objects": objects})
    students.ensure_requested_subjects(scene, lesson)
    scene[guides_overlay.LESSON_ATTR] = lesson
    if lesson.startswith("composition-"):
        roles.activate_composition_lesson(lesson)
    bpy.context.view_layer.update()
    return snap()


def record(lesson, expected, snapshot, initial=None, intent=None):
    options = {key: value for key, value in (("initialSnapshot", initial), ("intentId", intent))
               if value is not None}
    CASES.append(dict(lesson=lesson, expected=expected, snapshot=snapshot, options=options))


def on_table(obj):
    return abs(students.object_world_bounds(obj)["min"][2]) < 1e-5


def member(scene, role):
    return scene[students.ROOM_OBJECTS_ATTR][role]


for variant in ("walk-around", "composition", "structure", "shadow-tile"):
    scene = load(variant)
    volume = work_volume.read(scene)
    assert volume["min"] == [-0.805, -0.57, 0] and volume["max"] == [0.805, 0.57, 0.8]
    assert set(scene.objects) == students.template_objects(scene)
    cloth = member(scene, "drape")
    assert abs(max((cloth.matrix_world @ v.co).z for v in cloth.data.vertices)) < 1e-6
    # At the contact point a downward ray must hit the actual, evaluated cloth surface at z=0.
    hit, point, _, _, surface, _ = scene.ray_cast(
        bpy.context.evaluated_depsgraph_get(), Vector((0, 0.33, 0.05)), Vector((0, 0, -1)))
    assert hit and surface == cloth and abs(point.z) < 1e-5, (variant, surface, point)
    assert not snap()["added"] and snap()["tableOrigin"] == [0, 0, 0]
    for shape in ("shape-cube", "shape-sphere"):
        obj = scene[students.ROOM_OBJECTS_ATTR].get(shape)
        assert obj is None or on_table(obj), (variant, shape, students.object_world_bounds(obj))

for lesson in (roles.COMPOSITION_SIZE, roles.COMPOSITION_POSITION):
    scene = load("composition")
    initial = start(scene, lesson)
    assert {item["role"] for item in initial["added"]} == {"subject-cube", "subject-sphere"}
    assert all(on_table(obj) for obj in scene.objects if obj.get("sketch_composition_preset"))
    if lesson == roles.COMPOSITION_SIZE:
        intent = "balanced"
        scene.camera.data.lens = 24
        record(lesson, False, snap(), initial, intent)
        scene.camera.data.lens = 75
    else:
        intent = ["center", "even"]
        scene.camera.rotation_mode = "XYZ"
        scene.camera.rotation_euler = tuple(map(math.radians, (75.5, 0, 25)))
        record(lesson, False, snap(), initial, intent)
        scene.camera.rotation_euler = tuple(map(math.radians, (75.5, 0, 2.4)))
    record(lesson, True, snap(), initial, intent)
    record(roles.COMPOSITION_PLACE, False, start(scene, roles.COMPOSITION_PLACE))
    assert not snap()["added"]

scene = load("composition")
start(scene, roles.COMPOSITION_PLACE)
bpy.ops.mesh.primitive_cube_add(size=0.25, location=(-0.16, 0, 0.125))
cube = bpy.context.object
cube.name = "我的收纳盒"
bpy.ops.mesh.primitive_uv_sphere_add(radius=0.10, location=(0.09, -0.06, 0.1))
sphere = bpy.context.object
sphere.name = "我的石膏球"
record(roles.COMPOSITION_PLACE, True, snap())
for lesson in (roles.COMPOSITION_SIZE, roles.COMPOSITION_POSITION, roles.COMPOSITION_PLACE):
    start(scene, lesson)
    assert cube.get(students.ROLE_ATTR) == "subject-cube" and sphere.get(students.ROLE_ATTR) == "subject-sphere"
    assert len(snap()["added"]) == 2 and not len(cube.data.materials) and not len(sphere.data.materials)
record(BOX, False, start(scene, BOX))  # carried student's 25 cm cube is not a completed architectural model.
bpy.ops.mesh.primitive_cube_add(size=2, location=(0, 0, 0.07))
new_box = bpy.context.object
new_box.dimensions = (0.24, 0.16, 0.14)
record(BOX, True, snap())
assert new_box.get(students.ROLE_ATTR) == "subject-cube" and cube.hide_render and sphere.hide_render
start(scene, CORNER)
assert guides_overlay._find_subject_box(scene) == new_box
bpy.data.objects.remove(new_box, do_unlink=True)
record(CORNER, False, snap())
assert not snap()["added"] and cube.hide_render

# Without a completed 03-1, the connector can fork 02 straight into 03-3.
scene = load("composition")
start(scene, roles.COMPOSITION_SIZE)
carried = {o.name: (o, o.matrix_world.copy(), o.data) for o in scene.objects
           if o.get(students.ROLE_ATTR) in ("subject-cube", "subject-sphere")}
assert len(carried) == 2
start(scene, FACE)
box = guides_overlay._find_subject_box(scene)
assert all(obj.hide_render and obj.data == mesh and obj.matrix_world == transform
           for obj, transform, mesh in carried.values())
assert tuple(round(d, 4) for d in box.dimensions) == (0.24, 0.16, 0.14) and on_table(box)
assert len(snap()["added"]) == 1
record(FACE, True, snap())
bpy.data.objects.remove(box, do_unlink=True)
record(FACE, False, snap())
assert not snap()["added"] and guides_overlay._find_subject_box(scene) is None

scene = load("composition")
record(BOX, False, start(scene, BOX))
assert not snap()["added"] and guides_overlay._find_subject_box(scene) is None
assert member(scene, "model-scale-board") in students.template_objects(scene)
bpy.ops.mesh.primitive_cube_add(size=2, location=(0, 0, 0.07))
cube = bpy.context.object
cube.dimensions = (0.24, 0.16, 0.14)
record(BOX, True, snap())
assert on_table(cube) and len(cube.data.vertices) == 8 and len(cube.data.polygons) == 6
def assert_maquette(obj):
    bpy.context.view_layer.update()
    assert obj.modifiers.get("建筑工作模型") and len(obj.data.vertices) == 8
    evaluated = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
    mesh = evaluated.data
    assert 100 < len(mesh.vertices) < 1800 and len(mesh.materials) == 6
    assert all((Vector(a) - Vector(b)).length < 1e-6 for a, b in zip(obj.bound_box, evaluated.bound_box))
    assert tuple(round(x, 4) for x in obj.dimensions) == (0.24, 0.16, 0.14)
    assert abs(students.object_world_bounds(obj)["min"][2]) < 1e-6
    assert len([i for i in snap()["added"] if i["renderVisible"]]) == 1
    # Probe all four upper walls. A pier lies forward of the glass and the sill,
    # while the parapet cap lies above the finished roof.
    def hit(origin, direction):
        local = tuple(value / scale for value, scale in zip(Vector(origin) - obj.location, obj.scale))
        axis = tuple(value / scale for value, scale in zip(direction, obj.scale))
        ok, point, _, index = evaluated.ray_cast(local, axis)
        assert ok, origin
        return Vector([v * scale for v, scale in zip(point, obj.scale)]) + obj.location, mesh.polygons[index].material_index
    for axis in (0, 1):
        for side in (-1, 1):
            direction = Vector((0, 0, 0))
            direction[axis] = -side
            origin = Vector((0.011, 0.011, 0.110))
            origin[axis] = side * 0.25
            pane, slot = hit(origin, direction)
            assert slot == 3, (origin, pane, slot)
            origin[2] = 0.124
            sill, slot = hit(origin, direction)
            assert slot == 1 and abs(sill[axis] - pane[axis]) > 0.0069
    deck, slot = hit((0, 0, 0.20), (0, 0, -1))
    cap, cap_slot = hit((0, 0.078, 0.20), (0, 0, -1))
    assert slot == 4 and cap_slot == 1 and abs(cap.z - deck.z - 0.010) < 1e-5


def check_projection(scene, obj, pitched):
    bpy.context.view_layer.update()
    corners = [world_to_camera_view(scene, scene.camera, obj.matrix_world @ Vector(v))
               for v in obj.bound_box]
    assert all(0 < v.x < 1 and 0 < v.y < 1 for v in corners), corners
    # Blender bound_box indices 0 and 1 form an upright. Repeat on the opposite side.
    bottom_width = abs(corners[0].x - corners[4].x)
    top_width = abs(corners[1].x - corners[5].x)
    if pitched:
        assert top_width - bottom_width > 0.003, corners
    else:
        assert abs(top_width - bottom_width) < 1e-6 and abs(corners[1].x - corners[0].x) < 1e-6
        assert corners[2].y > corners[1].y and abs(corners[2].x - corners[1].x) > 0.004


assert_maquette(cube)
for lesson in (FACE, CORNER):
    start(scene, lesson)
    cube.rotation_euler.z = math.radians(45 if lesson == FACE else 0)
    record(lesson, False, snap())
    cube.rotation_euler.z = math.radians(0 if lesson == FACE else 45)
    record(lesson, True, snap())
    assert guides_overlay._find_subject_box(scene) == cube
    geom = guides_overlay.compute_perspective_geometry(scene)
    assert len(geom["corners"]) == 8 and len(geom["diagonals"]) == 4
    check_projection(scene, cube, False)
start(scene, PITCH)
record(PITCH, False, snap())
scene.camera.rotation_euler.x = math.radians(65)
record(PITCH, True, snap())
check_projection(scene, cube, True)
start(scene, ORTHO)
view = next(area.spaces.active.region_3d for area in bpy.context.screen.areas if area.type == "VIEW_3D")
for mode in ("CAMERA", "PERSP", "ORTHO"):
    view.view_perspective = mode
    record(ORTHO, mode == "ORTHO", snap())

for lesson in (FACE, CORNER, PITCH, ORTHO):
    scene = load("composition")
    start(scene, lesson)
    box = guides_overlay._find_subject_box(scene)
    assert_maquette(box)
    assert abs(math.degrees(box.rotation_euler.z) - (45 if lesson in (PITCH, ORTHO) else 0)) < 1e-4
    if lesson in (FACE, CORNER):
        for angle, expected in ((0, lesson == FACE), (45, lesson == CORNER)):
            box.rotation_euler.z = math.radians(angle)
            record(lesson, expected, snap())
    elif lesson == PITCH:
        for angle, expected in ((90, False), (65, True)):
            scene.camera.rotation_euler.x = math.radians(angle)
            record(lesson, expected, snap())
    else:
        for mode in ("CAMERA", "ORTHO"):
            area = next(a for a in bpy.context.screen.areas if a.type == "VIEW_3D")
            area.spaces.active.region_3d.view_perspective = mode
            record(lesson, mode == "ORTHO", snap())

    bpy.data.objects.remove(box, do_unlink=True)
    record(lesson, False, snap())

# Saving and reopening must retain the modifier's non-scene source and student geometry.
with tempfile.TemporaryDirectory() as folder:
    scene = load("composition")
    start(scene, CORNER)
    path = str(Path(folder) / "model.blend")
    bpy.ops.wm.save_as_mainfile(filepath=path)
    bpy.ops.wm.open_mainfile(filepath=path)
    scene = bpy.context.scene
    box = guides_overlay._find_subject_box(scene)
    assert_maquette(box)
    for vertex in box.data.vertices:
        vertex.co.x *= 0.5
    box.data.update()
    bpy.context.view_layer.update()
    assert abs(box.dimensions.x - 0.12) < 1e-6

# Keep score assertions in the production evaluator's runtime; Python supplies actual scene readbacks.
script = """
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolveLevel, scoreLevel } from './docs/design/levels/tools/score.mjs';
import { checkSetup } from './docs/design/levels/tools/score-placement.mjs';
const books = ['batch3', 'modeling', 'studio-frame'].flatMap(name => {
  const catalog = JSON.parse(readFileSync('docs/design/levels/' + name + '.levels.json'));
  return catalog.levels.map(level => catalog.template ? resolveLevel(catalog, level) : level);
});
for (const {lesson, expected, snapshot, options} of JSON.parse(readFileSync(0, 'utf8'))) {
  const level = books.find(l => l.id === lesson);
  const result = lesson === 'composition-00-place' ? checkSetup(level.setup, snapshot) :
    scoreLevel(level, snapshot, options);
  assert.equal(result.passed, expected, lesson + ' ' + JSON.stringify(result));
  if (expected && 'score' in result) assert.equal(result.score, 1);
  const partial = {'composition-01-how-big': 0.4000, 'composition-02-where': 0.1997}[lesson];
  if (!expected && partial !== undefined) assert.ok(Math.abs(result.score - partial) < 0.0001);
  if (lesson.startsWith('perspective-') && snapshot.added.length === 0) assert.equal(result.score, 0);
  console.log(lesson, result.passed, result.score ?? Number(result.passed));
}
"""
subprocess.run(["node", "--input-type=module", "-e", script], cwd=ROOT,
               input=json.dumps(CASES).encode(), check=True)
print("PASS: four template contact rays, student identity, geometry and %d real scene score cases" % len(CASES))
