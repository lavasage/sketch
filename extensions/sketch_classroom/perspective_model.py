"""透视课的模型台、印刷标尺和随模型旋转的立面。"""

import math

import bpy

from .student_objects import (
    ROLE_ATTR, ROOM_OBJECTS_ATTR, _box_mesh, _make_principled_material, _spawn_subject,
)

MODEL_ROLE = "perspective-box"
MODEL_NAME = "建筑方盒"
MODEL_SIZE = (0.24, 0.16, 0.14)
MODEL_CENTER = (0, 0, 0.07)


def _scale_board(scene):
    # Board and all its ink are one template mesh. Nothing stands in front of the model.
    paper = _make_principled_material("建筑模型尺板", (0.41, 0.41, 0.41, 1), roughness=0.88)
    ink = _make_principled_material("尺板刻线", (0.18, 0.18, 0.18, 1), roughness=0.88)
    vertices, faces = [], []

    def rectangle(left, front, right, back, z):
        first = len(vertices)
        vertices.extend([(left, front, z), (right, front, z), (right, back, z), (left, back, z)])
        faces.append(tuple(range(first, first + 4)))

    rectangle(-0.34, 0.12, 0.34, 0.28, 0.003)
    for index in range(-16, 17):
        x = index * 0.02
        rectangle(x - 0.0008, 0.126, x + 0.0008, 0.274 if index % 5 == 0 else 0.14, 0.0032)
    for y in (0.154, 0.214, 0.274):
        rectangle(-0.33, y, 0.33, y + 0.0015, 0.0033)
    mesh = bpy.data.meshes.new("尺度底板与印线")
    mesh.from_pydata(vertices, [], faces)
    mesh.materials.append(paper)
    mesh.materials.append(ink)
    for face in list(mesh.polygons)[1:]:
        face.material_index = 1
    mesh.update()
    board = bpy.data.objects.new("模型台 · 后缘尺度板", mesh)
    scene.collection.objects.link(board)
    board["sketch_role"] = "model-scale-board"
    board.hide_select = True
    members = dict(scene.get(ROOM_OBJECTS_ATTR, {}).items())
    members["model-scale-board"] = board
    scene[ROOM_OBJECTS_ATTR] = members


def prepare_table(scene):
    """Build the dedicated perspective template with a level, centered camera."""
    _scale_board(scene)
    _select_model(add_model(scene))
    camera = scene.camera
    # The camera and orbit start face the model's front; leave changes alone on reopen.
    camera.location = (0, -0.56, 0.19)
    camera.rotation_mode = "XYZ"
    camera.rotation_euler = (math.pi / 2, 0, 0)
    camera.data.lens = 36
    # Vertical lens shift keeps the centre of the maquette framed as the student tilts
    # the camera. The image plane remains vertical until the student changes rotation X.
    driver = camera.data.driver_add("shift_y").driver
    angle = driver.variables.new()
    angle.name = "pitch"
    angle.type = "SINGLE_PROP"
    angle.targets[0].id = camera
    angle.targets[0].data_path = "rotation_euler[0]"
    driver.expression = f"{camera.data.lens / camera.data.sensor_width} * tan({math.atan2(0.56, 0.12)} - pitch)"
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type == "VIEW_3D":
                region = area.spaces.active.region_3d
                region.view_location = (0, 0, 0.07)
                region.view_rotation = camera.rotation_euler.to_quaternion()
                region.view_distance = 0.62

                region.view_perspective = "CAMERA"
                region.view_camera_zoom = 0
                region.view_camera_offset = (0, 0)


def add_model(scene):
    model = _spawn_subject(
        scene, MODEL_NAME, MODEL_ROLE, lambda: _box_mesh(MODEL_NAME, MODEL_SIZE), MODEL_CENTER
    )
    dress_box(model)
    return model


