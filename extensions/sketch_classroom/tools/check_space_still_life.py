"""Run with Blender 4.5 in background. Exercise real meshes, camera rays and the shared Node scorer."""

import json
import shutil
import tempfile
import subprocess
import sys
import uuid
from pathlib import Path

import bpy
from mathutils import Vector

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "extensions"))
from sketch_classroom import annotation_regions, roles, runner, student_objects as students

LAYERS = ("front", "middle", "back")
ASSETS = ("asset-book", "asset-pottery-jar", "asset-vase")
STEPS = ("space-01-layers", "space-02-overlap", "space-03-depth-of-field", "space-04-mark-layers", "space-05-finish")
SETUP = {"objects": [{"role": role, "primitive": kind, "location": [0, 0, 0], "allowAssets": True}
                     for role, kind in zip(LAYERS, ("cube", "uv_sphere", "cylinder"))]}
CASES = []


def load():
    bpy.ops.wm.open_mainfile(filepath=str(ROOT / "apps/web/public/blender-lessons/studio-room-structure.blend"))
    scene = bpy.context.scene
    scene[students.SETUP_ATTR] = json.dumps(SETUP)
    return scene


def start(scene, lesson):
    students.ensure_requested_subjects(scene, lesson)
    bpy.context.view_layer.update()
    objects = {obj.get("sketch_role"): obj for obj in scene.objects}
    return tuple(objects[role] for role in LAYERS)


def snapshot():
    return roles.snapshot(str(uuid.uuid4()), str(uuid.uuid4()))


def record(lesson, expected, intent=None):
    CASES.append({"lesson": lesson, "expected": expected, "intent": intent, "snapshot": snapshot()})


def regions(scene):
    bpy.context.view_layer.update()
    cam = scene.camera
    tr, br, bl, tl = cam.data.view_frame(scene=scene)
    def ray(col, row):
        u = (col + .5) / annotation_regions.COLUMNS
        v = (row + .5) / annotation_regions.ROWS
        point = tl.lerp(tr, u).lerp(bl.lerp(br, u), v)
        return cam.location, (cam.matrix_world @ point - cam.location).normalized()
    return annotation_regions.sample_regions(
        scene, bpy.context.evaluated_depsgraph_get(), ray, set(scene.objects),
    )["tiles"]


def mesh_signature(obj):
    return (obj.data.name, len(obj.data.vertices), tuple(obj.matrix_world.translation),
            tuple(obj.rotation_euler), tuple(obj.scale), tuple(p.material_index for p in obj.data.polygons))


