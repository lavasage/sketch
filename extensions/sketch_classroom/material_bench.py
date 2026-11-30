"""材质课单变量观察台。沿用手作罐，在同一机位比较罐肩或杯后的纸边。"""

import bpy
from mathutils import Vector

from . import still_life
from .student_objects import (
    ROLE_ATTR, ROOM_OBJECTS_ATTR, _glass_subject, _make_principled_material,
    _place_on_table, _spawn_subject, _uv_sphere_mesh, material_readback, named_primitive, object_world_bounds,
)

GLASS = "material-04-glass"
ASSIGN = "material-05-assign"
CARD = "material-reference-card"


def _jar(scene, lesson):
    jar = next((obj for obj in scene.objects if obj.get(ROLE_ATTR) == "jar"), None)
    carried = jar is not None
    if jar is None:
        jar = still_life.load_object("asset-pottery-jar", scene.collection)
        jar[ROLE_ATTR] = "jar"
        jar["sketch_material_sample"] = True
        # 素材库的原点在底面，缩放系数在三轴保持一致。
        factor = 0.20 / jar.dimensions.z
        jar.scale = [scale * factor for scale in jar.scale]
        x, y = {ASSIGN: (-0.18, 0.04), GLASS: (-0.14, 0.04)}.get(lesson, (0, 0))
        _place_on_table(scene, jar, (x, y, 0))
    else:
        # 旧版练习已保存的自动直筒：只认生成器的网格名与封口拓扑，沿用其材质进度。
        mesh = jar.data
        if (str(scene.get("sketch_lesson_id", "")).startswith("material-")
                and mesh.name.split(".")[0] == "陶罐网格" and len(mesh.vertices) == 48
                and sum(len(face.vertices) == 24 for face in mesh.polygons) == 2):
            from mathutils import Matrix

            replacement = still_life.load_object("asset-pottery-jar", scene.collection)
            replacement.data.transform(Matrix.Scale(0.20 / replacement.dimensions.z, 4))
            replacement.data.materials.clear()
            for slot in mesh.materials:
                replacement.data.materials.append(slot)
            # 旧网格原点在中心，新素材原点在底面。
            jar.matrix_world = jar.matrix_world @ Matrix.Translation((0, 0, min(v.co.z for v in mesh.vertices)))
            jar.data = replacement.data
            jar[still_life.ASSET_ATTR] = "asset-pottery-jar"
            jar["sketch_material_sample"] = True
            jar["sketch_real_materials"] = dict(replacement["sketch_real_materials"])
            jar["sketch_plaster"] = replacement["sketch_plaster"]
            bpy.data.objects.remove(replacement, do_unlink=True)
        if named_primitive(jar.name) is not None:
            jar.name = "陶罐"
    if jar.hide_render:
        jar.hide_render = False
        jar.hide_set(False)
    if scene.get("sketch_material_preset") != lesson:
        preserve_surface = (lesson == GLASS and jar.active_material) or (
            lesson == ASSIGN and jar.active_material != jar.get("sketch_plaster") and material_readback(jar)
        )
        if carried and preserve_surface:
            scene["sketch_material_preset"] = lesson
            return jar
        # 只替换练习副本的表面。源工程及与原网格共享数据的其他物体不受影响。
        if jar.data.users > 1:
            jar.data = jar.data.copy()
        jar.data.materials.clear()
        jar.active_material_index = 0
        roughness = 0.15 if lesson == "material-02-roughness" else 0.35
        base = (0.43, 0.43, 0.43, 1.0) if lesson in (GLASS, ASSIGN) else (0.76, 0.76, 0.76, 1.0)
        jar.data.materials.append(_make_principled_material("陶罐练习材质", base_color=base, roughness=roughness))
        for face in jar.data.polygons:
            face.material_index = 0
        scene["sketch_material_preset"] = lesson
    return jar


