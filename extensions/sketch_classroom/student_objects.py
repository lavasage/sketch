"""读回学生添加的网格，并把关卡角色稳定地绑定到对象。"""

import json
import math
import re
from collections import Counter

import bpy

from .lathe_mesh import GLASS_PROFILE, lathe_geometry

ROLE_ATTR = "sketch_role"
ROOM_OBJECTS_ATTR = "sketch_studio_objects"
SETUP_ATTR = "sketch_setup"
BINDINGS_ATTR = "sketch_role_bindings"
RESERVED_ROLES = ("key-light", "camera-main", "shape-cube", "shape-sphere")

PRIMITIVE_TOPOLOGY = {
    8: ("cube", {4: 6}),
    482: ("uv_sphere", {3: 64, 4: 448}),
    64: ("cylinder", {4: 32, 32: 2}),
    33: ("cone", {3: 32, 32: 1}),
}

# 名字和标准拓扑都算数。默认中文名优先，英文名作补充。
NAME_HINTS = (
    ("立方体", "cube"),
    ("cube", "cube"),
    ("球体", "uv_sphere"),
    ("sphere", "uv_sphere"),
    ("圆柱", "cylinder"),
    ("cylinder", "cylinder"),
    ("圆锥", "cone"),
    ("cone", "cone"),
)
def primitive_from_name(name):
    lowered = str(name).casefold()
    for hint, primitive in NAME_HINTS:
        if hint.casefold() in lowered:
            return primitive
    return None


def template_objects(scene):
    members = scene.get(ROOM_OBJECTS_ATTR)
    if members is None:
        return None
    return {obj for obj in members.values() if obj is not None}


def named_primitive(name):
    """Blender 中文界面的默认名，以及 Cube.001 这种带序号的名字。"""
    base = re.sub(r"\.\d+$", "", name).strip().lower()
    named = {
        "cube": "cube",
        "立方体": "cube",
        "uv sphere": "uv_sphere",
        "uv球体": "uv_sphere",
        "球体": "uv_sphere",
        "cylinder": "cylinder",
        "圆柱": "cylinder",
        "圆柱体": "cylinder",
        "cone": "cone",
        "圆锥": "cone",
        "圆锥体": "cone",
    }
    return named.get(base)


def primitive_type(obj):
    from .still_life import ASSETS, ASSET_ATTR

    asset_id = obj.get(ASSET_ATTR)
    if isinstance(asset_id, str) and asset_id in ASSETS:
        return asset_id
    by_name = named_primitive(obj.name)
    if by_name is not None:
        return by_name
    mesh = obj.data
    signature = PRIMITIVE_TOPOLOGY.get(len(mesh.vertices))
    if signature is not None:
        primitive, faces = signature
        if Counter(len(face.vertices) for face in mesh.polygons) == faces:
            return primitive
    return "unknown"


def object_dimensions(obj, scale):
    corners = tuple(obj.bound_box)
    return [
        (max(point[axis] for point in corners) - min(point[axis] for point in corners))
        * abs(scale[axis])
        for axis in range(3)
    ]


FIXTURE_ROLES = {
    "ground",
    "backdrop",
    "wall-left",
    "wall-right",
    "support",
    "table",
    "table-base",
    "drape",
    "key-light",
    "fill-light",
    "camera-main",
    "shape-cube",
    "shape-sphere",
    "shape-cylinder",
    "shape-cone",
    "target-tile",
    "limit-line",
}


def object_world_bounds(obj):
    from mathutils import Vector

    corners = [obj.matrix_world @ Vector(corner) for corner in obj.bound_box]
    return {
        "min": [round(float(min(point[axis] for point in corners)), 6) for axis in range(3)],
        "max": [round(float(max(point[axis] for point in corners)), 6) for axis in range(3)],
    }


def is_room_fixture(obj):
    """灯座、桌面、衬布这些建场时就固定的模板件不能算学生新加物体；学生角色（含续关带入）必须保留。"""
    role = obj.get(ROLE_ATTR)
    return isinstance(role, str) and role in FIXTURE_ROLES


def _input(node, names):
    for name in names:
        if name in node.inputs:
            return node.inputs[name]
    return None


