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

# 名称 → 基本体：`contains` 用于改过名但保留关键词的对象，`exact` 用于默认名与去序号后的精确匹配。
_PRIMITIVE_HINTS = (
    ("cube", ("立方体", "方盒", "方体", "cube", "box"), ("cube", "立方体")),
    ("uv_sphere", ("球体", "球", "sphere", "icosphere"), ("uv sphere", "uv球体", "ico sphere", "棱角球", "经纬球", "sphere", "球体")),
    ("cylinder", ("圆柱", "柱体", "cylinder"), ("cylinder", "柱体", "圆柱", "圆柱体")),
    ("cone", ("圆锥", "锥体", "cone"), ("cone", "锥体", "圆锥", "圆锥体")),
)


def primitive_from_name(name):
    lowered = str(name).casefold()
    return next(
        (primitive for primitive, contains, _ in _PRIMITIVE_HINTS
         if any(hint in lowered for hint in contains)),
        None,
    )


def template_objects(scene):
    members = scene.get(ROOM_OBJECTS_ATTR)
    if members is None:
        return None
    return {obj for obj in members.values() if obj is not None}


def named_primitive(name):
    """Blender 中文界面的默认名，以及 Cube.001 这种带序号的名字。"""
    base = re.sub(r"\.\d+$", "", name).strip().lower()
    return next((primitive for primitive, _, exact in _PRIMITIVE_HINTS if base in exact), None)


def _topology_primitive(mesh):
    """严格按网格拓扑识别基本体，禁止仅靠对象名称伪造几何类型。"""
    v_count = len(mesh.vertices)
    face_counts = Counter(len(face.vertices) for face in mesh.polygons)
    if not face_counts:
        return None
    signature = PRIMITIVE_TOPOLOGY.get(v_count)
    if signature is not None:
        primitive, faces = signature
        if face_counts == faces:
            return primitive
    # 任意段数圆锥：n 个侧面三角形 + 1 个 n 边形底面（共 n+1 顶点，n >= 5）
    n_cone = v_count - 1
    if n_cone >= 5 and face_counts == Counter({3: n_cone, n_cone: 1}):
        return "cone"
    # 任意段数圆柱：n 个侧面四边形 + 2 个 n 边形端面（共 2n 顶点，n >= 5）
    if v_count >= 10 and v_count % 2 == 0:
        n_cyl = v_count // 2
        if face_counts == Counter({4: n_cyl, n_cyl: 2}):
            return "cylinder"
    # 棱角球（Icosphere 任意细分）：闭合全三角网格且满足欧拉公式 F = 2V - 4（V >= 12）
    if v_count >= 12 and set(face_counts.keys()) == {3} and face_counts[3] == 2 * v_count - 4:
        return "uv_sphere"
    # 自定义段数经纬球（UV Sphere）：仅含极点三角形与中间四边形，两极对称
    if set(face_counts.keys()) == {3, 4} and face_counts[3] >= 6 and face_counts[3] % 2 == 0:
        seg = face_counts[3] // 2
        if seg >= 3 and face_counts[4] % seg == 0:
            rings = face_counts[4] // seg + 2
            if v_count == seg * (rings - 1) + 2:
                return "uv_sphere"
    return None


def primitive_type(obj):
    try:
        from .still_life import ASSETS, ASSET_ATTR
    except ImportError:
        ASSETS, ASSET_ATTR = (), "sketch_asset"

    asset_id = obj.get(ASSET_ATTR)
    if isinstance(asset_id, str) and asset_id in ASSETS:
        return asset_id
    mesh = getattr(obj, "data", None)
    if mesh is not None:
        by_topology = _topology_primitive(mesh)
        if by_topology is not None:
            return by_topology
        return "unknown"
    by_name = named_primitive(obj.name)
    if by_name is not None:
        return by_name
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
    "material-display-paper",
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


_BASE_COLOR = ("Base Color",)
_MATERIAL_INPUTS = {
    "roughness": ("Roughness",),
    "metallic": ("Metallic",),
    "transmission": ("Transmission Weight", "Transmission"),
}


def _input(node, names):
    for name in names:
        if name in node.inputs:
            return node.inputs[name]
    return None


def primary_material_slot(obj):
    coverage = Counter()
    for face in obj.data.polygons:
        coverage[face.material_index] += face.area
    return max(coverage, key=coverage.get) if coverage else None