def _paper(scene, x, y, width, height, behind_glass):
    members = scene.get(ROOM_OBJECTS_ATTR, {})
    card = members.get(CARD)
    if card is None:
        mesh = bpy.data.meshes.new("明暗纸卡")
        card = bpy.data.objects.new("明暗对照纸卡", mesh)
        scene.collection.objects.link(card)
        card.hide_select = True
        scene[ROOM_OBJECTS_ATTR] = {**members, CARD: card}
        for name in ("浅灰纸", "灰纸"):
            mesh.materials.append(_make_principled_material(name, roughness=0.93))
    mesh = card.data
    # 仅在杯后加宽斜带、拉开明度，罐肩仍衬低对比底色。
    edges = (-0.5, -0.27, -0.17, 0.015, 0.18, 0.32, 0.5) if behind_glass else (-0.5, -0.28, -0.23, 0.07, 0.23, 0.30, 0.5)
    slant = 0.16 if behind_glass else 0.10
    vertices = []
    for i, edge in enumerate(edges):
        top = edge + slant if 0 < i < len(edges) - 1 else edge
        vertices.extend([(edge, 0, 0), (top, 0, 1)])
    mesh.clear_geometry()
    mesh.from_pydata(vertices, [], [(i, i + 2, i + 3, i + 1) for i in range(0, len(vertices) - 2, 2)])
    for mat, value in zip(mesh.materials, (0.84, 0.075) if behind_glass else (0.54, 0.32)):
        color = (value, value, value, 1)
        mat.node_tree.nodes.get("Principled BSDF").inputs["Base Color"].default_value = color
        mat.diffuse_color = color
    for face in mesh.polygons:
        face.material_index = face.index % 2
    card.location = (x, y, 0)
    card.scale = (width, 1, height)


def _frame(scene, subjects):
    bpy.context.view_layer.update()
    bounds = [object_world_bounds(obj) for obj in subjects]
    left, right = min(b["min"][0] for b in bounds), max(b["max"][0] for b in bounds)
    x = (left + right) / 2
    y = sum((b["min"][1] + b["max"][1]) / 2 for b in bounds) / len(bounds)
    height = max(b["max"][2] for b in bounds)
    width = max(right - left + 0.11, height * 1.9)
    card_x = x
    if len(subjects) > 1:
        cup = bounds[-1]
        cup_x = (cup["min"][0] + cup["max"][0]) / 2
        # 将纸上的斜带对准杯口，杯外与杯内都能跟踪同一条纸边。
        card_x = cup_x - (0.245 if cup_x > x else -0.18) * width
    _paper(scene, card_x, max(b["max"][1] for b in bounds) + 0.025, width, height * 0.875, len(subjects) > 1)
    camera = scene.camera
    if camera is None:
        return
    target = Vector((x, y, height * 0.50))
    camera.location = target + Vector((0, -1.0, 0.24))
    camera.rotation_mode = "XYZ"
    camera.rotation_euler = (target - camera.location).to_track_quat("-Z", "Y").to_euler()
    camera.data.type = "PERSP"
    camera.data.lens = camera.data.sensor_width * (camera.location - target).length / width
    key = next((o for o in scene.objects if o.get(ROLE_ATTR) == "key-light"), None)
    if key and key.data.type == "AREA":
        key.location = target + Vector((-0.66, -0.49, 0.68))
        key.rotation_euler = (target - key.location).to_track_quat("-Z", "Y").to_euler()
        key.data.shape = "RECTANGLE"
        key.data.size, key.data.size_y, key.data.energy = 0.24, 0.63, 32
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type == "VIEW_3D":
                area.spaces.active.region_3d.view_perspective = "CAMERA"


def prepare(scene, lesson):
    jar = _jar(scene, lesson)
    subjects = [jar]
    if lesson in (GLASS, ASSIGN):
        bpy.context.view_layer.update()
        bounds = object_world_bounds(jar)
        jar_x = (bounds["min"][0] + bounds["max"][0]) / 2
        direction = -1 if jar_x > 0 else 1
        if lesson == ASSIGN:
            ball = _spawn_subject(
                scene, "金属球", "middle", lambda: _uv_sphere_mesh("金属球网格", 0.08),
                (jar_x + direction * 0.20, -0.04, 0.08),
            )
            if ball.data.name.split(".")[0] == "金属球网格":
                for face in ball.data.polygons:
                    face.use_smooth = True
            subjects.append(ball)
        spacing = 0.38 if lesson == ASSIGN else 0.26
        subjects.append(_glass_subject(scene, (jar_x + direction * spacing, -0.06 if lesson == GLASS else -0.08, 0.06), {
            "base_color": (0.95, 0.95, 0.95, 1),
            "roughness": 0.5 if lesson == ASSIGN else 0.025,
        }))
    if scene.get("sketch_material_framing") != lesson:
        _frame(scene, subjects)
        scene["sketch_material_framing"] = lesson
