"""Blender 4.5 后台运行此文件：真实模板、五张材质卡、材质与空间间距。需要 PATH 中的 Node。"""

import json
from pathlib import Path
import subprocess
import sys

import bpy

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "extensions"))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from sketch_classroom import material_bench, roles, student_objects

LESSONS = ["material-01-value", "material-02-roughness", "material-03-metal",
           material_bench.GLASS, material_bench.ASSIGN]
CASES = []
IDENTITY = "00000000-0000-4000-8000-000000000006"
# The authored hollow jar has 32 circular rings with 80 vertices, plus two axis points.
JAR_VERTICES = 32 * 80 + 2


def state():
    return roles.snapshot(IDENTITY, IDENTITY)


def open_room():
    path = ROOT / "apps/web/public/blender-lessons/studio-room-structure.blend"
    bpy.ops.wm.open_mainfile(filepath=str(path))
    return bpy.context.scene


def check_path():
    signatures = []
    for index, lesson in enumerate(LESSONS):
        scene = open_room()
        student_objects.ensure_requested_subjects(scene, lesson)
        start = state()
        CASES.append((lesson, False, start))
        objects = {obj.get("sketch_role"): obj for obj in scene.objects}
        jar = objects["jar"]
        assert len([obj for obj in scene.objects if obj.get("sketch_role") == "jar"]) == 1
        assert abs(student_objects.object_world_bounds(jar)["min"][2]) < 1e-6
        assert jar.get("sketch_asset_id") == "asset-pottery-jar" and len(jar.data.vertices) == JAR_VERTICES
        assert abs(jar.dimensions.z - .20) < 1e-6
        assert all("纸卡" not in obj.name for obj in scene.objects)
        members = scene["sketch_studio_objects"]
        assert members["drape"].hide_render and members["backdrop"].location.y > 2
        assert members["backdrop"].active_material == members["wall-left"].active_material
        assert not any(n.type == "TEX_WAVE" for n in members["backdrop"].active_material.node_tree.nodes)
        sheet = members[material_bench.PAPER_ROLE]
        assert sheet.name == "静物台 · 弯折衬纸" and sheet.active_material.name == "浅灰展品衬纸"
        assert sheet.hide_select and student_objects.is_room_fixture(sheet)
        flat = [v.co for v in sheet.data.vertices if abs(v.co.z) < 1e-6]
        assert len(flat) == 4 and sheet.dimensions.z >= .35
        for role in ("jar", "middle", "cup"):
            if role not in objects:
                continue
            bounds = student_objects.object_world_bounds(objects[role])
            for axis in (0, 1):
                assert min(v[axis] for v in flat) < bounds["min"][axis]
                assert max(v[axis] for v in flat) > bounds["max"][axis]
            assert abs(bounds["min"][2]) < 1e-5, (role, bounds)
        if index == 4:
            jar_bounds, ball_bounds, cup_bounds = [student_objects.object_world_bounds(objects[role])
                                                   for role in ("jar", "middle", "cup")]
            assert ball_bounds["min"][0] - jar_bounds["max"][0] > .025
            assert cup_bounds["min"][0] - ball_bounds["max"][0] > .025
        if index < 3:
            key = objects["key-light"]
            signatures.append((tuple(scene.camera.location), tuple(scene.camera.rotation_euler),
                               scene.camera.data.lens, tuple(key.location), key.data.energy, key.data.size))
        if index == 0:
            edits = {"jar": {"Base Color": (.30, .30, .30, 1)}}
        elif index == 1:
            edits = {"jar": {"Roughness": .75}}
        elif index == 2:
            edits = {"jar": {"Metallic": 1}}
        elif index == 3:
            cup = objects["cup"]
            assert scene.eevee.use_raytracing and cup.active_material.use_raytrace_refraction
            assert cup.active_material.thickness_mode == "SLAB"
            edits = {"cup": {"Transmission Weight": 1}}
        else:
            edits = {"jar": {"Roughness": .70}, "middle": {"Roughness": .25, "Metallic": 1},
                     "cup": {"Roughness": .10, "Transmission Weight": 1}}
        for role, settings in edits.items():
            obj = objects[role]
            if not obj.active_material:
                obj.data.materials.append(student_objects._make_principled_material("学生材质"))
            shader = next(n for n in obj.active_material.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
            for socket, value in settings.items():
                shader.inputs[socket].default_value = value
        student_objects.ensure_requested_subjects(scene, lesson)
        assert members[material_bench.PAPER_ROLE] == sheet
        assert len([obj for obj in scene.objects if obj.get("sketch_role") == material_bench.PAPER_ROLE]) == 1
        assert next(obj for obj in scene.objects if obj.get("sketch_role") == "jar") == jar
        CASES.append((lesson, True, state()))
        if index == 4:
            for role in ("middle", "cup"):
                objects[role].active_material = jar.active_material
            CASES.append((lesson, False, state()))
    assert signatures[0] == signatures[1] == signatures[2]


check_path()
subprocess.run(["node", "--input-type=module", "-e", """
    import fs from 'node:fs';
    import assert from 'node:assert/strict';
    import { scoreLevel } from './docs/design/levels/tools/score.mjs';
    const { levels } = JSON.parse(fs.readFileSync('./docs/design/levels/batch3.levels.json'));
    for (const [id, passed, snapshot] of JSON.parse(fs.readFileSync(0, 'utf8'))) {
        const score = scoreLevel(levels.find(level => level.id === id), snapshot);
        assert.equal(score.passed, passed, JSON.stringify({id, passed, score}));
    }
"""], input=json.dumps(CASES), text=True, cwd=ROOT, check=True)
print(f"MATERIAL BENCH PASS: {len(CASES)} scored snapshots, five independent stages")
