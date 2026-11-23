"""读回学生添加的网格，并把关卡角色稳定地绑定到对象。"""

import json
import math
import re
from collections import Counter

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


def is_room_fixture(obj):
    """灯座、桌面、衬布这些建场时就有角色，不能来抢学生新加的立方体。"""
    role = obj.get(ROLE_ATTR)
    return isinstance(role, str) and not role.startswith("subject-")


def added_objects(scene, included, excluded):
    from .mesh_analysis import mesh_readback

    candidates = {
        obj: primitive_type(obj) for obj in included if not is_room_fixture(obj)
    }
    bindings = scene.get(BINDINGS_ATTR, {})
    requirements = json.loads(scene.get(SETUP_ATTR, "{}")).get("objects", [])
    remaining = set(candidates)
    assigned = {}
    by_role = {}
    for requirement in requirements:
        role = requirement["role"]
        if role in RESERVED_ROLES or role in by_role or not re.fullmatch(r"[a-z][a-z0-9-]{0,63}", role):
            continue
        by_role[role] = requirement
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
            return (named, math.dist(obj.matrix_world.translation, target), obj.name)

        bound = min(tagged or compatible, key=rank)
        assigned[bound] = role
        remaining.remove(bound)

    for obj in candidates:
        role = assigned.get(obj)
        if role is not None and obj.get(ROLE_ATTR) != role:
            obj[ROLE_ATTR] = role
        elif role is None and ROLE_ATTR in obj:
            del obj[ROLE_ATTR]
    updated_bindings = {**preserved, **{role: obj for obj, role in assigned.items()}}
    if dict(bindings.items()) != updated_bindings:
        scene[BINDINGS_ATTR] = updated_bindings

    result = []
    for obj, primitive in candidates.items():
        location, rotation, scale = obj.matrix_world.decompose()
        parent = obj.parent
        result.append({
            "name": obj.name,
            "primitive": primitive,
            "role": assigned.get(obj),
            "parent": assigned.get(parent) if parent is not None else None,
            "location": [round(float(value), 9) for value in location],
            "rotationDeg": [round(math.degrees(value), 9) for value in rotation.to_euler("XYZ")],
            "dimensions": [round(value, 9) for value in object_dimensions(obj, scale)],
            "mesh": mesh_readback(obj, scale),
        })
    return result
