"""Run 02-1 and 07-1 against the shipped scene templates and shared scorer."""

import json
from pathlib import Path
import subprocess
import sys
from unittest.mock import patch

import bpy
from mathutils import Vector

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "extensions"))
from sketch_classroom import goal_ghost, roles, runner, student_objects, work_volume

SESSION = "e08b0e10-71af-49d4-ae56-c795ce96b321"
ATTEMPT = "a08b0e10-71af-49d4-ae56-c795ce96b321"
CASES = {}


def setup(catalog, lesson, template):
    unit = json.loads((ROOT / f"curriculum/levels/{catalog}.levels.json").read_text("utf8"))
    guide = next(level["sceneGuide"] for level in unit["levels"] if level["id"] == lesson)
    room = ROOT / "apps/web/public/blender-lessons" / (template + ".blend")
    bpy.ops.wm.open_mainfile(filepath=str(room))
    command = {
        "type": "open_exercise", "exercisePath": str(room), "lessonId": lesson,
        "sessionId": SESSION, "attemptId": ATTEMPT, "sceneGuide": guide,
        "leaseExpiresAt": "2099-01-01T00:00:00Z",
    }
    opened = runner.run_command(command)
    assert opened.ok, opened.message
    scene = bpy.context.scene
    assert goal_ghost.has_guide(scene, lesson)
    assert goal_ghost.guide_visible(scene) and not goal_ghost._handler
    assert json.loads(scene[student_objects.SETUP_ATTR])["objects"] == guide["objects"]
    count = len(scene.objects)
    volume = work_volume.read(scene)
    vertices = goal_ghost.guide_lines(volume, guide)
    assert len(vertices) >= 100 and len(vertices) % 2 == 0
    assert all((a - b).length > 1e-6 for a, b in zip(vertices[::2], vertices[1::2]))
    offset = Vector((.3, -.17, .4))
    shifted = {key: list(Vector(volume[key]) + offset) for key in ("min", "max")}
    assert all((b - a - offset).length < 1e-6
               for a, b in zip(vertices, goal_ghost.guide_lines(shifted, guide)))
    if guide["kind"] == "layers":
        assert max(v.z for v in vertices) - min(v.z for v in vertices) < 1e-6
        origin = goal_ghost._table_origin(volume)
        # Check each configured frame independently, including its full width and depth.
        for target in guide["objects"]:
            frame = goal_ghost.guide_lines(volume, {**guide, "objects": [target]})
            for index, length in enumerate(target["region"]):
                ends = [v[index] - origin[index] for v in frame]
                center = target["location"][index]
                assert abs(min(ends) - (center - length / 2)) < 1e-6
                assert abs(max(ends) - (center + length / 2)) < 1e-6
    else:
        assert not opened.result["snapshot"]["added"]
        z = goal_ghost._table_origin(volume).z + .001
        assert len([v for v in vertices if abs(v.z - z) < 1e-6]) >= 144
    assert len(scene.objects) == count
    return scene, command, guide