def material_readback(obj, primary=False):
    """原理化材质的四个教学旋钮。没有节点材质时不报，避免把缺省当成石膏。"""
    if primary:
        # 结业创作允许书脊、果梗等单独配色，按占表面积最多的材质读回。
        coverage = Counter()
        for face in obj.data.polygons:
            coverage[face.material_index] += face.area
        if not coverage:
            return None
        slot = max(coverage, key=coverage.get)
    else:
        used_slots = {face.material_index for face in obj.data.polygons}
        if len(used_slots) != 1:
            return None
        slot = next(iter(used_slots))
    if slot >= len(obj.material_slots):
        return None
    material = obj.material_slots[slot].material
    if material is None or not material.use_nodes or material.node_tree is None:
        return None
    output = next((node for node in material.node_tree.nodes
                   if node.type == "OUTPUT_MATERIAL" and node.is_active_output), None)
    surface = output.inputs["Surface"] if output is not None else None
    if surface is None or not surface.is_linked:
        return None
    bsdf = surface.links[0].from_node
    if bsdf.type != "BSDF_PRINCIPLED":
        return None
    color = _input(bsdf, ("Base Color",))
    rough = _input(bsdf, ("Roughness",))
    metal = _input(bsdf, ("Metallic",))
    transmission = _input(bsdf, ("Transmission Weight", "Transmission"))
    if color is None or rough is None or metal is None or transmission is None:
        return None
    if any(slot.is_linked for slot in (color, rough, metal, transmission)):
        return None
    rgb = [float(color.default_value[channel]) for channel in range(3)]
    return {
        "value": round(max(rgb), 4),
        "roughness": round(float(rough.default_value), 4),
        "metallic": round(float(metal.default_value), 4),
        "transmission": round(float(transmission.default_value), 4),
    }


def cube_edges(obj):
    """立方体的棱，世界坐标，供网页把延长线投到回图上。编辑过、棱超过 24 条的就不算方盒。"""
    mesh = obj.data
    if len(mesh.edges) > 24:
        return None
    matrix = obj.matrix_world
    edges = []
    for edge in mesh.edges:
        segment = []
        for index in edge.vertices:
            point = matrix @ mesh.vertices[index].co
            segment.append([round(float(point[axis]), 6) for axis in range(3)])
        edges.append(segment)
    return edges


STUDENT_ROLES = {"jar", "book", "cup", "front", "middle", "back"}


def _box_mesh(name, dimensions):
    hx, hy, hz = (float(value) / 2.0 for value in dimensions)
    corners = [
        (-hx, -hy, -hz),
        (hx, -hy, -hz),
        (hx, hy, -hz),
        (-hx, hy, -hz),
        (-hx, -hy, hz),
        (hx, -hy, hz),
        (hx, hy, hz),
        (-hx, hy, hz),
    ]
    faces = [(0, 1, 2, 3), (4, 7, 6, 5), (0, 4, 5, 1), (1, 5, 6, 2), (2, 6, 7, 3), (3, 7, 4, 0)]
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(corners, [], faces)
    mesh.update()
    return mesh


def _cube_mesh(name, size):
    return _box_mesh(name, (size, size, size))


def _cylinder_mesh(name, radius, height, segments=24):
    import bmesh

    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        cap_tris=False,
        segments=segments,
        radius1=float(radius),
        radius2=float(radius),
        depth=float(height),
    )
    bm.to_mesh(mesh)
    bm.free()
    mesh.update()
    return mesh


def _lathe_subject_mesh(name, profile, origin_z):
    vertices, faces, smooth = lathe_geometry((height - origin_z, radius) for height, radius in profile)
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(vertices, [], faces)
    for polygon, enabled in zip(mesh.polygons, smooth):
        polygon.use_smooth = enabled
    mesh.update()
    return mesh


def _glass_mesh():
    return _lathe_subject_mesh("玻璃杯网格", GLASS_PROFILE, 0.06)


