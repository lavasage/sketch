"""Run in background Blender. Score the real composition and perspective scene snapshots with Node."""

import json
import math
from pathlib import Path
import subprocess
import sys
import uuid

import bpy
from mathutils import Vector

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

scene = load("composition")
record(BOX, False, start(scene, BOX))
assert not snap()["added"] and guides_overlay._find_subject_box(scene) is None
assert member(scene, "model-scale-board") in students.template_objects(scene)
bpy.ops.mesh.primitive_cube_add(size=2, location=(0, 0, 0.07))
cube = bpy.context.object
cube.dimensions = (0.24, 0.16, 0.14)
record(BOX, True, snap())
assert on_table(cube) and len(cube.data.vertices) == 8 and len(cube.data.polygons) == 6
facade = cube.data.materials[cube.data.polygons[0].material_index]
assert any(node.type == "TEX_BRICK" for node in facade.node_tree.nodes)
for lesson in (FACE, CORNER):
    start(scene, lesson)
    cube.rotation_euler.z = math.radians(45 if lesson == FACE else 0)
    record(lesson, False, snap())
    cube.rotation_euler.z = math.radians(0 if lesson == FACE else 45)
    record(lesson, True, snap())
    assert guides_overlay._find_subject_box(scene) == cube
    geom = guides_overlay.compute_perspective_geometry(scene)
    assert len(geom["corners"]) == 8 and len(geom["diagonals"]) == 4
    assert len(cube.data.materials) == 1 and cube.data.materials[0] == facade
start(scene, PITCH)
record(PITCH, False, snap())
scene.camera.rotation_euler.x = math.radians(65)
record(PITCH, True, snap())
start(scene, ORTHO)
view = next(area.spaces.active.region_3d for area in bpy.context.screen.areas if area.type == "VIEW_3D")
for mode in ("PERSP", "ORTHO"):
    view.view_perspective = mode
    record(ORTHO, mode == "ORTHO", snap())

scene = load("composition")
start(scene, CORNER)
box = guides_overlay._find_subject_box(scene)
assert box.get("sketch_model_facade") and on_table(box)
assert len(snap()["added"]) == 1 and len(box.data.vertices) == 8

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
  console.log(lesson, result.passed, result.score ?? Number(result.passed));
}
"""
subprocess.run(["node", "--input-type=module", "-e", script], cwd=ROOT,
               input=json.dumps(CASES).encode(), check=True)
print("PASS: four template contact rays, student identity, geometry and %d real scene score cases" % len(CASES))
