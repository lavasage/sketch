"""Exercise the Wave 1 light copies and their real Blender camera rays, without a server."""

import json
import shutil
import subprocess
import sys
import tempfile
from collections import Counter
from pathlib import Path

import bpy
from mathutils import Vector
from bpy_extras.object_utils import world_to_camera_view

ROOT = Path(__file__).resolve().parents[3]
ASSETS = ROOT / "apps/web/public/blender-lessons"
sys.path.insert(0, str(ROOT / "extensions"))
from sketch_classroom import annotation_regions as regions
from sketch_classroom.tools.check_room_lessons import command


def visible(scene):
    return {obj for obj in scene.objects if obj.visible_get() and not obj.hide_render}


def camera_map(scene, cube, key):
    camera = scene.camera
    frame = camera.data.view_frame(scene=scene)
    left, right = min(p.x for p in frame), max(p.x for p in frame)
    low, high = min(p.y for p in frame), max(p.y for p in frame)

    def ray(col, row):
        x = left + (right - left) * (col + 0.5) / regions.COLUMNS
        y = high - (high - low) * (row + 0.5) / regions.ROWS
        direction = Vector((x, y, frame[0].z))
        return camera.matrix_world.translation, camera.matrix_world.to_quaternion() @ direction.normalized()

    grid = regions.sample_regions(scene, bpy.context.evaluated_depsgraph_get(), ray, visible(scene), cube, key)
    counts = Counter(grid["tiles"])
    print("64x48 annotation hits", dict(sorted(counts.items())), flush=True)
    assert all(counts[str(i)] >= 20 for i in range(5)), counts
    # Each target has a solid 3x3 interior, not just a sliver or disconnected pixels.
    for label in "1234":
        assert any(all(grid["tiles"][(y + dy) * regions.COLUMNS + x + dx] == label
                       for dy in range(3) for dx in range(3))
                   for y in range(regions.ROWS - 2) for x in range(regions.COLUMNS - 2)), label
    # A real occluder directly in front of the lens must not acquire any target label.
    bpy.ops.mesh.primitive_cube_add(size=0.2)
    blocker = bpy.context.object
    blocker.location = camera.matrix_world @ Vector((0, 0, -0.21))
    blocker.rotation_euler = camera.matrix_world.to_euler()
    bpy.context.view_layer.update()
    covered = regions.sample_regions(scene, bpy.context.evaluated_depsgraph_get(), ray, visible(scene), cube, key)
    assert set(covered["tiles"]) == {"0"}
    bpy.data.objects.remove(blocker, do_unlink=True)


def grade(lesson, snap, point=None):
    script = """
      import { readFileSync } from 'node:fs';
      import { scoreLevel } from './docs/design/levels/tools/score.mjs';
      const [id, snapshot, pointShadow] = JSON.parse(readFileSync(0, 'utf8'));
      const levels = JSON.parse(readFileSync('docs/design/levels/batch3.levels.json')).levels;
      console.log(JSON.stringify(scoreLevel(levels.find(l => l.id === id), snapshot, { pointShadow })));
    """
    run = subprocess.run(["node", "--input-type=module", "-e", script], cwd=ROOT,
                         input=json.dumps([lesson, snap, point]), capture_output=True, encoding="utf-8", check=True)
    return json.loads(run.stdout)


