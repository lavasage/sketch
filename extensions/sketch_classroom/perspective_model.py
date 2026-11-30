"""透视课的模型台、印刷标尺和随模型旋转的立面。"""

import math

import bpy

from .student_objects import ROOM_OBJECTS_ATTR, _make_principled_material


def _scale_board(scene):
    # Board and all its ink are one template mesh. Nothing stands in front of the model.
    paper = _make_principled_material("建筑模型尺板", (0.43, 0.40, 0.35, 1), roughness=0.88)
    ink = _make_principled_material("尺板刻线", (0.28, 0.28, 0.26, 1), roughness=0.88)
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
    members = scene.get(ROOM_OBJECTS_ATTR)
    if members is None or members.get("model-scale-board") is not None:
        return
    _scale_board(scene)
    # The composition checkpoint is a copy. A student may reshape its cube or build a new one.
    for obj in scene.objects:
        if obj.get("sketch_role") == "subject-cube":
            scene["sketch_model_source_cube"] = obj
        elif obj.get("sketch_role") == "subject-sphere":
            obj.hide_set(True)
            obj.hide_render = True
    camera = scene.camera
    if camera is None:
        return
    # The camera and orbit start face the model's front; leave changes alone on reopen.
    camera.location = (0, -0.59, 0.235)
    camera.rotation_mode = "XYZ"
    camera.rotation_euler = (math.radians(76), 0, 0)
    camera.data.lens = 38
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type == "VIEW_3D":
                region = area.spaces.active.region_3d
                region.view_location = (0, 0, 0.085)
                region.view_rotation = camera.rotation_euler.to_quaternion()
                region.view_distance = 0.62


def dress_box(obj):
    """Generated coordinates lie on the original six faces, even after scaling or rotation."""
    if obj.get("sketch_model_facade"):
        return
    material = _make_principled_material("建筑体量 · 浅色窗带", roughness=0.74)
    nodes, links = material.node_tree.nodes, material.node_tree.links
    tex = nodes.new("ShaderNodeTexCoord")
    axes = nodes.new("ShaderNodeSeparateXYZ")
    links.new(tex.outputs["Generated"], axes.inputs[0])
    u = nodes.new("ShaderNodeMath")
    u.operation = "ADD"
    links.new(axes.outputs["X"], u.inputs[0])
    links.new(axes.outputs["Y"], u.inputs[1])
    plane = nodes.new("ShaderNodeCombineXYZ")
    links.new(u.outputs[0], plane.inputs["X"])
    links.new(axes.outputs["Z"], plane.inputs["Y"])
    windows = nodes.new("ShaderNodeTexBrick")
    windows.label = "两层窗带 · 立面分格"
    windows.offset = 0
    windows.inputs["Scale"].default_value = 1
    windows.inputs["Brick Width"].default_value = 0.25
    windows.inputs["Row Height"].default_value = 0.5
    windows.inputs["Mortar Size"].default_value = 0.038
    windows.inputs["Color1"].default_value = (0.38, 0.44, 0.45, 1)
    windows.inputs["Color2"].default_value = (0.38, 0.44, 0.45, 1)
    windows.inputs["Mortar"].default_value = (0.77, 0.74, 0.65, 1)
    links.new(plane.outputs[0], windows.inputs["Vector"])
    surface = next(node for node in nodes if node.type == "BSDF_PRINCIPLED")
    links.new(windows.outputs["Color"], surface.inputs["Base Color"])
    if obj.data.users > 1:
        obj.data = obj.data.copy()
    obj.data.materials.append(material)
    slot = len(obj.data.materials) - 1
    for face in obj.data.polygons:
        face.material_index = slot
    obj["sketch_model_facade"] = True