for i, lesson in enumerate(STEPS):
    scene = load()
    front, middle, back = start(scene, lesson)
    assert tuple(obj.get("sketch_asset_id") for obj in (front, middle, back)) == ASSETS
    assert {item["role"] for item in snapshot()["added"]} == set(LAYERS)
    assert all(abs(students.object_world_bounds(obj)["min"][2]) < 1e-6 for obj in (front, middle, back))
    if i == 0:
        finishes = [students.material_readback(obj, primary=True) for obj in (front, middle, back)]
        cover, pottery, glaze = finishes
        assert cover["value"] < glaze["value"] < pottery["value"], finishes
        assert glaze["roughness"] < pottery["roughness"] < cover["roughness"], finishes
        record(lesson, False)
        front.location.y, back.location.y = -.22, .22
        record(lesson, True)
    if i == 1:
        record(lesson, True, "apart")
        record(lesson, False, "overlap")
        front.location.x = -.07
        record(lesson, True, "overlap")
        record(lesson, False, "apart")
        front.location.z = .20
        record(lesson, False, "overlap")  # Within the permissible area fraction, but cuts off the rim.
        front.location.z = 0
        front.scale *= 3
        front.location.x = 0
        record(lesson, False, "overlap")
    if i == 2:
        dof = scene.camera.data.dof
        dof.aperture_fstop = 2.8
        dof.focus_object = middle
        dof.use_dof = False
        record(lesson, False)
        dof.use_dof = True
        dof.focus_object = front
        record(lesson, False)
        dof.focus_object = middle
        record(lesson, True)
    if i == 3:
        front.hide_set(True)
        baseline = regions(scene)
        front.hide_set(False)
        for x, overlap in ((-.22, False), (-.07, True)):
            front.location.x = x
            tiles = regions(scene)
            counts = [tiles.count(code) for code in "123"]
            assert min(counts) >= 64 and tiles[0] == "0", counts
            blocked = [i for i, (old, new) in enumerate(zip(baseline, tiles)) if old == "2" and new == "1"]
            if overlap:
                assert .05 < len(blocked) / baseline.count("2") < .3
                # At least the upper fifth of the jar silhouette, including its rim, is exposed.
                jar_rows = [i // 64 for i, code in enumerate(baseline) if code == "2"]
                assert min(i // 64 for i in blocked) > min(jar_rows) + .2 * (max(jar_rows) - min(jar_rows))
            else:
                assert not blocked
            print("07-4 camera rays: X=%.2f, clickable=%s, obscured middle=%.2f%%" %
                  (x, counts, 100 * len(blocked) / baseline.count("2")))
# A legacy checkpoint already has roles. Opening any later card must not replace these meshes or transforms.
scene = load()
legacy = (
    students._spawn_subject(scene, "前景方体", "front", students._cube_mesh("方体", .14), (-.18, -.22, .07)),
    students._spawn_subject(scene, "中景球体", "middle", students._uv_sphere_mesh("球体", .085), (0, 0, .085)),
    students._spawn_subject(scene, "后景圆柱", "back", students._cylinder_mesh("圆柱", .07, .22), (.18, .22, .11)),
)
bpy.context.view_layer.update()
original = [mesh_signature(obj) for obj in legacy]
for lesson in STEPS:
    assert start(scene, lesson) == legacy and [mesh_signature(obj) for obj in legacy] == original
    assert {item["role"] for item in snapshot()["added"]} == set(LAYERS)

# Switching tabs in the same open study must keep a drag made since the last check.
with tempfile.TemporaryDirectory() as temporary:
    path = Path(temporary) / "same-study.blend"
    shutil.copyfile(ROOT / "apps/web/public/blender-lessons/studio-room-structure.blend", path)
    (path.parent / "setup.json").write_text(json.dumps(SETUP), encoding="utf-8")
    bpy.ops.wm.open_mainfile(filepath=str(path))
    command = dict(attemptId=str(uuid.uuid4()), sessionId=str(uuid.uuid4()), exercisePath=str(path))
    def send(kind, lesson):
        return runner.run_command(dict(command, type=kind, lessonId=lesson))
    assert send("open_exercise", STEPS[0]).ok
    book = next(o for o in bpy.context.scene.objects if o.get("sketch_role") == "front")
    book.location.x = -.31
    assert send("open_exercise", STEPS[1]).ok
    assert abs(book.location.x + .31) < 1e-6
    assert send("read_scene", STEPS[0]).code == "different_project"
    assert send("read_scene", STEPS[1]).ok
    bpy.ops.wm.read_factory_settings(use_empty=True)

js = """
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {scoreLevel} from './docs/design/levels/tools/score.mjs';
const {levels} = JSON.parse(readFileSync('docs/design/levels/batch4.levels.json'));
for (const c of JSON.parse(readFileSync(0, 'utf8'))) {
  const result = scoreLevel(levels.find(l => l.id === c.lesson), c.snapshot,
    c.intent ? {intentId: c.intent} : {});
  console.log(c.lesson, c.intent ?? '', result.score, result.terms.map(t => t.value));
  assert.equal(result.passed, c.expected);
}
"""
subprocess.run(["node", "--input-type=module", "-e", js], input=json.dumps(CASES).encode(), cwd=ROOT, check=True)
print("PASS: five fresh space cards, real occlusion masks, same-unit mesh continuity, %d score cases" % len(CASES))
