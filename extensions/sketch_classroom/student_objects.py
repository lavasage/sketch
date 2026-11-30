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
        "柱体": "cylinder",
        "圆柱": "cylinder",
        "圆柱体": "cylinder",
        "cone": "cone",
        "锥体": "cone",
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


def primary_material_slot(obj):
    coverage = Counter()
    for face in obj.data.polygons:
        coverage[face.material_index] += face.area
    return max(coverage, key=coverage.get) if coverage else None


def material_readback(obj, primary=False):
    """原理化材质的四个教学旋钮。没有节点材质时不报，避免把缺省当成石膏。"""
    if primary:
        # 结业创作允许书脊、果梗等单独配色，按占表面积最多的材质读回。
        slot = primary_material_slot(obj)
        if slot is None:
            return None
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
    faces = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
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
    """缺承接静物时自动补齐可判分的练习物体。学生自建关（perspective-00-box / composition-00-place）不预填。"""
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

        vase = next(
            (
                obj
                for obj in scene.objects
                if obj.get(ROLE_ATTR) == "asset-vase"
            ),
            None,
        )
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

    # 透视观察关（perspective-01-face 等）：既无承接方盒也无学生新建方盒时，自动在台面中央补一个 0.24×0.16×0.14 参考方盒。
    if isinstance(lesson_id, str) and lesson_id.startswith("perspective-"):
        from .perspective_model import dress_box, prepare_table

        prepare_table(scene, lesson_id)
        if lesson_id == "perspective-00-box":
            return
        subject = next((obj for obj in scene.objects if obj.get(ROLE_ATTR) == "subject-cube"), None)
        if subject is None:
            subject = _find_student_primitive(scene, "cube")
        if subject is None:
            subject = _spawn_subject(scene, "练习方盒", "subject-cube",
                                     lambda: _box_mesh("练习方盒", (0.24, 0.16, 0.14)), (0, 0, 0.07))
            if lesson_id in ("perspective-03-pitch", "perspective-04-ortho"):
                subject.rotation_euler.z = math.radians(45)
        subject[ROLE_ATTR] = "subject-cube"
        dress_box(subject)
        return

    if isinstance(lesson_id, str) and lesson_id.startswith("material-"):
        from .material_bench import prepare

        prepare(scene, lesson_id)
        return

    if isinstance(lesson_id, str) and lesson_id.startswith("space-"):
        from . import space_still_life
        space_still_life.prepare(scene, lesson_id)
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
    model_lesson = str(scene.get("sketch_lesson_id", "")).startswith("perspective-")
    source_cube = scene.get("sketch_model_source_cube")
    if model_lesson and source_cube in candidates:
        another_box = any(obj != source_cube and kind == "cube" for obj, kind in candidates.items())
        if another_box or (source_cube.hide_render and scene.get("sketch_lesson_id") != "perspective-00-box"):
            # Later perspective cards never promote the parked original if the student deletes their model.
            candidates.pop(source_cube)
            if source_cube.get(ROLE_ATTR) == "subject-cube":
                del source_cube[ROLE_ATTR]
            if not source_cube.hide_render:
                source_cube.hide_set(True)
                source_cube.hide_render = True
        elif source_cube.hide_render:
            source_cube.hide_set(False)
            source_cube.hide_render = False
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
        if role == "subject-cube" and model_lesson:
            from .perspective_model import dress_box
            dress_box(obj)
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