def _eval_float_socket(socket, depth=0):
    if socket is None or depth > 4:
        return None
    if not socket.is_linked:
        return float(socket.default_value)
    link = socket.links[0]
    node = link.from_node
    if node.type == "VALUE":
        return float(node.outputs[0].default_value)
    if node.type == "RGB":
        rgb = [float(node.outputs[0].default_value[c]) for c in range(3)]
        return max(rgb)
    if node.type == "MATH" and node.operation in ("ADD", "SUBTRACT", "MULTIPLY"):
        a = _eval_float_socket(node.inputs[0], depth + 1)
        b = _eval_float_socket(node.inputs[1], depth + 1)
        if a is None or b is None:
            return None
        val = a + b if node.operation == "ADD" else (a - b if node.operation == "SUBTRACT" else a * b)
        return max(0.0, min(1.0, val)) if getattr(node, "use_clamp", False) else val
    return None


def _eval_color_value(socket, depth=0):
    if socket is None or depth > 4:
        return None
    if not socket.is_linked:
        return max(float(socket.default_value[c]) for c in range(3))
    node = socket.links[0].from_node
    if node.type == "RGB":
        return max(float(node.outputs[0].default_value[c]) for c in range(3))
    if node.type == "VALUE":
        return float(node.outputs[0].default_value)
    if node.type in ("COMBINE_COLOR", "COMBRGB"):
        channels = [_eval_float_socket(node.inputs[i], depth + 1) for i in range(3)]
        return max(channels) if all(v is not None for v in channels) else None
    if node.type == "HUE_SAT":
        base = _eval_color_value(node.inputs.get("Color"), depth + 1)
        val_scale = _eval_float_socket(node.inputs.get("Value"), depth + 1)
        return base * val_scale if base is not None and val_scale is not None else None
    return None


