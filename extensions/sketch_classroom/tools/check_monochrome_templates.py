"""Run with Blender -b --factory-startup --python-exit-code 1 --python <this file>."""
from pathlib import Path
import sys

import bpy

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from sketch_classroom import _guard_after_load, classroom_view


def neutral(rgb, label):
    channels = rgb[:3]
    assert max(channels) - min(channels) < 0.0001, f"{label}: {channels}"


def check_file(path, classroom_template):
    bpy.ops.wm.open_mainfile(filepath=str(path), use_scripts=False)
    scene = bpy.context.scene
    if classroom_template:
        assert scene.get(classroom_view.DEFAULT_VIEW) == "RENDERED", path.name
        assert scene.render.engine == "BLENDER_EEVEE_NEXT", path.name
        views = [a.spaces.active.shading for screen in bpy.data.screens
                 for a in screen.areas if a.type == "VIEW_3D"]
        assert views and all(view.type == "RENDERED" and view.use_scene_lights_render
                             and view.use_scene_world_render for view in views), path.name
    materials = {slot.material for obj in scene.objects for slot in obj.material_slots if slot.material}
    for material in materials:
        # The lesson explicitly asks students to find the red target and yellow boundary.
        if path.stem.endswith("shadow-tile") and material.name.startswith("Level 1 · ") and material.name.endswith(("(target-tile)", "(limit-line)")):
            continue
        label = f"{path.name}/{material.name}"
        neutral(material.diffuse_color, label)
        if material.use_nodes:
            for node in material.node_tree.nodes:
                if node.type == "VALTORGB":
                    for stop in node.color_ramp.elements:
                        neutral(stop.color, label)
                for socket in node.inputs:
                    if socket.type == "RGBA" and socket.name in {"Base Color", "Color", "Emission Color"} and not socket.is_linked:
                        neutral(socket.default_value, f"{label}/{socket.name}")
    for obj in scene.objects:
        if obj.type == "LIGHT":
            neutral(obj.data.color, f"{path.name}/{obj.name}")
    if scene.world and scene.world.use_nodes:
        for node in scene.world.node_tree.nodes:
            if node.type == "BACKGROUND":
                neutral(node.inputs["Color"].default_value, path.name)
    print(f"PASS {path.name}: {len(materials)} object materials")


repo = Path(__file__).resolve().parents[3]
lessons = repo / "apps/web/public/blender-lessons"
bpy.app.handlers.load_post.append(_guard_after_load)
for folder in (lessons, repo / "extensions/sketch_classroom/still-life-assets"):
    files = sorted(folder.glob("*.blend"))
    assert files, f"No classroom models found in {folder}"
    for path in files:
        check_file(path, folder == lessons)
