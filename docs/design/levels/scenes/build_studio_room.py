"""生成画室底板、预置静物副本以及空台面的构图与明暗副本。"""

import argparse
import json
import math
import sys
from pathlib import Path

import bpy
from mathutils import Vector

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parents[3] / "extensions"))

from build_studio import PLASTER, gray
from build_studio import add_camera, add_light, link, mesh_box, mesh_cone, mesh_cylinder, principled, reset_scene, stamp, world_background
from creation_shelves import add_shelves
from sketch_classroom.creation import CAMERA_LOCATION as CREATION_CAMERA_LOCATION
from sketch_classroom.creation import CAMERA_TARGET as CREATION_CAMERA_TARGET
from sketch_classroom.creation import CAMERA_LENS as CREATION_CAMERA_LENS
from sketch_classroom.perspective_model import prepare_table
from sketch_classroom.student_objects import ROLE_ATTR, ROOM_OBJECTS_ATTR, SETUP_ATTR

TABLE_WIDTH = 1.65
TABLE_DEPTH = 1.18
TABLE_HEIGHT = 1.06
TABLE_INSET = 0.02
WORK_HEIGHT = 0.8
CAMERA_LOCATION = (0.0, -2.25, 0.525)
CAMERA_TARGET = (0.0, 0.0, 0.2125)
STUDIO_CAMERA_LOCATION = (2.05, -3.0, 1.35)
STUDIO_CAMERA_TARGET = (0.0, 0.0, -0.39)
SETUP = {
    "objects": [
        {"role": "subject-cube", "primitive": "cube", "location": [-0.1625, 0.0875, 0.2],
         "dimensions": [0.4, 0.4, 0.4], "rotationDeg": [0, 0, 0],
         "tolerance": {"location": 0.0125, "dimensions": 0.0125}},
        {"role": "subject-sphere", "primitive": "uv_sphere", "location": [0.25, -0.1375, 0.15],
         "dimensions": [0.3, 0.3, 0.3], "rotationDeg": [0, 0, 0],
         "tolerance": {"location": 0.0125, "dimensions": 0.0125}},
    ],
    "camera": {"lens": 35},
}

VARIANTS = {
    "studio-room.blend": ("studio", [], False, {}),
    "studio-room-walk-around.blend": ("studio", [], True, {}),
    "studio-room-composition-sample.blend": (
        "composition", [{"role": "camera-main", "rotate": True}], False, SETUP,
    ),
    "studio-room-light.blend": ("light", [{"role": "key-light", "translate": True}], False, {}),
    "studio-room-structure.blend": ("structure", [], False, {}),
    "studio-room-creation.blend": ("creation", [], False, {"objects": []}),
}


PERSPECTIVE_VARIANT = ("perspective", [], False, {"objects": []})


def box(scene, role, name, size, center, material):
    mesh = mesh_box(name, size)
    obj = link(scene, mesh, name, role, material)
    obj.location = center
    return obj


def eased_edges(obj, width):
    bevel = obj.modifiers.new("边缘高光", "BEVEL")
    bevel.width = width
    bevel.segments = 3
    bevel.harden_normals = True
    obj.modifiers.new("平面法线", "WEIGHTED_NORMAL")


def aim(location, target):
    return (Vector(target) - Vector(location)).to_track_quat("-Z", "Y")