def material_readback(obj, primary=False):
    """原理化材质的四个教学旋钮。支持多槽取主材质与常见静态节点求值，避免替代调法被误判无材质。"""
    used_slots = {face.material_index for face in obj.data.polygons}
    if primary or len(used_slots) > 1:
        slot = primary_material_slot(obj)
        if slot is None:
            return None
    elif len(used_slots) == 1:
        slot = next(iter(used_slots))
    else:
        return None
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
    color = _input(bsdf, _BASE_COLOR)
    inputs = {key: _input(bsdf, names) for key, names in _MATERIAL_INPUTS.items()}
    val = _eval_color_value(color)
    params = {key: _eval_float_socket(socket) for key, socket in inputs.items()}
    if val is None or any(v is None for v in params.values()):
        return None
    return {
        "value": round(max(0.0, min(1.0, val)), 4),
        **{key: round(max(0.0, min(1.0, v)), 4) for key, v in params.items()},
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
    faces = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(corners, [], faces)
    mesh.update()
    return mesh


def _cube_mesh(name, size):
    return _box_mesh(name, (size, size, size))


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
        # 薄壁杯有内腔；Eevee 的实体球近似会把整只杯渲染成反光实心柱。
        cup.active_material.thickness_mode = "SLAB"
        nodes = cup.active_material.node_tree
        output = next(n for n in nodes.nodes if n.type == "OUTPUT_MATERIAL" and n.is_active_output)
        if not output.inputs["Thickness"].is_linked:
            thickness = nodes.nodes.new("ShaderNodeValue")
            thickness.label = "杯壁折射光程"
            # 4 mm 的两层壁在杯口相切方向上的弦长约为 3.6 cm。
            thickness.outputs[0].default_value = 0.036
            thickness.location = (output.location.x - 190, output.location.y - 200)
            nodes.links.new(thickness.outputs[0], output.inputs["Thickness"])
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
    material.diffuse_color = base_color
    material.use_nodes = True
    bsdf = next(
        (node for node in material.node_tree.nodes if node.type == "BSDF_PRINCIPLED"),
        None,
    )
    if bsdf is not None:
        values = {"roughness": roughness, "metallic": metallic, "transmission": transmission}
        for names, value in (
            (_BASE_COLOR, tuple(base_color)),
            *((names, float(values[key])) for key, names in _MATERIAL_INPUTS.items()),
        ):
            socket = _input(bsdf, names)
            if socket is not None:
                socket.default_value = value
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
    obj = next((obj for obj in scene.objects if obj.get(ROLE_ATTR) == role), None)
    if obj is not None:
        obj.hide_set(False)
        obj.hide_render = False
        # 自动创建的默认名（如 Cylinder.001 / 圆柱）统一改成教材中文名，避免学生在大纲视图里找不到「陶罐」。
        if named_primitive(obj.name) is not None or primitive_from_name(obj.name) is not None:
            obj.name = name
    else:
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


def _find_student_primitive(scene, wanted):
    members = template_objects(scene)
    for obj in scene.objects:
        if obj.type != "MESH" or is_room_fixture(obj):
            continue
        if members is not None and obj in members:
            continue
        if primitive_type(obj) == wanted or primitive_from_name(obj.name) == wanted:
            return obj
    return None


def _composition_pair(scene):
    setup = json.loads(scene.get(SETUP_ATTR, "{}"))
    for item in setup.get("objects", []):
        role = item["role"]
        if role not in ("subject-cube", "subject-sphere"):
            continue
        if any(obj.get(ROLE_ATTR) == role for obj in scene.objects):
            continue
        existing = _find_student_primitive(scene, item["primitive"])
        if existing is not None:
            existing[ROLE_ATTR] = role
            continue
        dimensions = item["dimensions"]
        if role == "subject-cube":
            mesh = _box_mesh("展品方盒", dimensions)
            name = "展品方盒"
        else:
            mesh = _uv_sphere_mesh("石膏球", dimensions[0] / 2, segments=32)
            for face in mesh.polygons:
                face.use_smooth = True
            name = "石膏球体"
        obj = _spawn_subject(scene, name, role, mesh, item["location"])
        material = _make_principled_material(name, base_color=(0.76, 0.76, 0.76, 1), roughness=0.76)
        if role == "subject-cube":
            bevel = obj.modifiers.new("盒边微倒角", "BEVEL")
            bevel.width = 0.0012
            bevel.segments = 3
            bevel.harden_normals = True
            nodes, links = material.node_tree.nodes, material.node_tree.links
            axes = nodes.new("ShaderNodeSeparateXYZ")
            links.new(nodes.new("ShaderNodeTexCoord").outputs["Generated"], axes.inputs[0])
            seam = nodes.new("ShaderNodeValToRGB")
            seam.label = "盒盖细缝"
            seam.color_ramp.interpolation = "CONSTANT"
            seam.color_ramp.elements[0].color = (0.60, 0.60, 0.60, 1)
            seam.color_ramp.elements.new(0.83).color = (0.26, 0.26, 0.26, 1)
            seam.color_ramp.elements.new(0.843).color = (0.68, 0.68, 0.68, 1)
            seam.color_ramp.elements[-1].color = (0.68, 0.68, 0.68, 1)
            links.new(axes.outputs["Z"], seam.inputs[0])
            surface = next(node for node in nodes if node.type == "BSDF_PRINCIPLED")
            links.new(seam.outputs["Color"], surface.inputs["Base Color"])
        mesh.materials.append(material)
        obj["sketch_composition_preset"] = True


def ensure_requested_subjects(scene, lesson_id=None):
    """为预置静物练习准备当前关卡的可操作对象。"""
    if lesson_id == "composition-00-place":
        for obj in list(scene.objects):
            if obj.get("sketch_composition_preset"):
                bpy.data.objects.remove(obj, do_unlink=True)
        return
    if lesson_id in ("composition-01-how-big", "composition-02-where"):
        _composition_pair(scene)
        return

    if lesson_id in ("light-04-three-planes", "light-04-kinds", "light-06-real-source", "light-07-contrast"):
        from . import lighting
        lighting.prepare(scene, lesson_id)
        return

    # 结构第 4 关（用基本体概括静物）：确保台面上有带 asset-vase 角色的「参考花瓶」，让 group.fit 稳定有参照。
    if lesson_id == "structure-04-bull":
        from .still_life import ASSET_ATTR

        vase = next((obj for obj in scene.objects if obj.get(ROLE_ATTR) == "asset-vase"), None)
        position = (0.68, 0.14, 0.10)
        if vase is None:
            vase = _spawn_subject(
                scene,
                "参考花瓶",
                "asset-vase",
                _reference_vase_mesh,
                position,
                {
                    "base_color": (0.24, 0.24, 0.24, 1.0),
                    "roughness": 0.21,
                    "metallic": 0.0,
                    "transmission": 0.0,
                },
            )
            vase[ASSET_ATTR] = "asset-vase"
        # 留出前三步手作的正面轮廓，把两件对照都放在陶罐右侧。
        vase.location = position
        return

    if isinstance(lesson_id, str) and lesson_id.startswith("perspective-"):
        from .perspective_model import prepare_exercise

        prepare_exercise(scene, lesson_id)
        return

    if isinstance(lesson_id, str) and lesson_id.startswith("material-"):
        from .material_bench import prepare

        prepare(scene, lesson_id)
        return

    if isinstance(lesson_id, str) and lesson_id.startswith("space-"):
        from . import space_still_life
        space_still_life.prepare(scene, lesson_id)
        return

    requirements = _setup(scene).get("objects", [])
    if not isinstance(requirements, list):
        return
    wanted = next(
        (item for item in requirements if isinstance(item, dict) and item.get("role") == "subject-cube"),
        None,
    )
    if wanted is None or any(obj.get(ROLE_ATTR) == "subject-cube" for obj in scene.objects):
        return
    existing_cube = _find_student_primitive(scene, "cube")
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


def _setup(scene):
    raw = scene.get(SETUP_ATTR)
    if isinstance(raw, str) and raw:
        try:
            return json.loads(raw)
        except (TypeError, ValueError):
            pass
    return {}


def apply_isolate(scene):
    """单变量练习只留名单里的学生物体，其余学生件藏起来，不删。房间和灯不动。"""
    keep = _setup(scene).get("isolate")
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


def _world_bounds_center(bounds, fallback):
    if isinstance(bounds, dict) and "min" in bounds and "max" in bounds:
        return [(bounds["min"][axis] + bounds["max"][axis]) / 2.0 for axis in range(3)]
    return [float(value) for value in fallback]


def mesh_transform_readback(obj, location, rotation, scale):
    bounds = object_world_bounds(obj)
    # 当学生在编辑模式移动顶点或 Ctrl+A 应用位置后，原点与几何体中心分离；
    # 始终以世界包围盒中心作为有效位置，确保替代操作手法得到一致读数。
    center = _world_bounds_center(bounds, location)
    return {
        "location": [round(float(value), 9) for value in center],
        "rotationDeg": [round(math.degrees(value), 9) for value in rotation.to_euler("XYZ")],
        "dimensions": [round(value, 9) for value in object_dimensions(obj, scale)],
        "bounds": bounds,
        "renderVisible": not obj.hide_render and obj.visible_get(),
    }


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
    # 保留当前练习中已有的唯一角色，包括未列在 setup 里的自由创作静物。
    existing_roles = set()
    for obj in list(remaining):
        existing = obj.get(ROLE_ATTR)
        if (
            isinstance(existing, str)
            and existing not in by_role
            and existing not in RESERVED_ROLES
            and existing not in FIXTURE_ROLES
            and re.fullmatch(r"[a-z][a-z0-9-]{0,63}", existing)
            and existing not in existing_roles
        ):
            assigned[obj] = existing
            existing_roles.add(existing)
            remaining.remove(obj)

    for role in by_role:
        bound = bindings.get(role)
        if by_role[role].get("allowAssets") and (bound not in remaining or bound.get(ROLE_ATTR) != role):
            bound = next((obj for obj in remaining if obj.get(ROLE_ATTR) == role), None)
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
                    and (primitive_from_name(obj.name) == requirement["primitive"]
                         or requirement.get("allowEditedMesh"))
                )
            )
        ]
        # 替代手法兜底：若学生用了不同基本体/改名/自由建模但确实摆到了目标区域内，按可见性和空间接近度接纳。
        if not compatible and remaining:
            compatible = [obj for obj in remaining if not obj.hide_render and obj.visible_get()]
        if not compatible:
            continue
        tagged = [obj for obj in compatible if obj.get(ROLE_ATTR) == role]
        target = requirement["location"]
        wanted = requirement["primitive"]

        def rank(obj):
            # 名字或基本体对上的优先于未知形体，距离按几何中心算以兼容编辑模式移动与 Ctrl+A。
            exact = 0 if (candidates.get(obj) == wanted or primitive_from_name(obj.name) == wanted) else 1
            if requirement.get("allowAssets"):
                exact = 0
            center = _world_bounds_center(object_world_bounds(obj), obj.matrix_world.translation)
            return (exact, math.dist(center, target), obj.name)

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
            **mesh_transform_readback(obj, location, rotation, scale),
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
