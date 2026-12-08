"""Prepare a single receiving subject in each lighting study copy."""

import bpy
from mathutils import Vector

from .student_objects import ROLE_ATTR, ROOM_OBJECTS_ATTR, _find_student_primitive


def _window_outline(scene):
    # A flat decal on the rear wall, with no members between the light and the subject.
    members = scene[ROOM_OBJECTS_ATTR]
    if members.get("window-outline"):
        return
    vertices, faces = [], []
    for left, bottom, right, top in (
        (-2.68, 0.18, -2.64, 0.75), (-1.78, 0.18, -1.74, 0.75),
        (-2.64, 0.18, -1.78, 0.22), (-2.64, 0.71, -1.78, 0.75),
        (-2.23, 0.22, -2.20, 0.71),
    ):
        start = len(vertices)
        vertices.extend((x, 2.498, z) for x, z in
                        ((left, bottom), (right, bottom), (right, top), (left, top)))
        faces.append(tuple(range(start, start + 4)))
    mesh = bpy.data.meshes.new("窗洞平面线")
    mesh.from_pydata(vertices, [], faces)
    mesh.update()
    outline = bpy.data.objects.new("侧窗轮廓", mesh)
    scene.collection.objects.link(outline)
    material = bpy.data.materials.new("浅灰窗沿")
    material.diffuse_color = (0.70, 0.70, 0.70, 1)
    mesh.materials.append(material)
    outline.visible_shadow = False
    outline.hide_select = True
    outline[ROLE_ATTR] = "window-outline"
    members["window-outline"] = outline


def prepare(scene, lesson_id):
    """The tile lesson keeps its own calibrated actors, markers and lighting."""
    members = scene.get(ROOM_OBJECTS_ATTR)
    if members is None:
        return
    cube = next((obj for obj in scene.objects if obj.get(ROLE_ATTR) == "subject-cube"), None)
    if cube is None:
        cube = _find_student_primitive(scene, "cube")
    template_cube = members.get("shape-cube")
    if template_cube is not None:
        del members["shape-cube"]
        if cube is None or cube == template_cube:
            cube = template_cube
        else:
            bpy.data.objects.remove(template_cube, do_unlink=True)
    if cube is None:
        return
    cube[ROLE_ATTR] = "subject-cube"
    fixtures = set(members.values())
    for obj in scene.objects:
        role = str(obj.get(ROLE_ATTR, ""))
        if obj == cube:
            obj.hide_set(False)
            obj.hide_render = False
        elif obj.type == "MESH" and (
            obj not in fixtures or role.startswith("display-") or role in {"shape-sphere", "limit-line", "target-tile"}
        ):
            obj.hide_viewport = True
            obj.hide_render = True
    if scene.get("sketch_light_study") == lesson_id:
        return
    bpy.context.view_layer.update()
    center = cube.matrix_world.translation.copy()
    key = members["key-light"]
    from .guides_overlay import LESSON_ATTR
    if scene.get(LESSON_ATTR) != lesson_id:
        key.location = (-0.45, -0.48, 0.735)
        key.rotation_mode = "QUATERNION"
        key.rotation_quaternion = ((1, 0, 0, 0) if lesson_id == "light-04-three-planes"
                                   else (center - key.location).to_track_quat("-Z", "Y"))
        key.data.type = "AREA"
        key.data.size = 0.075
        key.data.energy = 40
        fill = members.get("fill-light")
        if fill:
            fill.data.energy = 12 if lesson_id == "light-07-contrast" else 5
        if lesson_id == "light-04-kinds":
            key.data.type = "POINT"
            key.data.shadow_soft_size = 0.005
    window = lesson_id == "light-06-real-source"
    if window:
        _window_outline(scene)
    camera = scene.camera
    camera.location = center + (Vector((0.65, -1.05, 0.28)) if window else Vector((-0.63, -0.94, 0.62)))
    target = center + (Vector((0, 0, 0.04)) if window else Vector((-0.055, 0.035, -0.035)))
    camera.rotation_mode = "QUATERNION"
    camera.rotation_quaternion = (target - camera.location).to_track_quat("-Z", "Y")
    camera.data.lens = 42 if window else 55
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type == "VIEW_3D":
                area.spaces.active.region_3d.view_perspective = "CAMERA"
                area.spaces.active.region_3d.view_camera_zoom = 5
    scene["sketch_light_study"] = lesson_id
