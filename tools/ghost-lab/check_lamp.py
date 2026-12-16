"""Test the real lamp guide and export a native Blender snapshot for scoreLevel."""
import json
from pathlib import Path
import sys
from unittest.mock import patch

import bpy
from mathutils import Vector

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "extensions"))
from sketch_classroom import goal_ghost, roles, runner, student_objects, work_volume

assert bpy.app.background and not bpy.data.filepath
ROOM = ROOT / "apps/web/public/blender-lessons/studio-room-structure.blend"
SESSION = "e08b0e10-71af-49d4-ae56-c795ce96b321"
ATTEMPT = "a08b0e10-71af-49d4-ae56-c795ce96b321"
levels = json.loads((ROOT / "curriculum/levels/modeling.levels.json").read_text("utf8"))
GUIDE = next(level["lampGuide"] for level in levels["levels"]
             if level["id"] == goal_ghost.LAMP_LESSON)
bpy.ops.wm.open_mainfile(filepath=str(ROOM))
scene = bpy.context.scene
scene[student_objects.SETUP_ATTR] = json.dumps({"objects": GUIDE["objects"]})
count = len(scene.objects)
open_lamp = {
    "type": "open_exercise", "exercisePath": str(ROOM), "lessonId": goal_ghost.LAMP_LESSON,
    "sessionId": SESSION, "attemptId": ATTEMPT, "sceneGuide": {**GUIDE, "kind": "lamp"},
    "leaseExpiresAt": "2099-01-01T00:00:00Z",
}
# Exercise the real entry point while keeping the checked-in template read-only.
with patch.object(runner, "_save_mainfile"), patch.object(runner, "_reveal_window"):
    result = runner.run_command(open_lamp)
assert result.ok, result.message
assert len(scene.objects) == count and not result.result["snapshot"]["added"]
assert goal_ghost.guide_visible(scene)

volume = work_volume.read(scene)
vertices = goal_ghost.lamp_lines(volume, GUIDE)
assert len(vertices) > 350 and len(vertices) % 2 == 0
base_location = Vector(GUIDE["objects"][0]["location"])
ring = [v for v in vertices if abs(v.z - .001) < 1e-6]
assert len(ring) == 72
assert all(abs((v - base_location).xy.length - GUIDE["radius"]) < 1e-6 for v in ring)
offset = Vector((.3, -.1, .27))
shifted = {key: list(Vector(volume[key]) + offset) for key in ("min", "max")}
assert all((b - a - offset).length < 1e-6
           for a, b in zip(vertices, goal_ghost.lamp_lines(shifted, GUIDE)))
assert all((vertices[i] - vertices[i + 1]).length > 1e-6 for i in range(0, len(vertices), 2))

with goal_ghost.hide_during_capture():
    assert goal_ghost._hidden
assert not goal_ghost._hidden and goal_ghost.guide_visible(scene)
connection = runner.Runner()
verdict = {"exercisePath": str(ROOM), "passed": True, "commandId": "test-check-1"}
read_lamp = {**open_lamp, "type": "read_scene"}
with patch.object(runner, "_save_mainfile"):
    assert connection._handle_command({**read_lamp, "commandId": "cancelled-check"})
    assert connection._handle_command({**read_lamp, "commandId": "test-check-1"})
assert connection._guide_check_id == "test-check-1"
connection._apply_guide_verdict({**verdict, "commandId": "cancelled-check"})
connection._apply_guide_verdict({**verdict, "exercisePath": str(ROOM.with_name("another.blend"))})
connection._apply_guide_verdict({**verdict, "passed": False})
assert goal_ghost.guide_visible(scene)
connection._apply_guide_verdict(verdict)
assert not goal_ghost.guide_visible(scene)
goal_ghost.set_guide_visible(scene, True)
connection._apply_guide_verdict(verdict)
assert goal_ghost.guide_visible(scene)
with patch.object(runner, "_save_mainfile"):
    assert connection._handle_command({**read_lamp, "commandId": "test-check-2"})
connection._apply_guide_verdict({**verdict, "commandId": "test-check-2"})
assert not goal_ghost.guide_visible(scene)

parts = []
for target, create in zip(GUIDE["objects"], (bpy.ops.mesh.primitive_cube_add,
                                              bpy.ops.mesh.primitive_cylinder_add,
                                              bpy.ops.mesh.primitive_cone_add)):
    position = Vector(target["location"])
    position.z *= 1.1
    position.x += .06
    create(location=position)
    part = bpy.context.object
    part.dimensions = Vector(target["dimensions"]) * 1.1
    parts.append(part)

base, rod, shade = parts
bpy.context.view_layer.update()
for child in (rod, shade):
    child.parent = base
    child.matrix_parent_inverse = base.matrix_world.inverted()
bpy.context.view_layer.update()

snapshot = roles.snapshot(SESSION, ATTEMPT)
actual = {part["role"]: part for part in snapshot["added"]}
assert set(actual) == {"lamp-base", "lamp-rod", "lamp-shade"}
assert actual["lamp-rod"]["parent"] == actual["lamp-shade"]["parent"] == "lamp-base"
assert abs(actual["lamp-base"]["tableLocation"][0] - .06) < 1e-6
assert abs(actual["lamp-base"]["tableBounds"]["min"][2]) < 1e-6
assert abs(actual["lamp-base"]["dimensions"][0] - .154) < 1e-6
output = ROOT / "test-results/ghost-lab/valid.json"
output.parent.mkdir(parents=True, exist_ok=True)
output.write_text(json.dumps(snapshot, ensure_ascii=False), encoding="utf8")

base.location.x += 1.0
bpy.context.view_layer.update()
outside = roles.snapshot(SESSION, ATTEMPT)
assert not outside["added"]
assert {part["role"] for part in outside["outside"]} == set(actual)
with patch.object(runner, "_save_mainfile"), patch.object(runner, "_reveal_window"):
    assert connection._handle_command({**read_lamp, "commandId": "prior-lamp"})
    assert connection._handle_command({**open_lamp, "lessonId": "structure-02-jar", "sceneGuide": None})
    assert not goal_ghost.has_guide(scene)
    assert connection._handle_command(open_lamp)
assert not connection.last_error
connection._apply_guide_verdict({**verdict, "commandId": "prior-lamp"})
assert goal_ghost.guide_visible(scene)
goal_ghost.clear()
assert not goal_ghost.has_guide(scene)

print("PASS lamp guide, verdict lifecycle and native Blender snapshot", bpy.app.version_string)
