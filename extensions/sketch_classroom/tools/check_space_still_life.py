"""Run with Blender 4.5 in background. Exercise real meshes, camera rays and the shared Node scorer."""

import hashlib
import json
import shutil
import subprocess
import sys
import tempfile
import uuid
from pathlib import Path

import bpy
from mathutils import Vector

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "extensions"))
from sketch_classroom import annotation_regions, creation, roles, student_objects as students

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


def verify_carry(scene, group):
    names = [obj.name for obj in group]
    signature = [mesh_signature(obj) for obj in group]
    materials = [[slot.material.diffuse_color[:] for slot in obj.material_slots] for obj in group]
    scene[students.SETUP_ATTR] = '{"objects":[]}'
    creation.prepare({"attemptId": str(uuid.uuid4())})
    assert [obj.name for obj in group] == names
    assert [mesh_signature(obj) for obj in group] == signature
    assert [obj.get("sketch_role") for obj in group] == list(LAYERS)
    for obj, colors in zip(group, materials):
        if colors:
            assert [slot.material.diffuse_color[:] for slot in obj.material_slots] == colors
            assert obj.active_material_index == students.primary_material_slot(obj)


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
    if i == 4:
        verify_carry(scene, (front, middle, back))

# Retag only identifiable structure subjects; preserve their original topology and names.
for include_book in (False, True):
    scene = load()
    jar = students._spawn_subject(scene, "我的罐", "jar", students._cylinder_mesh("手作罐", .085, .20),
                                  (.24, -.04, .10))
    book = None
    if include_book:
        book = students._spawn_subject(scene, "我的速写本", "book", students._box_mesh("手作书", (.12, .21, .03)),
                                       (-.24, .04, .015))
    bpy.context.view_layer.update()
    group = start(scene, STEPS[0])
    assert group[1] == jar and group[1].name == "我的罐"
    if include_book:
        assert group[0] == book and group[0].name == "我的速写本"
    else:
        assert group[0].get("sketch_asset_id") == ASSETS[0]
    assert all(abs(students.object_world_bounds(obj)["min"][2]) < 1e-6 for obj in group)
    assert {item["role"] for item in snapshot()["added"]} == set(LAYERS)
    verify_carry(scene, group)

# Two independently saved structure cards and a genuine composition seed. Only layers are visible.
with tempfile.TemporaryDirectory() as temp:
    folder = Path(temp)
    scene = load()
    jar = students._spawn_subject(scene, "我独立完成的罐", "jar", students._cylinder_mesh("我的泥胎", .085, .20),
                                  (.24, -.04, .10), {"roughness": .37})
    signature = (jar.data.name, len(jar.data.vertices), students.material_readback(jar))
    upstream = folder / "04-2.blend"
    bpy.ops.wm.save_as_mainfile(filepath=str(upstream))
    original_digest = hashlib.sha256(upstream.read_bytes()).digest()
    shutil.copyfile(upstream, folder / "space-jar-source.blend")
    for source_name in (jar.name, None):
        bpy.ops.wm.open_mainfile(filepath=str(ROOT / "apps/web/public/blender-lessons/studio-room-composition.blend"))
        scene = bpy.context.scene
        students.ensure_requested_subjects(scene, roles.COMPOSITION_SIZE)
        sources = [obj for obj in scene.objects if obj.get("sketch_composition_preset")]
        assert len(sources) == 2
        book = students._spawn_subject(scene, "另外做的书", "book", students._box_mesh("书封", (.12, .21, .03)),
                                       (-.24, .04, .015))
        scene[students.SETUP_ATTR] = json.dumps({**SETUP, "jarSourceName": source_name})
        bpy.ops.wm.save_as_mainfile(filepath=str(folder / "exercise.blend"))
        group = start(scene, STEPS[0])
        assert group[0] == book and group[1].name == "我独立完成的罐"
        assert (group[1].data.name, len(group[1].data.vertices), students.material_readback(group[1])) == signature
        assert all(obj.hide_get() and obj.hide_render for obj in sources)
        assert set(obj for obj in scene.objects if obj.type == "MESH" and not obj.hide_render
                   and obj not in students.template_objects(scene)) == set(group)
        assert start(scene, STEPS[0]) == group
        verify_carry(scene, group)
    assert hashlib.sha256(upstream.read_bytes()).digest() == original_digest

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
verify_carry(scene, legacy)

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
print("PASS: five fresh space cards, real occlusion masks, partial/full handmade and legacy carry, %d score cases" % len(CASES))
