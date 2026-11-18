"""Export alternative formats and import all fixtures into a fresh Blender scene."""
import json
from pathlib import Path

import bpy
from mathutils import Vector

ROOT = Path(__file__).resolve().parent
OUT = ROOT / "samples"
CASE = json.loads((ROOT / "case.json").read_text(encoding="utf8"))


def to_blender_xyz(position):
    x, y, z = position
    return (x, -z, y)


def linear_rgb(color):
    channels = [int(color[index:index+2], 16) / 255 for index in (1, 3, 5)]
    return [v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in channels]


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.unit_settings.system = "METRIC"
    bpy.context.scene.unit_settings.scale_length = 1


def build_fixture():
    reset()
    for form in CASE["forms"]:
        width, height, _depth = form["dimensions"]
        location = to_blender_xyz(form["position"])
        if form["type"] == "box":
            bpy.ops.mesh.primitive_cube_add(size=width, location=location)
        elif form["type"] == "sphere":
            bpy.ops.mesh.primitive_uv_sphere_add(segments=32, ring_count=16, radius=width / 2, location=location)
        else:
            bpy.ops.mesh.primitive_cylinder_add(vertices=32, radius=width / 2, depth=height, location=location)
        obj = bpy.context.object
        obj.name = form["name"]
        material = bpy.data.materials.new(form["name"] + "_mat")
        material.use_nodes = True
        principled = material.node_tree.nodes.get("Principled BSDF")
        color = (*linear_rgb(form["color"]), 1)
        material.diffuse_color = color
        principled.inputs["Base Color"].default_value = color
        principled.inputs["Roughness"].default_value = form["roughness"]
        principled.inputs["Metallic"].default_value = form["metalness"]
        obj.data.materials.append(material)
    light_data = bpy.data.lights.new(CASE["light"]["name"], "POINT")
    light_data.energy = CASE["light"]["intensity"]
    light = bpy.data.objects.new(light_data.name, light_data)
    bpy.context.scene.collection.objects.link(light)
    light.location = to_blender_xyz(CASE["light"]["position"])
    camera_data = bpy.data.cameras.new(CASE["camera"]["name"])
    camera_data.lens_unit = "FOV"
    camera_data.angle_y = CASE["camera"]["fov"] * 3.141592653589793 / 180
    camera = bpy.data.objects.new(camera_data.name, camera_data)
    bpy.context.scene.collection.objects.link(camera)
    camera.location = to_blender_xyz(CASE["camera"]["position"])
    target = Vector(to_blender_xyz(CASE["camera"]["target"]))
    camera.rotation_euler = (target - camera.location).to_track_quat("-Z", "Y").to_euler()
    bpy.context.scene.camera = camera


def rounded(values):
    return [round(value, 5) for value in values]


def material_data(material):
    node = next((node for node in material.node_tree.nodes if node.type == "BSDF_PRINCIPLED"), None) if material.use_nodes else None
    return {
        "name": material.name,
        "baseColorLinear": rounded(node.inputs["Base Color"].default_value) if node else None,
        "metalness": round(node.inputs["Metallic"].default_value, 5) if node else None,
        "roughness": round(node.inputs["Roughness"].default_value, 5) if node else None,
    }


def inspect():
    result = {"meshes": {}, "lights": {}, "cameras": {}}
    for obj in bpy.context.scene.objects:
        if obj.type == "MESH":
            corners = [obj.matrix_world @ Vector(corner) for corner in obj.bound_box]
            extent = [(min(v[i] for v in corners), max(v[i] for v in corners)) for i in range(3)]
            result["meshes"][obj.name] = {
                "centerZUp": rounded((lo + hi) / 2 for lo, hi in extent),
                "extentZUp": rounded(hi - lo for lo, hi in extent),
                "materials": [material_data(slot.material) for slot in obj.material_slots if slot.material],
            }
        elif obj.type == "LIGHT":
            result["lights"][obj.name] = {
                "positionZUp": rounded(obj.matrix_world.translation),
                "type": obj.data.type,
                "energy": round(obj.data.energy, 5),
            }
        elif obj.type == "CAMERA":
            result["cameras"][obj.name] = {
                "positionZUp": rounded(obj.matrix_world.translation),
                "focalLengthMm": round(obj.data.lens, 5),
            }
    return result


def main():
    OUT.mkdir(exist_ok=True)
    build_fixture()
    bpy.ops.wm.obj_export(
        filepath=str(OUT / "sketch-s1.obj"), forward_axis="NEGATIVE_Z", up_axis="Y",
        export_materials=True, export_pbr_extensions=True,
    )
    bpy.ops.export_scene.fbx(
        filepath=str(OUT / "sketch-s1.fbx"), axis_forward="-Z", axis_up="Y",
        object_types={"MESH", "LIGHT", "CAMERA"}, bake_anim=False,
        apply_unit_scale=True, apply_scale_options="FBX_SCALE_UNITS",
    )
    results = {}
    for extension in ("glb", "obj", "fbx"):
        reset()
        filepath = str(OUT / f"sketch-s1.{extension}")
        if extension == "glb":
            bpy.ops.import_scene.gltf(filepath=filepath)
        elif extension == "obj":
            bpy.ops.wm.obj_import(filepath=filepath, forward_axis="NEGATIVE_Z", up_axis="Y")
        else:
            bpy.ops.import_scene.fbx(filepath=filepath)
        bpy.context.view_layer.update()
        results[extension] = inspect()
    (OUT / "blender-results.json").write_text(
        json.dumps({"blenderVersion": bpy.app.version_string, "formats": results}, indent=2) + "\n",
        encoding="utf8",
    )


if __name__ == "__main__":
    main()