def _glass_subject(scene, location, material=None):
    cup = _spawn_subject(scene, "玻璃杯", "cup", _glass_mesh, location)
    old_mesh = cup.data
    if old_mesh.name.split(".")[0] == "玻璃杯网格" and len(old_mesh.vertices) == 48:
        # 原杯体是自动生成的封口圆柱。保留对象的变换、角色和材质槽。
        mesh = _glass_mesh()
        for slot in old_mesh.materials:
            mesh.materials.append(slot)
        cup.data = mesh
    if material is not None:
        _ensure_object_material(cup, "玻璃杯材质", **material)
    # Eevee 默认仅从光照探头近似透射。玻璃练习要看到杯身后的桌面。
    scene.eevee.use_raytracing = True
    if cup.active_material is not None:
        cup.active_material.use_raytrace_refraction = True
    return cup


def _reference_vase_mesh():
    profile = (
        (0, 0), (0, .044), (.032, .061), (.09, .07), (.12, .058), (.155, .033),
        (.196, .037), (.20, .036), (.20, .029), (.193, .029), (.042, .033), (.035, 0),
    )
    return _lathe_subject_mesh("参考花瓶网格", profile, 0.10)


def _uv_sphere_mesh(name, radius, segments=24, ring_count=16):
    import bmesh

    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(
        bm,
        u_segments=segments,
        v_segments=ring_count,
        radius=float(radius),
    )
    bm.to_mesh(mesh)
    bm.free()
    mesh.update()
    return mesh


def _make_principled_material(
    name,
    base_color=(0.75, 0.75, 0.75, 1.0),
    roughness=0.35,
    metallic=0.0,
    transmission=0.0,
):
    material = bpy.data.materials.new(name=name)
    material.use_nodes = True
    bsdf = next(
        (node for node in material.node_tree.nodes if node.type == "BSDF_PRINCIPLED"),
        None,
    )
    if bsdf is not None:
        color = _input(bsdf, ("Base Color",))
        if color is not None:
            color.default_value = tuple(base_color)
        rough = _input(bsdf, ("Roughness",))
        if rough is not None:
            rough.default_value = float(roughness)
        metal = _input(bsdf, ("Metallic",))
        if metal is not None:
            metal.default_value = float(metallic)
        trans = _input(bsdf, ("Transmission Weight", "Transmission"))
        if trans is not None:
            trans.default_value = float(transmission)
    return material


def _ensure_object_material(obj, name, **kwargs):
    if material_readback(obj) is not None:
        return
    material = _make_principled_material(name, **kwargs)
    if len(obj.data.materials) == 0:
        obj.data.materials.append(material)
    else:
        obj.active_material = material


def _spawn_subject(scene, name, role, mesh, location, material_kwargs=None):
    existing = next((obj for obj in scene.objects if obj.get(ROLE_ATTR) == role), None)
    if existing is not None:
        existing.hide_set(False)
        existing.hide_render = False
        # 承接来的默认名（如 Cylinder.001 / 圆柱）统一改成教材中文名，避免学生在大纲视图里找不到「陶罐」。
        if named_primitive(existing.name) is not None or primitive_from_name(existing.name) is not None:
            existing.name = name
        if material_kwargs is not None:
            _ensure_object_material(existing, "%s材质" % name, **material_kwargs)
        return existing
    obj = bpy.data.objects.new(name, mesh() if callable(mesh) else mesh)
    scene.collection.objects.link(obj)
    obj[ROLE_ATTR] = role
    _place_on_table(scene, obj, location)
    if material_kwargs is not None:
        _ensure_object_material(obj, "%s材质" % name, **material_kwargs)
    return obj


def _place_on_table(scene, obj, location):
    from . import work_volume

    volume = work_volume.read(scene)
    if volume is not None:
        low, high = volume["min"], volume["max"]
        origin = ((low[0] + high[0]) / 2, (low[1] + high[1]) / 2, low[2])
        obj.location = [origin[axis] + float(location[axis]) for axis in range(3)]
    else:
        obj.location = [float(value) for value in location]


def _find_student_cube(scene):
    members = template_objects(scene)
    for obj in scene.objects:
        if obj.type != "MESH" or is_room_fixture(obj):
            continue
        if members is not None and obj in members:
            continue
        if primitive_type(obj) == "cube" or primitive_from_name(obj.name) == "cube":
            return obj
    return None


