"""Blender 4.5 后台运行此文件：真实模板、五张材质卡、素材和手作两条路径。需要 PATH 中的 Node。"""

import json
from pathlib import Path
import subprocess
import sys

import bpy

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "extensions"))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from sketch_classroom import material_bench, roles, student_objects
from build_structure_samples import JAR_PROFILE, lathe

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


def check_path(handmade):
    signatures = []
    for index, lesson in enumerate(LESSONS):
        scene = open_room()
        if handmade:
            hand = lathe("jar", "小原手作罐", JAR_PROFILE, 0.20, (0.24, -0.04, 0))
            coords = [tuple(vertex.co) for vertex in hand.data.vertices]
            hand_surface = student_objects._make_principled_material("手作罐釉", roughness=.42)
            hand.data.materials.append(hand_surface)
        student_objects.ensure_requested_subjects(scene, lesson)
        start = state()
        CASES.append((lesson, False, start))
        objects = {obj.get("sketch_role"): obj for obj in scene.objects}
        jar = objects["jar"]
        assert len([obj for obj in scene.objects if obj.get("sketch_role") == "jar"]) == 1
        assert abs(student_objects.object_world_bounds(jar)["min"][2]) < 1e-6
        if handmade:
            assert jar == hand
            assert not jar.get("sketch_material_sample")
            assert tuple(round(n, 4) for n in jar.location) == (.24, -.04, 0.0)
            assert coords == [tuple(vertex.co) for vertex in jar.data.vertices]
            if index >= 3:
                assert jar.active_material == hand_surface
        else:
            assert jar.get("sketch_asset_id") == "asset-pottery-jar" and len(jar.data.vertices) == JAR_VERTICES
            assert jar.get("sketch_material_sample")
            assert max(jar.scale) - min(jar.scale) < 1e-6 and abs(jar.dimensions.z - .20) < 1e-6
            assert jar.active_material != jar["sketch_plaster"]
        card = scene["sketch_studio_objects"][material_bench.CARD]
        assert card.hide_select and not card.get("sketch_role")
        assert not any(item["name"] == card.name for item in start["added"] + start.get("outside", []))
        paper_values = [m.node_tree.nodes.get("Principled BSDF").inputs["Base Color"].default_value[0] for m in card.data.materials]
        assert [round(v, 3) for v in paper_values] == ([0.54, 0.32] if index < 3 else [0.84, 0.075])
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
        assert scene["sketch_studio_objects"][material_bench.CARD] == card
        assert next(obj for obj in scene.objects if obj.get("sketch_role") == "jar") == jar
        CASES.append((lesson, True, state()))
        if index == 4:
            for role in ("middle", "cup"):
                objects[role].active_material = jar.active_material
            CASES.append((lesson, False, state()))
    assert signatures[0] == signatures[1] == signatures[2]


def check_legacy():
    scene = open_room()
    mesh = student_objects._cylinder_mesh("陶罐网格", .08, .20)
    jar = student_objects._spawn_subject(scene, "陶罐", "jar", mesh, (0, 0, .10), {"roughness": .75})
    material = jar.active_material
    scene["sketch_lesson_id"] = scene["sketch_material_preset"] = LESSONS[1]
    bpy.context.view_layer.update()
    student_objects.ensure_requested_subjects(scene, LESSONS[1])
    assert len(jar.data.vertices) == JAR_VERTICES and jar.active_material == material and jar.get("sketch_material_sample")
    assert abs(student_objects.object_world_bounds(jar)["min"][2]) < 1e-6
    CASES.append((LESSONS[1], True, state()))


check_path(False)
check_path(True)
check_legacy()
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
print(f"MATERIAL BENCH PASS: {len(CASES)} scored snapshots, 2 sources x 5 lessons, legacy resumption")
