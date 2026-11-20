"""从空台面画室生成「影子进格」正式副本。标定来自关卡文件。"""

import argparse
import json
import sys
from pathlib import Path

import bpy
from mathutils import Quaternion, Vector

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parents[3] / "extensions" / "sketch_classroom" / "tools"))
from build_shadow_tile import add_marker, roles, setup_viewports
from build_studio import PLASTER, link, mesh_box, mesh_uv_sphere, principled
from build_studio_room import ROOM_OBJECTS_ATTR, neutral


def build(doc, out):
    level = next(item for item in doc["levels"] if item["id"] == "light-01-shadow-tile")
    scene = bpy.context.scene
    material = principled("石膏", neutral(PLASTER), 0.68)
    material.diffuse_color = neutral(PLASTER)
    link(scene, mesh_box("立方体", (2, 2, 2)), "立方体", "shape-cube", material)
    link(scene, mesh_uv_sphere("球体"), "球体", "shape-sphere", material, smooth=True)
    objects = roles(scene)
    for role, state in level["scene"]["overrides"].items():
        obj = objects[role]
        if "location" in state:
            obj.location = state["location"]
        if "rotationQuaternion" in state:
            obj.rotation_mode = "QUATERNION"
            obj.rotation_quaternion = Quaternion(state["rotationQuaternion"])
        if "scale" in state:
            obj.scale = state["scale"]
        if "light" in state:
            obj.data.energy = state["light"]["energy"]
            obj.data.size = state["light"]["size"]

    fill = objects["fill-light"]
    fill.rotation_mode = "QUATERNION"
    fill.rotation_quaternion = (Vector((0, 0, 0.08)) - fill.location).to_track_quat("-Z", "Y")
    scene.camera.data.lens = 35
    markers = bpy.data.collections.new("台面判分标记")
    scene.collection.children.link(markers)
    for overlay in level["scene"]["overlays"]:
        name, _ = add_marker(markers, overlay, doc["template"]["groundPlaneZ"], scale=0.15)
        markers.objects[name]["sketch_role"] = overlay["id"]

    guard = level["interaction"]["translate"]["key-light"]
    limits = {axis: [lo, hi] for axis, lo, hi in zip("xyz", guard["min"], guard["max"])}
    scene["sketch_guard"] = json.dumps({
        "unit": "light",
        "operable": [{"role": "key-light", "translate": True, "bounds": limits}],
    })
    objects = roles(scene)
    scene[ROOM_OBJECTS_ATTR] = objects
    key_light = objects["key-light"]
    for obj in scene.objects:
        movable = obj == key_light
        obj.hide_select = not movable
        obj.lock_location = (not movable,) * 3
        obj.lock_rotation = (True,) * 3
        obj.lock_scale = (True,) * 3
    setup_viewports(scene, key_light)

    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(out), compress=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("levels", type=Path)
    parser.add_argument("output", type=Path)
    options = parser.parse_args(sys.argv[sys.argv.index("--") + 1:])
    output = options.output.resolve()
    if output == Path(bpy.data.filepath).resolve():
        parser.error("输出必须与原始空台面副本分开。")
    build(json.loads(options.levels.read_text(encoding="utf-8")), output)