def ensure_requested_subjects(scene, lesson_id=None):
    """缺承接静物时自动补齐可判分的练习物体。学生自建关（perspective-00-box / composition-00-place）不预填。"""
    if lesson_id in ("perspective-00-box", "composition-00-place"):
        return

    if lesson_id == "light-07-contrast" and not scene.get("sketch_wave1_contrast_initialized"):
        light_watts = {"key-light": 40, "fill-light": 5}
        for obj in scene.objects:
            if obj.type == "LIGHT" and obj.get(ROLE_ATTR) in light_watts:
                obj.data.energy = light_watts[obj[ROLE_ATTR]]
        scene["sketch_wave1_contrast_initialized"] = True

    # 结构第 4 关（用基本体概括静物）：确保台面上有带 asset-vase 角色的「参考花瓶」，让 group.fit 稳定有参照。
    if lesson_id == "structure-04-bull":
        from .still_life import ASSET_ATTR

        existing_asset = next(
            (
                obj
                for obj in scene.objects
                if obj.get(ROLE_ATTR) == "asset-vase"
            ),
            None,
        )
        if existing_asset is None:
            vase = _spawn_subject(
                scene,
                "参考花瓶",
                "asset-vase",
                _reference_vase_mesh,
                (0.26, 0.14, 0.10),
                {
                    "base_color": (0.72, 0.68, 0.62, 1.0),
                    "roughness": 0.55,
                    "metallic": 0.0,
                    "transmission": 0.0,
                },
            )
            vase[ASSET_ATTR] = "asset-vase"
        return

    # 透视观察关（perspective-01-face 等）：既无承接方盒也无学生新建方盒时，自动在台面中央补一个 0.24×0.16×0.14 参考方盒。
    if isinstance(lesson_id, str) and lesson_id.startswith("perspective-"):
        if any(obj.get(ROLE_ATTR) == "subject-cube" for obj in scene.objects):
            return
        existing_cube = _find_student_cube(scene)
        if existing_cube is not None:
            existing_cube[ROLE_ATTR] = "subject-cube"
            return
        subject = bpy.data.objects.new("练习方盒", _box_mesh("练习方盒", (0.24, 0.16, 0.14)))
        scene.collection.objects.link(subject)
        subject[ROLE_ATTR] = "subject-cube"
        _place_on_table(scene, subject, (0.0, 0.0, 0.07))
        return

    # 材质单元（material-01..05）：缺对应角色时自动补齐带原理化材质（或待配材质）的静物，学生开练即可操作。
    if isinstance(lesson_id, str) and lesson_id.startswith("material-"):
        if lesson_id in ("material-01-value", "material-02-roughness", "material-03-metal"):
            starting_roughness = 0.15 if lesson_id == "material-02-roughness" else 0.35
            jar = _spawn_subject(
                scene,
                "陶罐",
                "jar",
                lambda: _cylinder_mesh("陶罐网格", 0.08, 0.20),
                (0.0, 0.0, 0.10),
            )
            if scene.get("sketch_material_preset") != lesson_id:
                if jar.data.users > 1:
                    jar.data = jar.data.copy()
                jar.data.materials.clear()
                jar.data.materials.append(_make_principled_material(
                    "陶罐练习材质", base_color=(0.76, 0.76, 0.76, 1.0),
                    roughness=starting_roughness,
                ))
                for polygon in jar.data.polygons:
                    polygon.material_index = 0
                scene["sketch_material_preset"] = lesson_id
            return
        if lesson_id == "material-04-glass":
            _spawn_subject(
                scene,
                "陶罐",
                "jar",
                _cylinder_mesh("陶罐网格", 0.08, 0.20),
                (-0.14, 0.04, 0.10),
                {
                    "base_color": (0.45, 0.42, 0.40, 1.0),
                    "roughness": 0.65,
                    "metallic": 0.0,
                    "transmission": 0.0,
                },
            )
            _glass_subject(scene, (0.12, -0.06, 0.06), {
                    "base_color": (0.88, 0.92, 0.95, 1.0),
                    "roughness": 0.08,
                    "metallic": 0.0,
                    "transmission": 0.0,
            })
            return
        if lesson_id == "material-05-assign":
            _spawn_subject(
                scene,
                "陶罐",
                "jar",
                _cylinder_mesh("陶罐网格", 0.08, 0.20),
                (-0.18, 0.04, 0.10),
                {
                    "base_color": (0.30, 0.28, 0.26, 1.0),
                    "roughness": 0.72,
                    "metallic": 0.0,
                    "transmission": 0.0,
                },
            )
            _spawn_subject(
                scene,
                "金属球",
                "middle",
                _uv_sphere_mesh("金属球网格", 0.08),
                (0.02, -0.04, 0.08),
                None,
            )
            _glass_subject(scene, (0.20, -0.08, 0.06), {"roughness": 0.5})
            return

    # 空间单元（space-01..05）：缺前/中/后三层时自动补齐。第 1 步同排齐放，让学生亲自拉开前后；后续步骤默认拉开三层。
    if isinstance(lesson_id, str) and lesson_id.startswith("space-"):
        if lesson_id == "space-01-layers":
            front_loc, middle_loc, back_loc = (-0.22, 0.0, 0.07), (0.0, 0.0, 0.085), (0.22, 0.0, 0.11)
        else:
            front_loc, middle_loc, back_loc = (-0.18, -0.22, 0.07), (0.0, 0.0, 0.085), (0.18, 0.22, 0.11)
        _spawn_subject(scene, "前景方体", "front", _cube_mesh("前景方体网格", 0.14), front_loc, None)
        _spawn_subject(scene, "中景球体", "middle", _uv_sphere_mesh("中景球体网格", 0.085), middle_loc, None)
        _spawn_subject(scene, "后景圆柱", "back", _cylinder_mesh("后景圆柱网格", 0.07, 0.22), back_loc, None)
        return

    raw = scene.get(SETUP_ATTR)
    if not isinstance(raw, str) or not raw:
        return
    try:
        requirements = json.loads(raw).get("objects", [])
    except (TypeError, ValueError):
        return
    if not isinstance(requirements, list):
        return
    wanted = next(
        (item for item in requirements if isinstance(item, dict) and item.get("role") == "subject-cube"),
        None,
    )
    if wanted is None or any(obj.get(ROLE_ATTR) == "subject-cube" for obj in scene.objects):
        return
    existing_cube = _find_student_cube(scene)
    if existing_cube is not None:
        existing_cube[ROLE_ATTR] = "subject-cube"
        return
    source = next(
        (obj for obj in scene.objects if obj.get(ROLE_ATTR) == "shape-cube" and obj.type == "MESH"),
        None,
    )
    if source is not None:
        subject = source.copy()
        subject.data = source.data.copy()
    else:
        dims = wanted.get("dimensions")
        if isinstance(dims, (list, tuple)) and len(dims) == 3:
            subject = bpy.data.objects.new("练习方体", _box_mesh("练习方体", dims))
        else:
            subject = bpy.data.objects.new("练习方体", _cube_mesh("练习方体", 0.24))
    subject.name = "练习方体"
    scene.collection.objects.link(subject)
    subject[ROLE_ATTR] = "subject-cube"
    location = wanted.get("location")
    if isinstance(location, (list, tuple)) and len(location) == 3:
        _place_on_table(scene, subject, location)