def observation_seat(scene, right_wall):
    wood = principled("哑光炭灰画架", gray(0.062), 0.78)
    paper = principled("石膏白画纸", gray(0.83), 0.94)
    clip = principled("深灰金属画夹", gray(0.14), 0.31, metallic=0.72)

    # A wall and its mounted fittings are a single mesh: Outliner eye, H and
    # render visibility all operate on the exact same geometry, even offline.
    def attach(host, components):
        bpy.ops.object.select_all(action="DESELECT")
        host.select_set(True)
        for name, dims, center, material, rotation in components:
            piece = box(scene, "fitting", name, dims, center, material)
            eased_edges(piece, 0.001 if material == paper else 0.003)
            bpy.context.view_layer.objects.active = piece
            for modifier in list(piece.modifiers):
                bpy.ops.object.modifier_apply(modifier=modifier.name)
            piece.rotation_euler = rotation
            piece.select_set(True)
        bpy.context.view_layer.objects.active = host
        bpy.ops.object.join()

    flat = (0, 0, 0)
    attach(right_wall, [
        ("墙挂木画板", (0.045, 0.78, 1.02), (3.125, 0.08, 0.64), wood, flat),
        ("墙挂纸", (0.008, 0.64, 0.86), (3.098, 0.08, 0.64), paper, flat),
        ("画夹", (0.032, 0.12, 0.05), (3.083, 0.08, 1.07), clip, flat),
        ("托条", (0.095, 0.84, 0.035), (3.10, 0.08, 0.113), wood, flat),
    ])
    # Everything stays behind/below the observation platform and off its Z=0 surface.
    stand = box(scene, "studio-easel", "画架", (0.70, 0.04, 0.88), (-1.43, 1.62, 0.37), wood)
    attach(stand, [
        ("纸", (0.59, 0.008, 0.75), (-1.43, 1.594, 0.37), paper, flat),
        ("托条", (0.78, 0.095, 0.035), (-1.43, 1.59, -0.08), wood, flat),
        ("画夹", (0.09, 0.025, 0.045), (-1.43, 1.58, 0.75), clip, flat),
        ("左支脚", (0.055, 0.055, 1.86), (-1.69, 1.65, -0.13), wood, (0, 0.10, 0)),
        ("右支脚", (0.055, 0.055, 1.86), (-1.17, 1.65, -0.13), wood, (0, -0.10, 0)),
        ("后支脚", (0.055, 0.055, 1.84), (-1.43, 1.89, -0.16), wood, (0.28, 0, 0)),
    ])


def display_stand(scene):
    # A narrow rim frames the display without raising the student's working surface.
    rim = principled("中灰陈列台边饰", gray(0.32), 0.61)
    paper = principled("浅灰展品衬纸", gray(0.59), 0.93)
    for side, y in (("front", -0.26), ("back", 0.32)):
        edge = box(scene, "display-" + side, "陈列台横沿", (0.88, 0.014, 0.007), (0, y, 0.0035), rim)
        eased_edges(edge, 0.0013)
    for side, x in (("left", -0.433), ("right", 0.433)):
        edge = box(scene, "display-" + side, "陈列台侧沿", (0.014, 0.566, 0.007), (x, 0.03, 0.0035), rim)
        eased_edges(edge, 0.0013)
    # A folded sheet catches the key light gradually along the rear crease.
    profile = [(-0.253, 0.00035), (0.23, 0.001), (0.265, 0.002), (0.285, 0.009), (0.30, 0.024),
               (0.306, 0.045), (0.32, 0.36)]
    vertices = [(x, y, z) for y, z in profile for x in (-0.424, 0.424)]
    faces = [(i, i + 1, i + 3, i + 2) for i in range(0, len(vertices) - 2, 2)]
    mesh = bpy.data.meshes.new("对折衬纸")
    mesh.from_pydata(vertices, [], faces)
    mesh.update()
    link(scene, mesh, "陈列台后衬纸", "display-paper", paper, smooth=True)


