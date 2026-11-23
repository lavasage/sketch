"""QA：在一个后台 Blender 文件里走一遍构图三关，留下数值证据。"""

import json
import sys
from pathlib import Path

import bpy

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from check_room_lessons import ATTEMPT, SESSION
from sketch_classroom import roles, runner

PLACE = "composition-00-place"
SIZE = "composition-01-how-big"
POSITION = "composition-02-where"


def run(path, kind, lesson, **extra):
    result = runner.run_command({
        "type": kind, "exercisePath": str(path), "sessionId": SESSION, "attemptId": ATTEMPT,
        "lessonId": lesson, **extra,
    })
    if not result.ok:
        raise RuntimeError(f"{result.code}: {result.message}")
    return result.result["snapshot"]


def check(source, out):
    bpy.ops.wm.open_mainfile(filepath=str(source))
    initial = run(source, "open_exercise", PLACE)
    assert initial["added"] == []
    setup = json.loads(bpy.context.scene["sketch_setup"])["objects"]
    cube, sphere = setup
    bpy.ops.mesh.primitive_cube_add(location=bpy.context.scene.cursor.location)
    obj = bpy.context.object
    oversized = run(source, "read_scene", PLACE)
    assert oversized["added"] == [] and [item["name"] for item in oversized["outside"]] == [obj.name]
    obj.dimensions = cube["dimensions"]
    resized = run(source, "read_scene", PLACE)
    assert resized["outside"] == []
    obj.location = cube["location"]
    bpy.ops.mesh.primitive_uv_sphere_add(location=sphere["location"])
    bpy.context.object.dimensions = sphere["dimensions"]
    placed = run(source, "read_scene", PLACE, goalGhost={"roles": ["subject-cube"]})
    assert {obj["role"] for obj in placed["added"]} == {"subject-cube", "subject-sphere"}

    run(source, "open_exercise", SIZE)
    camera = roles.find_role("camera-main")
    assert all(camera.lock_rotation) and all(camera.lock_location)
    size = {}
    for intent, focal in (("open", 42), ("balanced", 76.4), ("full", 95)):
        camera.data.lens = focal
        size[intent] = run(source, "read_scene", SIZE)

    run(source, "open_exercise", POSITION)
    assert not any(camera.lock_rotation) and all(camera.lock_location) and camera.data.lens == 46
    camera.rotation_quaternion = (0.77902794, 0.625704269, -0.025123664, -0.031280011)
    position = run(source, "read_scene", POSITION)
    assert position["added"] == placed["added"]
    run(source, "open_exercise", SIZE)
    assert camera.data.lens == 95
    out.write_text(json.dumps({
        "initial": initial, "oversized": oversized, "resized": resized,
        "placed": placed, "size": size, "position": position,
    }, ensure_ascii=False, indent=2), encoding="utf-8")


if __name__ == "__main__":
    source, out = [Path(value).resolve() for value in sys.argv[sys.argv.index("--") + 1:]]
    check(source, out)