def exercise(tmp, lesson, carried, legacy=False):
    path = tmp / "copy.blend"
    source = "studio-room-composition.blend" if carried else "studio-room-shadow-tile.blend"
    shutil.copyfile(ASSETS / source, path)
    bpy.ops.wm.open_mainfile(filepath=str(path))
    scene = bpy.context.scene
    if carried:
        bpy.ops.mesh.primitive_cube_add(size=0.25, location=(-0.1625, 0.0, 0.125))
        obj = bpy.context.object
        obj.name = "学生方盒"
        obj["sketch_role"] = "subject-cube"
        bpy.ops.mesh.primitive_uv_sphere_add(radius=0.10, location=(0.0875, -0.0625, 0.10))
        bpy.context.object["sketch_role"] = "subject-sphere"
        bpy.ops.wm.save_as_mainfile(filepath=str(path))
    if legacy:
        original = scene["sketch_studio_objects"]["shape-cube"]
        duplicate = original.copy()
        duplicate.data = original.data.copy()
        scene.collection.objects.link(duplicate)
        duplicate["sketch_role"] = "subject-cube"
        scene["sketch_lesson_id"] = lesson
        scene["sketch_studio_objects"]["key-light"].location = (0.45, -0.45, 0.55)
        bpy.ops.wm.save_as_mainfile(filepath=str(path))
    (tmp / "setup.json").write_text(json.dumps({"objects": [], "isolate": ["subject-cube"]}), encoding="utf-8")
    command("open_exercise", path, lessonId=lesson)
    by_role = {o.get("sketch_role"): o for o in visible(scene)}
    cube, key = by_role["subject-cube"], by_role["key-light"]
    assert not {"shape-cube", "shape-sphere", "subject-sphere", "limit-line", "target-tile"}.intersection(by_role)
    assert not carried or cube.name == "学生方盒"
    def check():
        return command("read_scene", path, lessonId=lesson)["snapshot"]

    if lesson == "light-04-three-planes":
        assert grade(lesson, check())["passed"] is legacy
        assert all(o.get("sketch_role") != "shape-cube" for o in scene.objects)
        key.location = (0.45, -0.45, 0.55)
        assert grade(lesson, check())["score"] == 1
        camera_map(scene, cube, key)
    elif lesson == "light-04-kinds":
        hard = check()
        assert hard["lights"]["key-light"]["type"] == "POINT"
        assert not grade(lesson, hard, hard)["passed"]
        key.data.type = "AREA"
        key.data.size = 0.35
        soft = check()
        assert not grade(lesson, soft)["passed"]
        result = grade(lesson, soft, hard)
        assert result["score"] == 1, result
        key.data.size = 0.02
        assert not grade(lesson, check(), hard)["passed"]
        command("open_exercise", path, lessonId=lesson)
        assert key.data.type == "AREA" and abs(key.data.size - 0.02) < 1e-5
    elif lesson == "light-07-contrast":
        assert not grade(lesson, check())["passed"]
        by_role["fill-light"].data.energy = 20
        assert grade(lesson, check())["score"] == 1
    elif lesson == "light-06-real-source":
        import math
        key.location = (-0.55, -0.45, 0.45)
        key.rotation_euler = (math.radians(62), 0, math.radians(-24))
        key.data.color = (0.9, 0.95, 1)
        key.data.energy = 40
        assert grade(lesson, check())["score"] == 1
        window = by_role["window-outline"]
        assert not window.visible_shadow and window in scene["sketch_studio_objects"].values()
        projected = [world_to_camera_view(scene, scene.camera, window.matrix_world @ v.co) for v in window.data.vertices]
        assert all(0 < p.x < 1 and 0 < p.y < 1 and p.z > 0 for p in projected), projected
        eye = scene.camera.matrix_world.translation
        graph = bpy.context.evaluated_depsgraph_get()
        for polygon in window.data.polygons:
            destination = window.matrix_world @ polygon.center
            assert scene.ray_cast(graph, eye, (destination - eye).normalized())[4] == window


with tempfile.TemporaryDirectory(prefix="sketch-light-studies-") as folder:
    for carried in (False, True):
        for lesson in ("light-04-three-planes", "light-04-kinds", "light-06-real-source", "light-07-contrast"):
            directory = Path(folder) / f"{lesson}-{carried}"
            directory.mkdir()
            exercise(directory, lesson, carried)
            print("PASS", lesson, "composition" if carried else "preset", flush=True)
    legacy = Path(folder) / "legacy"
    legacy.mkdir()
    exercise(legacy, "light-04-three-planes", False, legacy=True)
    print("PASS legacy overlapping boxes retain the student's box and moved lamp", flush=True)
