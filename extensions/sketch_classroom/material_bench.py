"""Prepare the monochrome material studies on a flat, uncluttered tabletop."""

import bpy
from mathutils import Vector

from . import still_life
from .student_objects import (
    ROLE_ATTR, ROOM_OBJECTS_ATTR, _glass_subject, _make_principled_material,
    _place_on_table, _spawn_subject, _uv_sphere_mesh, object_world_bounds,
)

GLASS = "material-04-glass"
ASSIGN = "material-05-assign"


def _jar(scene, lesson):
    jar = next((obj for obj in scene.objects if obj.get(ROLE_ATTR) == "jar"), None)
    if jar is not None:
        return jar
    jar = still_life.load_object("asset-pottery-jar", scene.collection)
    jar.name = "陶罐"
    jar[ROLE_ATTR] = "jar"
    factor = 0.20 / jar.dimensions.z
    jar.scale = [scale * factor for scale in jar.scale]
    _place_on_table(scene, jar, (-0.20 if lesson in (ASSIGN, GLASS) else 0, 0.03, 0))
    value = 0.43 if lesson in (GLASS, ASSIGN) else 0.76
    roughness = 0.15 if lesson == "material-02-roughness" else 0.35
    jar.data.materials.clear()
    jar.data.materials.append(_make_principled_material(
        "陶罐练习材质", base_color=(value, value, value, 1), roughness=roughness))
    for face in jar.data.polygons:
        face.material_index = 0
    return jar


def _aim(obj, point):
    obj.rotation_mode = "XYZ"
    obj.rotation_euler = (point - obj.location).to_track_quat("-Z", "Y").to_euler()


PAPER_ROLE = "material-display-paper"


def display_paper_mesh(half_width, profile):
    mesh = bpy.data.meshes.new("弯折衬纸")
    vertices = [(x, y, z) for y, z in profile for x in (-half_width, half_width)]
    faces = [(i, i + 1, i + 3, i + 2) for i in range(0, len(vertices) - 2, 2)]
    mesh.from_pydata(vertices, [], faces)
    mesh.update()
    for face in mesh.polygons:
        face.use_smooth = True
    return mesh


# Unit 02's matte sweep. Unit 06 keeps the working area level at the subjects' feet.
DISPLAY_PROFILE = ((-.253, .00035), (.23, .001), (.265, .002), (.285, .009),
                   (.30, .024), (.306, .045), (.32, .36))


def _prepare_backdrop(scene, members):
    if members.get(PAPER_ROLE):
        return
    # Older saved studies replaced the rear wall material with painted stripes.
    wall = members["backdrop"]
    wall.data.materials.clear()
    wall.data.materials.append(members["wall-left"].active_material)
    # The wider three-object camera also sees farther down the table.
    profile = [(-.52, 0), (.23, 0), *DISPLAY_PROFILE[2:]]
    mesh = display_paper_mesh(.56, profile)
    sheet = bpy.data.objects.new("静物台 · 弯折衬纸", mesh)
    scene.collection.objects.link(sheet)
    sheet[ROLE_ATTR] = PAPER_ROLE
    sheet.hide_select = True
    members[PAPER_ROLE] = sheet
    mesh.materials.append(_make_principled_material(
        "浅灰展品衬纸", base_color=(.59, .59, .59, 1), roughness=.93))


def _frame(scene, subjects):
    members = scene[ROOM_OBJECTS_ATTR]
    members["drape"].hide_set(True)
    members["drape"].hide_render = True
    surface = members["support"]
    surface.data.materials.clear()
    surface.data.materials.append(_make_principled_material(
        "素灰哑光台面", base_color=(.34, .34, .34, 1), roughness=.90))
    bpy.context.view_layer.update()
    bounds = [object_world_bounds(obj) for obj in subjects]
    left, right = min(b["min"][0] for b in bounds), max(b["max"][0] for b in bounds)
    target = Vector(((left + right) / 2, 0, .095))
    camera = scene.camera
    camera.location = target + Vector((0, -1.1, .19))
    _aim(camera, target)
    width = max(.43, (right - left) * 1.22)
    camera.data.lens = camera.data.sensor_width * (camera.location - target).length / width
    # Broad vertical reflections describe the curvature of the jar, metal and glass.
    for role, location, energy, size in (
        ("key-light", (-.52, -.36, .65), 24, (.26, .52)),
        ("fill-light", (.53, .24, .41), 10, (.17, .50)),
    ):
        light = members[role]
        light.location = location
        _aim(light, target)
        light.data.type = "AREA"
        light.data.shape = "RECTANGLE"
        light.data.size, light.data.size_y = size
        light.data.energy = energy
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type == "VIEW_3D":
                area.spaces.active.region_3d.view_perspective = "CAMERA"
                area.spaces.active.region_3d.view_camera_zoom = 10


def prepare(scene, lesson):
    # Remove the discontinued card when reopening a saved classroom exercise.
    members = scene[ROOM_OBJECTS_ATTR]
    old_card = members.get("material-reference-card")
    if old_card:
        del members["material-reference-card"]
        bpy.data.objects.remove(old_card, do_unlink=True)
    _prepare_backdrop(scene, members)
    subjects = [_jar(scene, lesson)]
    if lesson == ASSIGN:
        ball = _spawn_subject(scene, "金属球", "middle", lambda: _uv_sphere_mesh("金属球网格", .068),
                              (0, -.045, .068), {"roughness": .38})
        for face in ball.data.polygons:
            face.use_smooth = True
        subjects.append(ball)
    if lesson in (GLASS, ASSIGN):
        subjects.append(_glass_subject(scene, (.185 if lesson == ASSIGN else .065, .005, .06), {
            "base_color": (.95, .95, .95, 1), "roughness": .50 if lesson == ASSIGN else .025,
        }))
    if scene.get("sketch_material_stage") != lesson:
        _frame(scene, subjects)
        scene["sketch_material_stage"] = lesson