def cloth_mesh():
    """一整张衬布覆盖台面，翻过桌沿后自然垂落，近角布脚更长。"""
    half_x = TABLE_WIDTH / 2
    half_y = TABLE_DEPTH / 2
    corners = [(-half_x, -half_y), (half_x, -half_y), (half_x, half_y), (-half_x, half_y)]
    edge_drop = [0.63, 0.83, 0.65, 0.69]
    corner_drop = [0.98, 1.08, 0.86, 0.92]
    edge_samples = 72
    ring_size = 4 * edge_samples
    rings = 44
    rim = []
    for edge, start in enumerate(corners):
        end = corners[(edge + 1) % 4]
        for index in range(edge_samples):
            t = index / edge_samples
            x = start[0] + t * (end[0] - start[0])
            y = start[1] + t * (end[1] - start[1])
            normal = Vector((
                math.copysign(max(0.0, (abs(x) - half_x + 0.11) / 0.11), x),
                math.copysign(max(0.0, (abs(y) - half_y + 0.11) / 0.11), y),
            )).normalized()
            drop = edge_drop[edge]
            near_start = max(0.0, 1 - t / 0.23) ** 1.35
            near_end = max(0.0, 1 - (1 - t) / 0.23) ** 1.35
            drop += (corner_drop[edge] - drop) * near_start
            drop += (corner_drop[(edge + 1) % 4] - drop) * near_end
            phase = 2 * math.pi * (edge + t) / 4
            rim.append((x, y, normal, drop, phase, max(near_start, near_end)))
    vertices = []
    for row in range(rings + 1):
        s = row / rings
        for x, y, normal, drop, phase, corner in rim:
            # 主褶由不等距的布量形成。细褶斜向穿过主褶，布脚轻微卷起。
            bend = 3.2 * s * math.sin(3 * phase + 0.4)
            pleat = math.sin(22 * phase + 1.35 * math.sin(5 * phase) + bend)
            fine = math.sin(49 * phase + 13 * s + 1.4 * math.sin(17 * phase - 8 * s))
            width = 0.54 + 0.46 * math.sin(4 * phase - 0.9) ** 2
            fall = 0.010 + 0.033 * (1 - math.exp(-20 * s)) + (0.024 + 0.065 * corner) * s
            offset = fall + width * s ** 0.76 * (0.028 * pleat + 0.008 * fine)
            wrinkle = 0.004 * (1 - math.exp(-18 * s)) * math.sin(82 * phase + 31 * s)
            hem = s ** 2 * (0.018 * math.sin(13 * phase + 0.6) + 0.007 * fine)
            z = max(-TABLE_HEIGHT + 0.008, -drop * s + hem + wrinkle)
            vertices.append((x + normal.x * offset, y + normal.y * offset, z))
    # 台面不要用一整张 288 边的大面。中心点连到布边，每张都贴在 z=0 上。
    center = len(vertices)
    vertices.append((0.0, 0.0, 0.0))
    faces = [(center, index, (index + 1) % ring_size) for index in range(ring_size)]
    for row in range(rings):
        for i in range(ring_size):
            a = row * ring_size + i
            b = row * ring_size + (i + 1) % ring_size
            faces.append((b, a, a + ring_size, b + ring_size))
    mesh = bpy.data.meshes.new("整张垂褶衬布")
    mesh.from_pydata(vertices, [], faces)
    mesh.update()
    import bmesh
    grid = bmesh.new()
    grid.from_mesh(mesh)
    bmesh.ops.recalc_face_normals(grid, faces=grid.faces)
    for face in grid.faces:
        if len(face.verts) == 3 and face.normal.z < 0:
            face.normal_flip()
    grid.to_mesh(mesh)
    grid.free()
    mesh.update()
    return mesh


