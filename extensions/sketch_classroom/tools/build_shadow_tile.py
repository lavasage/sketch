"""Build and verify the classroom Shadow Tile exercise asset.

    blender -b <source.blend> --python-exit-code 1 --python build_shadow_tile.py -- <levels.json> <output.blend> [--render]

Ground mesh positions and dash spacing follow docs/design/levels/tools/render-levels.py.
"""

import argparse
import json
from pathlib import Path
import sys

import bpy


def marker_quads(item, scale=1.0):
    if item["kind"] == "rect":
        cx, cy = item["center"]
        width, height = item["size"]
        left, right = cx - width / 2, cx + width / 2
        bottom, top = cy - height / 2, cy + height / 2
        thickness = 0.035 * scale
        yield left, bottom, right, bottom + thickness
        yield left, top - thickness, right, top
        yield left, bottom + thickness, left + thickness, top - thickness
        yield right - thickness, bottom + thickness, right, top - thickness
        return

    if item["kind"] == "line" and item.get("style") == "dashed":
        start, y = item["from"]
        end, end_y = item["to"]
        if abs(y - end_y) < 1e-9:
            x, right = sorted((start, end))
            while x < right:
                yield x, y - 0.02 * scale, min(x + 0.132 * scale, right), y + 0.02 * scale
                x += 0.22 * scale
            return

    raise ValueError(f"Unsupported Level 1 ground marker: {item}")


def add_marker(collection, item, ground_z, scale=1.0):
    name = f'Level 1 · {item["label"]} ({item["id"]})'
    vertices, faces = [], []
    z = ground_z + 0.012 * scale
    for left, bottom, right, top in marker_quads(item, scale):
        first = len(vertices)
        vertices.extend([(left, bottom, z), (right, bottom, z), (right, top, z), (left, top, z)])
        faces.append(tuple(range(first, first + 4)))

    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(vertices, [], faces)
    mesh.update()
    marker = bpy.data.objects.new(name, mesh)
    collection.objects.link(marker)
    marker.hide_select = True
    marker.visible_shadow = False

    color = item["color"].lstrip("#")
    rgb = tuple(int(color[index : index + 2], 16) / 255 for index in (0, 2, 4))
    rgba = tuple(channel / 12.92 if channel <= 0.04045 else ((channel + 0.055) / 1.055) ** 2.4 for channel in rgb) + (1.0,)
    material = bpy.data.materials.new(name)
    material.diffuse_color = rgba
    material.use_nodes = True
    nodes = material.node_tree.nodes
    nodes.clear()
    output = nodes.new("ShaderNodeOutputMaterial")
    if item["kind"] == "rect":
        # The cube's real scene shadow must darken the red frame as well as the floor inside it.
        surface = nodes.new("ShaderNodeBsdfPrincipled")
        surface.inputs["Base Color"].default_value = rgba
        surface.inputs["Roughness"].default_value = 1.0
        surface.inputs["Specular IOR Level"].default_value = 0.0
    else:
        surface = nodes.new("ShaderNodeEmission")
        surface.inputs["Color"].default_value = rgba
        surface.inputs["Strength"].default_value = 1.4
    material.node_tree.links.new(surface.outputs[0], output.inputs["Surface"])
    marker.data.materials.append(material)
    return name, len(faces)


def roles(scene):
    return {obj["sketch_role"]: obj for obj in scene.objects if "sketch_role" in obj}


def setup_viewports(scene, key_light):
    for obj in bpy.context.selected_objects:
        obj.select_set(False)
    key_light.select_set(True)
    bpy.context.view_layer.objects.active = key_light
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type == "VIEW_3D":
                space = area.spaces.active
                space.camera = scene.camera
                space.region_3d.view_perspective = "CAMERA"
                space.shading.type = "MATERIAL"
                space.shading.use_scene_lights = True
                space.shading.use_scene_world = True
                space.shading.color_type = "MATERIAL"


def render_comparison(scene, key_light, level, output):
    scene.render.resolution_x = 960
    scene.render.resolution_y = 540
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.eevee.taa_render_samples = 8

    initial = key_light.location.copy()
    solution = level["solution"]["key-light"]["location"]
    for label, location in (("initial", initial), ("solution", solution)):
        key_light.location = location
        scene.render.filepath = str(output.with_name(f"{output.stem}-{label}.png"))
        bpy.ops.render.render(write_still=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("levels", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--render", action="store_true")
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1 :])
    source = Path(bpy.data.filepath).resolve()
    output = args.output.resolve()
    if source == output or output.suffix.lower() != ".blend":
        parser.error("Provide a separate .blend output; the source file is read-only for this workflow.")

    cfg = json.loads(args.levels.read_text(encoding="utf-8"))
    level = next(item for item in cfg["levels"] if item["id"] == "light-01-shadow-tile")
    scene = bpy.context.scene
    template_key = (cfg["template"]["templateId"], cfg["template"]["templateVersion"])
    source_key = (scene.get("sketch_template_id"), scene.get("sketch_template_version"))
    required_roles = {"key-light", "camera-main", "shape-cube", "shape-sphere"}
    assert source_key == template_key, f"Unexpected source template: {source_key}"
    assert set(roles(scene)) == required_roles, f"Unexpected source roles: {set(roles(scene))}"
    assert not level["scene"]["overrides"], "This proof expects the factory transforms"
    source_names = set(scene.objects.keys())

    collection_name = "Level 1 Ground Markers"
    collection = bpy.data.collections.new(collection_name)
    scene.collection.children.link(collection)
    markers = dict(add_marker(collection, item, cfg["template"]["groundPlaneZ"]) for item in level["scene"]["overlays"])
    setup_viewports(scene, roles(scene)["key-light"])

    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(output))
    bpy.ops.wm.open_mainfile(filepath=str(output), use_scripts=False)
    reopened = bpy.context.scene
    assert (reopened["sketch_template_id"], reopened["sketch_template_version"]) == template_key
    assert set(roles(reopened)) == required_roles
    assert source_names <= set(reopened.objects.keys())
    for name, face_count in markers.items():
        marker = reopened.objects[name]
        assert len(marker.data.polygons) == face_count and not marker.hide_viewport

    key_light = roles(reopened)["key-light"]
    assert not any(key_light.lock_location) and not key_light.hide_select
    initial = key_light.location.copy()
    key_light.location.x += 1
    bpy.context.view_layer.update()
    assert abs(key_light.matrix_world.translation.x - initial.x - 1) < 1e-5
    key_light.location = initial
    bpy.context.view_layer.update()
    print(f"VERIFIED {output}: template={template_key}, roles={sorted(required_roles)}, marker faces={markers}, key light moved in reopened scene", flush=True)

    if args.render:
        render_comparison(reopened, key_light, level, output)


if __name__ == "__main__":
    main()