def apply_isolate(scene):
    """单变量练习只留名单里的学生物体，其余学生件藏起来，不删。房间和灯不动。"""
    raw = scene.get(SETUP_ATTR)
    if not isinstance(raw, str) or not raw:
        return
    try:
        keep = json.loads(raw).get("isolate")
    except (TypeError, ValueError):
        return
    if not isinstance(keep, list) or not keep:
        return
    keep = {role for role in keep if isinstance(role, str)}
    for obj in scene.objects:
        role = obj.get(ROLE_ATTR)
        if not isinstance(role, str):
            continue
        student = role in STUDENT_ROLES or role.startswith(("subject-", "lamp-", "asset-"))
        if not student or role in keep:
            continue
        obj.hide_set(True)
        obj.hide_render = True


def added_objects(scene, included, excluded):
    from .mesh_analysis import mesh_readback

    requirements = json.loads(scene.get(SETUP_ATTR, "{}")).get("objects", [])
    candidates = {
        obj: primitive_type(obj) for obj in included if not is_room_fixture(obj)
    }
    bindings = scene.get(BINDINGS_ATTR, {})
    remaining = set(candidates)
    assigned = {}
    by_role = {}
    for requirement in requirements:
        role = requirement["role"]
        if role in RESERVED_ROLES or role in by_role or not re.fullmatch(r"[a-z][a-z0-9-]{0,63}", role):
            continue
        by_role[role] = requirement
    # 先保留从上一关承接来的学生角色（不在本关 by_role 里的），防止跨关检查被清掉或被本关角色抢占。
    carried_roles = set()
    for obj in list(remaining):
        existing = obj.get(ROLE_ATTR)
        if (
            isinstance(existing, str)
            and existing not in by_role
            and existing not in RESERVED_ROLES
            and existing not in FIXTURE_ROLES
            and re.fullmatch(r"[a-z][a-z0-9-]{0,63}", existing)
            and existing not in carried_roles
        ):
            assigned[obj] = existing
            carried_roles.add(existing)
            remaining.remove(obj)

    for role in by_role:
        bound = bindings.get(role)
        if bound in remaining and bound.get(ROLE_ATTR) == role:
            assigned[bound] = role
            remaining.remove(bound)
    preserved = {role: obj for role, obj in bindings.items() if obj in excluded and role in by_role}
    reserved = set(assigned.values()) | set(preserved)
    for role, requirement in by_role.items():
        if role in reserved:
            continue
        compatible = [
            obj for obj, primitive in candidates.items()
            if obj in remaining and (
                primitive == requirement["primitive"]
                or (requirement.get("allowAssets") and primitive.startswith("asset-")
                    and not primitive.startswith("asset-cloth-"))
                or (
                    primitive == "unknown"
                    and primitive_from_name(obj.name) == requirement["primitive"]
                )
            )
        ]
        if not compatible:
            continue
        tagged = [obj for obj in compatible if obj.get(ROLE_ATTR) == role]
        target = requirement["location"]
        wanted = requirement["primitive"]

        def rank(obj):
            # 名字对上的优先于只是拓扑碰巧相同的方盒。
            named = 0 if primitive_from_name(obj.name) == wanted else 1
            if requirement.get("allowAssets"):
                # 空间层次由摆放决定，方体和素材库静物可作同一层的候选。
                named = 0
            return (named, math.dist(obj.matrix_world.translation, target), obj.name)

        bound = min(tagged or compatible, key=rank)
        assigned[bound] = role
        remaining.remove(bound)

    for obj in candidates:
        role = assigned.get(obj)
        if role is not None and obj.get(ROLE_ATTR) != role:
            obj[ROLE_ATTR] = role
        elif role is None and obj.get(ROLE_ATTR) in by_role:
            del obj[ROLE_ATTR]
    updated_bindings = {**preserved, **{role: obj for obj, role in assigned.items() if role in by_role}}
    if dict(bindings.items()) != updated_bindings:
        scene[BINDINGS_ATTR] = updated_bindings

    result = []
    for obj, primitive in candidates.items():
        location, rotation, scale = obj.matrix_world.decompose()
        parent = obj.parent
        item = {
            "name": obj.name,
            "primitive": primitive,
            "role": assigned.get(obj),
            "parent": assigned.get(parent) if parent is not None else None,
            "location": [round(float(value), 9) for value in location],
            "rotationDeg": [round(math.degrees(value), 9) for value in rotation.to_euler("XYZ")],
            "dimensions": [round(value, 9) for value in object_dimensions(obj, scale)],
            "bounds": object_world_bounds(obj),
            "renderVisible": not obj.hide_render,
            "mesh": mesh_readback(obj, scale),
        }
        material = material_readback(obj, primary=scene.get("sketch_practice_lesson") == "creation-01")
        if material is not None:
            item["material"] = material
        if primitive == "cube":
            edges = cube_edges(obj)
            if edges is not None:
                item["edges"] = edges
        result.append(item)
    return result