def build(out, unit, operable, preplaced, setup, camera_pose=None):
    scene = reset_scene()
    scene.name = "Sketch · 画室"
    scene.render.resolution_x = 1200
    scene.render.resolution_y = 900
    scene.tool_settings.use_snap = False
    scene.unit_settings.system = "METRIC"
    background = world_background(scene.world)
    background.inputs[0].default_value = (0.76, 0.76, 0.76, 1.0)
    background.inputs[1].default_value = 0.12

    wall = principled("浅灰墙面", gray(0.45), 0.9)
    floor = principled("灰色地面", gray(0.29), 0.85)

    wood = principled("中灰台座", gray(0.22), 0.79)
    fabric = principled("深灰衬布", gray(0.26), 0.92)
    nodes = fabric.node_tree.nodes
    surface = next(node for node in nodes if node.type == "BSDF_PRINCIPLED")
    surface.inputs["Sheen Weight"].default_value = 0.12
    texture = nodes.new("ShaderNodeTexNoise")
    texture.inputs["Scale"].default_value = 150
    bump = nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.23
    bump.inputs["Distance"].default_value = 0.0016
    fabric.node_tree.links.new(texture.outputs["Fac"], bump.inputs["Height"])
    fabric.node_tree.links.new(bump.outputs["Normal"], surface.inputs["Normal"])
    box(scene, "ground", "地面", (8, 8, 0.2), (0, -0.8, -TABLE_HEIGHT - 0.1), floor)
    box(scene, "backdrop", "后墙", (8, 0.20, 4.2), (0, 2.6, 1.05), wall)
    box(scene, "wall-left", "左墙", (0.20, 8, 4.2), (-3.25, -0.95, 1.05), wall)
    right_wall = box(scene, "wall-right", "右墙", (0.20, 8, 4.2), (3.25, -0.95, 1.05), wall)
    box(scene, "support", "静物台", (TABLE_WIDTH, TABLE_DEPTH, 0.065), (0, 0, -0.035), wood)
    pedestal_height = TABLE_HEIGHT - 0.07
    box(scene, "table-base", "静物台木底座", (TABLE_WIDTH - 0.14, TABLE_DEPTH - 0.13, pedestal_height),
        (0, 0, -TABLE_HEIGHT + pedestal_height / 2), wood)
    cloth = link(scene, cloth_mesh(), "垂褶衬布", "drape", fabric, smooth=True)
    for polygon in cloth.data.polygons:
        if len(polygon.vertices) == 3 and abs(cloth.data.vertices[polygon.vertices[0]].co.z) < 1e-6:
            polygon.use_smooth = False
    thickness = cloth.modifiers.new("布边厚度", "SOLIDIFY")
    thickness.thickness = 0.0015
    # 厚度只往台面下长，方体底面落在 z=0 时不会吃进布里。
    thickness.offset = -1

    for role, name, position, energy, size, color in [
        ("key-light", "主光", (-1.85, -2.0, 1.60), 265, 0.58, (1.0, 1.0, 1.0)),
        ("fill-light", "辅光", (1.75, -0.7, 1.48), 24, 1.6, (1.0, 1.0, 1.0)),
    ]:
        light = add_light(scene, role, name, {
            "location": position, "quaternion": aim(position, (0, 0, 0.18)),
            "energy": energy, "size": size,
        })
        light.data.color = color
        if unit == "perspective":
            # Soft tabletop shadows keep the dark windows distinct from the cast shadow.
            light.data.size = 1.25 if role == "key-light" else size
            light.data.energy = 90 if role == "fill-light" else energy
    default_pose = (
        (STUDIO_CAMERA_LOCATION, STUDIO_CAMERA_TARGET, 41)
        if unit == "studio" else (CAMERA_LOCATION, CAMERA_TARGET, 35)
    )
    if unit == "creation":
        default_pose = (CREATION_CAMERA_LOCATION, CREATION_CAMERA_TARGET, CREATION_CAMERA_LENS)
        scene.eevee.use_raytracing = True
        scene.eevee.use_fast_gi = False
        scene.view_settings.exposure = -.7
        scene.view_settings.look = "AgX - Medium High Contrast"
    location, target, lens = default_pose
    if camera_pose is None:
        camera = add_camera(scene, "camera-main", "主相机", {"lens": lens, "sensor": 36},
                            location=location, target=target)
    else:
        location = camera_pose["location"]
        target = (-0.035, 0, 0.11)
        camera = add_camera(
            scene, "camera-main", "主相机", {"lens": camera_pose["lens"], "sensor": 36},
            location=location, quaternion=camera_pose["rotation"],
        )
        scene["sketch_composition_camera"] = camera_pose

    if unit == "composition" and camera_pose is not None:
        display_stand(scene)

    if preplaced:
        observation_seat(scene, right_wall)
        plaster = principled("石膏", PLASTER, 0.68)
        box(scene, "shape-cube", "立方体", (0.40, 0.40, 0.40), (-0.22, 0.13, 0.20), plaster)
        bpy.ops.mesh.primitive_uv_sphere_add(radius=0.16, location=(0.20, -0.13, 0.16))
        sphere = bpy.context.object
        sphere.name = "球体"
        sphere[ROLE_ATTR] = "shape-sphere"
        sphere.data.materials.append(plaster)
        for face in sphere.data.polygons:
            face.use_smooth = True
        cylinder = link(scene, mesh_cylinder("圆柱", 0.115, 0.29),
                        "圆柱", "shape-cylinder", plaster, smooth=True)
        cylinder.location = (0.52, 0.19, 0.145)
        cone = link(scene, mesh_cone("圆锥", 0.13, 0.31),
                    "圆锥", "shape-cone", plaster, smooth=True)
        cone.location = (-0.55, 0.16, 0.155)

    stamp(scene, "light")
    scene["sketch_unit"] = unit
    half_width = TABLE_WIDTH / 2 - TABLE_INSET
    half_depth = TABLE_DEPTH / 2 - TABLE_INSET
    scene["sketch_work_volume"] = json.dumps({
        # 与衬布台面和作业世界原点一致。边界舍入误差由 work_volume.fits 容忍。
        "min": [round(-half_width, 6), round(-half_depth, 6), 0.0],
        "max": [round(half_width, 6), round(half_depth, 6), WORK_HEIGHT],
        "showBounds": unit not in ("perspective", "creation"),
    })
    if unit in ("composition", "structure", "material", "space"):
        scene.cursor.location.z = WORK_HEIGHT / 2
    if unit in ("structure", "material", "space"):
        scene["sketch_asset_library"] = True
    scene["sketch_guard"] = json.dumps({"unit": unit, "operable": operable})
    scene[SETUP_ATTR] = json.dumps(setup)
    scene[ROOM_OBJECTS_ATTR] = {obj[ROLE_ATTR]: obj for obj in scene.objects}
    operations = {item["role"]: item for item in operable}
    for obj in scene.objects:
        flags = operations.get(obj[ROLE_ATTR], {})
        obj.lock_location = (not flags.get("translate"),) * 3
        obj.lock_rotation = (not flags.get("rotate"),) * 3
        obj.lock_scale = (True,) * 3
        obj.hide_select = not flags
        obj.select_set(False)
    bpy.context.view_layer.objects.active = None
    if unit == "creation":
        add_shelves(scene)

    for screen in bpy.data.screens:
        for area in screen.areas:
            for editor in area.spaces:
                if editor.type == "FILE_BROWSER" and editor.params is not None:
                    # RNA copies up to the first NUL. Scrub the old bytes of the fixed buffer too.
                    editor.params.directory = b"/" * 1023
                    editor.params.directory = b"//"
            if area.type != "VIEW_3D":
                continue
            space = area.spaces.active
            space.shading.color_type = "MATERIAL"
            space.shading.show_cavity = True
            space.shading.cavity_type = "BOTH"
            space.overlay.show_extras = bool(operable)
            space.overlay.show_floor = False
            if unit == "perspective":
                space.overlay.show_cursor = False
            space.overlay.show_axis_x = False
            space.overlay.show_axis_y = False
            space.region_3d.view_location = target
            space.region_3d.view_rotation = camera.rotation_euler.to_quaternion()
            space.region_3d.view_distance = (Vector(location) - Vector(target)).length
            space.region_3d.view_perspective = "PERSP"
            if unit == "creation":
                overview = (.35, -4.42, 1.12)
                focus = (0, .57, .42)
                space.lens = 36
                space.overlay.show_cursor = False
                space.region_3d.view_location = focus
                space.region_3d.view_rotation = aim(overview, focus)
                space.region_3d.view_distance = (Vector(overview) - Vector(focus)).length
    if unit == "perspective":
        prepare_table(scene)
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(out), compress=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out-dir", type=Path, required=True)
    parser.add_argument("--composition-levels", type=Path)
    only = parser.add_mutually_exclusive_group()
    only.add_argument("--perspective-only", action="store_true")
    only.add_argument("--creation-only", action="store_true")
    options = parser.parse_args(sys.argv[sys.argv.index("--") + 1:])
    options.out_dir.mkdir(parents=True, exist_ok=True)
    if options.creation_only:
        name = "studio-room-creation.blend"
        build(options.out_dir.resolve() / name, *VARIANTS[name])
    else:
        build(options.out_dir.resolve() / "studio-room-perspective.blend", *PERSPECTIVE_VARIANT)
    if not options.perspective_only and not options.creation_only:
        for name, variant in VARIANTS.items():
            build(options.out_dir.resolve() / name, *variant)
    if options.composition_levels and not options.perspective_only and not options.creation_only:
        doc = json.loads(options.composition_levels.read_text(encoding="utf-8"))
        level = next(level for level in doc["levels"] if level["id"] == "composition-00-place")
        frame_path = options.composition_levels.with_name("studio-frame.levels.json")
        frame = json.loads(frame_path.read_text(encoding="utf-8"))
        shots = {item["id"]: item.get("start") for item in frame["levels"]}
        size = shots["composition-01-how-big"]
        position = shots["composition-02-where"]
        build(
            options.out_dir.resolve() / "studio-room-composition.blend",
            "composition", [{"role": "camera-main"}], False, level["setup"],
            camera_pose={
                "location": size["camera-main"]["location"],
                "rotation": size["camera-main"]["rotationQuaternion"],
                "lens": size["cameras"]["camera-main"]["lens"],
                "positionRotation": position["camera-main"]["rotationQuaternion"],
                "positionLens": position["cameras"]["camera-main"]["lens"],
            },
        )
