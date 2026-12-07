"""QA：用真实 Blender 后台回读两关的起点和参考解。"""

import argparse
import json
import sys
from pathlib import Path

import bpy

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from sketch_classroom import runner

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
    }
    options.out.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
