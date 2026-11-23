"""QA：用真实 Blender 后台回读两关的起点和参考解。"""

import argparse
import json
import shutil
import sys
from pathlib import Path

import bpy

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from sketch_classroom import roles, runner

SESSION = "9a2af6b7-332e-4199-88e7-899cf2d133ea"
ATTEMPT = "e0bd6550-e6e4-48ce-9c08-f326225319b9"


def command(kind, path, **extra):
    outcome = runner.run_command({
        "type": kind, "exercisePath": str(path), "sessionId": SESSION, "attemptId": ATTEMPT,
        **extra,
    })
    if not outcome.ok:
        raise RuntimeError(f"{outcome.code}: {outcome.message}")
    return outcome.result


def walk_around(path, level):
    bpy.ops.wm.open_mainfile(filepath=str(path))
    scene = bpy.context.scene
    marked = {obj.get("sketch_role"): obj for obj in scene.objects}
    expected = {"shape-cube", "shape-sphere", "shape-cylinder", "shape-cone"}
    assert expected <= set(marked)
    assert all(marked[role].hide_select for role in expected | {"support", "drape"})
    initial = {**command("read_scene", path)["snapshot"], "views": []}
    area = next(area for area in bpy.context.screen.areas if area.type == "VIEW_3D")
    view = area.spaces.active.region_3d
    view.view_perspective = "PERSP"
    captures = []
    for sample in level["solution"]["views"]:
        view.view_location = sample["viewLocation"]
        view.view_rotation = sample["viewRotation"]
        view.view_distance = sample["viewDistance"]
        captures.append(command("capture_view", path)["view"])
    return {"initial": initial, "solution": {**initial, "views": captures}}


def shadow_tile(path, level):
    bpy.ops.wm.open_mainfile(filepath=str(path))
    objects = {obj.get("sketch_role"): obj for obj in bpy.context.scene.objects}
    assert all(objects[role].hide_select for role in ("shape-cube", "shape-sphere", "support", "drape"))
    for label in ("target-tile", "limit-line"):
        overlay = objects[label]
        assert overlay.hide_select and len(overlay.data.polygons) > 0
        assert max(abs(vertex.co.z - 0.0018) for vertex in overlay.data.vertices) < 1e-6
    initial = command("read_scene", path)["snapshot"]
    assert initial.get("added") == []
    main = objects["key-light"]
    assert not main.hide_select and not any(main.lock_location)
    main.location = level["solution"]["key-light"]["location"]
    bpy.context.view_layer.update()
    solved = command("read_scene", path)["snapshot"]
    return {"initial": initial, "solution": solved}


def carried_shadow(composition, shadow, level, output):
    bpy.ops.wm.open_mainfile(filepath=str(composition))
    setup = json.loads(bpy.context.scene["sketch_setup"])["objects"]
    bpy.ops.mesh.primitive_cube_add(location=setup[0]["location"])
    bpy.context.object.name = "学生的方体"
    bpy.context.object.dimensions = setup[0]["dimensions"]
    bpy.ops.mesh.primitive_uv_sphere_add(location=setup[1]["location"])
    bpy.context.object.name = "学生的球"
    bpy.context.object.dimensions = setup[1]["dimensions"]
    bpy.ops.mesh.primitive_cylinder_add(radius=0.03, depth=0.08, location=(0.33, 0.12, 0.04))
    bpy.context.object.name = "学生的第三件静物"
    checkpoint = output / "composition-check.blend"
    placed = command("read_scene", composition, checkpointPath=str(checkpoint))["snapshot"]
    assert checkpoint.is_file()

    exercise = output / "carried-shadow.blend"
    shutil.copyfile(shadow, exercise)
    bpy.ops.wm.open_mainfile(filepath=str(exercise))
    source = {"path": str(checkpoint), "sourceId": "qa-check", "objects": placed["added"]}
    initial = command("open_exercise", exercise, compositionSource=source)["snapshot"]
    subjects = {"subject-cube": "shape-cube", "subject-sphere": "shape-sphere"}
    for item in placed["added"]:
        obj = bpy.context.scene.objects[item["name"]]
        assert obj.hide_select and all(obj.lock_location)
        assert max(abs(a - b) for a, b in zip(obj.dimensions, item["dimensions"])) < 1e-5
        role = subjects.get(item["role"])
        if role:
            assert initial["objects"][role]["location"] == item["location"]
    assert initial["shadowOffset"] != [0, 0, 0]
    offset = initial["shadowOffset"]
    main = roles.find_role("key-light")
    main.location = [a + b for a, b in zip(level["solution"]["key-light"]["location"], offset)]
    bpy.context.view_layer.update()
    solved = command("read_scene", exercise)["snapshot"]
    bpy.ops.wm.save_mainfile()
    bpy.ops.wm.open_mainfile(filepath=str(exercise))
    reopened = command("open_exercise", exercise, compositionSource=source)["snapshot"]
    assert reopened["objects"] == solved["objects"]
    assert len([obj for obj in bpy.context.scene.objects if obj.name == "学生的第三件静物"]) == 1
    return {"initial": initial, "solution": solved}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--assets", type=Path, required=True)
    parser.add_argument("--levels", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    options = parser.parse_args(sys.argv[sys.argv.index("--") + 1:])
    studio = json.loads((options.levels / "studio-frame.levels.json").read_text(encoding="utf-8"))
    light = json.loads((options.levels / "light-unit.levels.json").read_text(encoding="utf-8"))
    walk = next(level for level in studio["levels"] if level["id"] == "studio-01-walk-around")
    shadow = next(level for level in light["levels"] if level["id"] == "light-01-shadow-tile")
    result = {
        walk["id"]: walk_around(options.assets.resolve() / "studio-room-walk-around.blend", walk),
        shadow["id"]: shadow_tile(options.assets.resolve() / "studio-room-shadow-tile.blend", shadow),
        "carried-shadow": carried_shadow(
            options.assets.resolve() / "studio-room-composition.blend",
            options.assets.resolve() / "studio-room-shadow-tile.blend",
            shadow, options.out.resolve().parent,
        ),
    }
    options.out.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