def lifecycle(scene, command, next_lesson):
    connection = runner.Runner()
    goal_ghost.set_guide_visible(scene, False)
    assert not goal_ghost.guide_visible(scene)
    goal_ghost.set_guide_visible(scene, True)
    assert goal_ghost.guide_visible(scene)

    def capture(*_args):
        assert goal_ghost._hidden
        return {"status": runner.frame.STATUS_UNAVAILABLE}

    read = {**command, "type": "read_scene"}
    with patch.object(runner.frame, "capture_viewport", side_effect=capture) as shot:
        assert connection._handle_command({**read, "commandId": "old-check"})
        assert connection._handle_command({**read, "commandId": "check", "framePath": "test.png"})
        shot.assert_called_once()
    assert not goal_ghost._hidden and goal_ghost.guide_visible(scene)
    assert connection._guide_check_id == "check"
    verdict = {"exercisePath": command["exercisePath"], "passed": True, "commandId": "check"}
    connection._apply_guide_verdict({**verdict, "commandId": "old-check"})
    connection._apply_guide_verdict({**verdict, "passed": False})
    connection._apply_guide_verdict({**verdict, "exercisePath": command["exercisePath"] + ".other"})
    assert goal_ghost.guide_visible(scene)
    connection._apply_guide_verdict(verdict)
    assert not goal_ghost.guide_visible(scene)
    goal_ghost.set_guide_visible(scene, True)
    connection._apply_guide_verdict(verdict)
    assert goal_ghost.guide_visible(scene)
    assert connection._handle_command({**read, "commandId": "pre-switch"})
    cube = next((obj for obj in scene.objects if obj.get("sketch_role") == "subject-cube"), None)
    if cube is not None:
        position = cube.location.copy()
        assert not any(cube.lock_location)
    assert connection._handle_command({**command, "lessonId": next_lesson, "sceneGuide": None})
    assert not goal_ghost.has_guide(scene)
    if cube is not None:
        assert cube.location == position and all(cube.lock_location)
    assert connection._handle_command(command)
    if cube is not None:
        assert cube.location == position and not any(cube.lock_location)
    connection._apply_guide_verdict({**verdict, "commandId": "pre-switch"})
    assert goal_ghost.guide_visible(scene)
    goal_ghost.clear()
    assert not goal_ghost.has_guide(scene)


def check(name, lesson, passed, failed=None, advice=None):
    bpy.context.view_layer.update()
    CASES[name] = {
        "lesson": lesson, "passed": passed, "failed": failed, "advice": advice,
        "snapshot": roles.snapshot(SESSION, ATTEMPT),
    }


def composition():
    lesson = "composition-00-place"
    scene, command, guide = setup("modeling", lesson, "studio-room-composition")
    check("02 empty", lesson, False, "cube-shape", "Shift+A")
    origin = goal_ghost._table_origin(work_volume.read(scene))
    objects = []
    for target, create, scale in zip(guide["objects"],
            (bpy.ops.mesh.primitive_cube_add, bpy.ops.mesh.primitive_uv_sphere_add), (1.12, .90)):
        create(location=origin)
        obj = bpy.context.object
        if target["primitive"] == "cube":
            check("02 default primitive", lesson, False, "cube-shape", "按 S 缩小")
        obj.name = "我的静物"
        obj.dimensions = Vector(target["dimensions"]) * scale
        x, y, z = target["location"]
        obj.location = origin + Vector((x - .025, y + .015, z * scale))
        objects.append(obj)
    cube, sphere = objects
    cube.rotation_euler.z = .24
    check("02 reasonable variant", lesson, True)
    assert {item["role"] for item in CASES["02 reasonable variant"]["snapshot"]["added"]} == {
        "subject-cube", "subject-sphere",
    }
    cube.location.z += .025
    check("02 floating", lesson, False, "cube-ground", "向下移")
    cube.location.z -= .029
    check("02 slight support-plane variation", lesson, True)
    cube.location.z -= .012
    check("02 sunken", lesson, False, "cube-ground", "向上提")
    cube.location.z += .016
    cube.location.x -= .09
    check("02 circle boundary", lesson, False, "cube-zone", "虚线圈")
    cube.location.x += .09
    old_cube, old_sphere = cube.location.copy(), sphere.location.copy()
    cube.location.x = origin.x + guide["objects"][0]["location"][0] + .075
    sphere.location.x = origin.x + guide["objects"][1]["location"][0] - .075
    cube.location.y = sphere.location.y = origin.y - .05
    check("02 overlap inside both circles", lesson, False, "separation", "空隙")
    cube.location, sphere.location = old_cube, old_sphere
    bpy.data.objects.remove(sphere, do_unlink=True)
    check("02 missing sphere", lesson, False, "sphere-shape", "经纬球")
    lifecycle(scene, command, "composition-01-how-big")