def _select_model(model):
    for obj in bpy.context.selected_objects:
        if obj != model:
            obj.select_set(False)
    model.select_set(True)
    bpy.context.view_layer.objects.active = model


def right_wall(scene):
    return scene.get(ROOM_OBJECTS_ATTR, {}).get("wall-right")


def prepare_exercise(scene, lesson):
    model = next((obj for obj in scene.objects if obj.get(ROLE_ATTR) == MODEL_ROLE), None)
    if model is None:
        model = add_model(scene)
    _select_model(model)
    previous = scene.get("sketch_lesson_id")
    if previous is None:
        angle = {"perspective-01-face": 18, "perspective-03-pitch": 45, "perspective-04-ortho": 45}
        model.rotation_euler.z = math.radians(angle.get(lesson, 0))
    if lesson == "perspective-04-ortho":
        wall = right_wall(scene)
        if wall is not None:
            wall.hide_set(True)
    else:
        for window in bpy.context.window_manager.windows:
            if window.scene == scene and window.screen:
                for area in window.screen.areas:
                    if area.type == "VIEW_3D":
                        area.spaces.active.region_3d.view_perspective = "CAMERA"


def _maquette_mesh():
    """Build in millimetres, normalized to a unit box for the fitted modifier."""
    palette = (
        ("哑光石膏", (0.78, 0.78, 0.78, 1), 0.84, 0.0),
        ("石灰岩窗台", (0.51, 0.51, 0.51, 1), 0.64, 0.0),
        ("炭灰铝框", (0.064, 0.064, 0.064, 1), 0.31, 0.55),
        ("墨黑玻璃", (0.025, 0.025, 0.025, 1), 0.10, 0.0),
        ("灰砂屋面", (0.36, 0.36, 0.36, 1), 0.89, 0.0),
        ("混凝土基座", (0.23, 0.23, 0.23, 1), 0.85, 0.0),
    )
    wall, stone, frame, glass, roof, concrete = range(len(palette))
    vertices, faces, slots = [], [], []
    def block(x0, x1, y0, y1, z0, z1, material):
        base = len(vertices)
        for z in (z0, z1):
            for x, y in ((x0, y0), (x1, y0), (x1, y1), (x0, y1)):
                vertices.append((x / 240, y / 160, z / 140 - 0.5))
        for quad in ((0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4),
                     (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)):
            faces.append(tuple(base + i for i in quad))
            slots.append(material)

    def slab(inset, bottom, top, material):
        block(-120 + inset, 120 - inset, -80 + inset, 80 - inset, bottom, top, material)

    slab(0, 0, 2.2, concrete)
    slab(1.5, 2.2, 3.4, frame)
    slab(0, 3.4, 6, stone)
    for bottom, top, setback in ((6, 42, 13), (47, 83, 7), (88, 123, 7)):
        slab(setback, bottom, top, glass)
        # The portico has a deeper glazed back wall and independent corner columns.
        for sx in (-1, 1):
            for sy in (-1, 1):
                x = sx * 115.5
                y = sy * 75.5
                block(x - 4.5, x + 4.5, y - 4.5, y + 4.5, bottom, top, wall)
        for side in (-1, 1):
            def bay(u0, u1, depth0, depth1, z0, z1, material, *, end=False):
                half = 120 if end else 80
                a, b = sorted((side * (half - depth0), side * (half - depth1)))
                if end:
                    block(a, b, u0, u1, z0, z1, material)
                else:
                    block(u0, u1, a, b, z0, z1, material)
            for end, half, count in ((False, 120, 4), (True, 80, 3)):
                width = (2 * half - 18) / count
                for index in range(count):
                    left = -half + 9 + index * width
                    if index:
                        bay(left - 2.7, left + 2.7, 1, setback, bottom, top, wall, end=end)
                    mid = left + width / 2
                    bay(mid - 0.85, mid + 0.85, setback - 1.8, setback, bottom, top, frame, end=end)
                bay(-half + 9, half - 9, setback - 2.1, setback - 1.8,
                    top - 9.4, top - 8.1, frame, end=end)
        slab(0, top, top + 1.5, stone)
        slab(0.8, top + 1.5, top + 4, wall)
        slab(2.5, top + 4, top + 5, stone)
    slab(1.2, 128, 130, roof)
    # Parapet leaves the roof field visibly below the coping. Its corners define Z=140.
    for side in (-1, 1):
        y = side * 77.5
        x = side * 117.5
        block(-120, 120, y-2.5, y+2.5, 128, 139, wall)
        block(x-2.5, x+2.5, -75, 75, 128, 139, wall)
        block(-120, 120, y-2.5, y+2.5, 139, 140, stone)
        block(x-2.5, x+2.5, -75, 75, 139, 140, stone)
    block(-83, -40, 26, 52, 130, 135, stone)
    block(-84, -39, 25, 53, 135, 136, frame)
    block(-83, -40, 26, 52, 136, 136.6, glass)
    for x in (-83, -69, -54, -40):
        block(x - 0.55, x + 0.55, 25, 53, 136, 137, frame)
    for y in (25.6, 52.4):
        block(-84, -39, y - 0.6, y + 0.6, 136, 137, frame)
    mesh = bpy.data.meshes.new("工作模型 · 窗洞与退台")
    mesh.from_pydata(vertices, [], faces)
    for name, color, roughness, metallic in palette:
        mat = _make_principled_material(name, color, roughness, metallic)
        mesh.materials.append(mat)
    mesh.polygons.foreach_set("material_index", slots)
    mesh.update()
    return mesh