def layers():
    lesson = "space-01-layers"
    scene, command, guide = setup("batch4", lesson, "studio-room-structure")
    parts = {obj.get("sketch_role"): obj for obj in scene.objects}
    front, middle, back = (parts[target["role"]] for target in guide["objects"])
    check("07 initially one row", lesson, False, "order", "台前")
    front.location.y -= .25
    back.location.y += .24
    middle.location.x += .09
    check("07 separated layers", lesson, True)
    # Test the nearest edges of adjacent guide bands, including the pitched camera.
    for sign in (-1, 1):
        for obj, target, side in zip((front, middle, back), guide["objects"], (sign, -sign, sign)):
            obj.location.y = target["location"][1] + side * target["region"][1] / 2
        check(f"07 adjacent edges {sign}", lesson, True)
    front.location.y, middle.location.y, back.location.y = -.25, 0, .24
    middle.location.z -= .004
    check("07 small support tolerance", lesson, True)
    for next_lesson in ("space-02-overlap", "space-03-depth-of-field", "space-04-mark-layers", "space-05-finish"):
        scene["sketch_lesson_id"] = next_lesson
        assert not roles.snapshot(SESSION, ATTEMPT)["outside"], next_lesson
        middle.location.z -= .02
        assert roles.snapshot(SESSION, ATTEMPT)["outside"], next_lesson
        middle.location.z += .02
    scene["sketch_lesson_id"] = lesson
    middle.location.z += .004
    front.location.y, back.location.y = back.location.y, front.location.y
    check("07 reversed", lesson, False, "order", "台后")
    front.location.y, back.location.y = -.07, .08
    check("07 shallow gaps", lesson, False, "order", "按 Y")
    front.location.y, back.location.y = -.24, .25
    middle.location.z += .04
    check("07 floating middle", lesson, False, "middle-ground", "向下移")
    middle.location.z -= .04
    bpy.data.objects.remove(back, do_unlink=True)
    check("07 missing back", lesson, False, "order", "后景静物")
    lifecycle(scene, command, "space-02-overlap")


assert bpy.app.background and bpy.app.version[:3] == (4, 5, 17)
with patch.object(runner, "_save_mainfile"), patch.object(runner, "_reveal_window"):
    composition()
    layers()

# Replay the same real Blender readback through the two production entry points.
subprocess.run(["node", "--input-type=module", "-e", """
  import assert from "node:assert/strict";
  import { readFileSync } from "node:fs";
  import { scoreLevel } from "./apps/web/src/course/score-reference.js";
  import { gradeScene } from "./services/local-connector/src/connector/homework-score.ts";
  import { parseSnapshot } from "./services/local-connector/src/protocol.ts";
  const cases = JSON.parse(readFileSync(0, "utf8"));
  const levels = ["modeling", "batch4"].flatMap(name =>
    JSON.parse(readFileSync("curriculum/levels/" + name + ".levels.json", "utf8")).levels);
  for (const [name, { lesson, snapshot, passed, failed, advice }] of Object.entries(cases)) {
    const parsed = parseSnapshot(snapshot, lesson);
    const web = scoreLevel(levels.find(item => item.id === lesson), parsed);
    const local = gradeScene({ commands: {} }, { attemptId: snapshot.attemptId },
      { result: { snapshot: parsed } }, lesson);
    assert.deepEqual(local, web, name + " (web and connector mismatch)");
    assert.equal(web.passed, passed, name);
    if (failed) {
      const term = web.terms.find(item => item.id === failed);
      assert(term.hit < 1 && term.advice?.includes(advice), name + ": " + JSON.stringify(term));
    }
    console.log("PASS " + name + " (web = connector)");
  }
"""], input=json.dumps(CASES).encode("utf8"), cwd=ROOT, check=True)
print("PASS placement and layers guide lifecycle", bpy.app.version_string)