def _maquette_group():
    source = bpy.data.objects.new("建筑工作模型 · 构件", _maquette_mesh())
    # Referenced by the modifier only: never appears in the scene/outliner or scoring set.
    group = bpy.data.node_groups.new("建筑工作模型", "GeometryNodeTree")
    group.interface.new_socket(name="Geometry", in_out="INPUT", socket_type="NodeSocketGeometry")
    group.interface.new_socket(name="Geometry", in_out="OUTPUT", socket_type="NodeSocketGeometry")
    inputs = group.nodes.new("NodeGroupInput")
    bounds = group.nodes.new("GeometryNodeBoundBox")
    group.links.new(inputs.outputs["Geometry"], bounds.inputs["Geometry"])

    def vector_math(operation, a, b=None):
        node = group.nodes.new("ShaderNodeVectorMath")
        node.operation = operation
        group.links.new(a, node.inputs[0])
        if b is not None:
            group.links.new(b, node.inputs[1])
        else:
            node.inputs["Scale"].default_value = 0.5
        return node.outputs["Vector"]

    size = vector_math("SUBTRACT", bounds.outputs["Max"], bounds.outputs["Min"])
    summed = vector_math("ADD", bounds.outputs["Max"], bounds.outputs["Min"])
    center = vector_math("SCALE", summed)
    geometry = group.nodes.new("GeometryNodeObjectInfo")
    geometry.inputs["Object"].default_value = source
    fitted = group.nodes.new("GeometryNodeTransform")
    group.links.new(geometry.outputs["Geometry"], fitted.inputs["Geometry"])
    group.links.new(center, fitted.inputs["Translation"])
    group.links.new(size, fitted.inputs["Scale"])
    output = group.nodes.new("NodeGroupOutput")
    group.links.new(fitted.outputs["Geometry"], output.inputs["Geometry"])
    return group


def dress_box(obj):
    """Keep the original editable box and its score data, including in saved checkpoints."""
    if obj.type != "MESH" or obj.modifiers.get("建筑工作模型"):
        return
    if len(obj.data.vertices) != 8 or len(obj.data.polygons) != 6:
        return
    group = _maquette_group()
    modifier = obj.modifiers.new("建筑工作模型", "NODES")
    modifier.node_group = group
