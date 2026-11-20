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


def template_objects(scene):
    members = scene.get(ROOM_OBJECTS_ATTR)
    if members is None:
        return None
    return {obj for obj in members.values() if obj is not None}


def primitive_type(obj):
    if obj.mode == "EDIT":
        obj.update_from_editmode()
    from .still_life import ASSETS, ASSET_ATTR

    asset_id = obj.get(ASSET_ATTR)
    if isinstance(asset_id, str) and asset_id in ASSETS:
        return asset_id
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


def added_objects(scene, members):
    from .mesh_analysis import mesh_readback

    candidates = {
        obj: primitive_type(obj)
        for obj in sorted(scene.objects, key=lambda item: item.name)
        if obj.type == "MESH" and obj not in members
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
    reserved = set(assigned.values())
    for role, requirement in by_role.items():
        if role in reserved:
            continue
        compatible = [
            obj for obj, primitive in candidates.items()
            if obj in remaining and primitive == requirement["primitive"] and primitive != "unknown"
        ]
        if not compatible:
            continue
        tagged = [obj for obj in compatible if obj.get(ROLE_ATTR) == role]
        target = requirement["location"]
        bound = min(tagged or compatible, key=lambda obj: (
            math.dist(obj.matrix_world.translation, target), obj.name
        ))
        assigned[bound] = role
        remaining.remove(bound)

    for obj in candidates:
        role = assigned.get(obj)
        if role is not None and obj.get(ROLE_ATTR) != role:
            obj[ROLE_ATTR] = role
        elif role is None and ROLE_ATTR in obj:
            del obj[ROLE_ATTR]
    updated_bindings = {role: obj for obj, role in assigned.items()}
    if dict(bindings.items()) != updated_bindings:
        scene[BINDINGS_ATTR] = updated_bindings

    result = []
    for obj, primitive in candidates.items():
        location, rotation, scale = obj.matrix_world.decompose()
        result.append({
            "name": obj.name,
            "primitive": primitive,
            "role": assigned.get(obj),
            "location": [round(float(value), 9) for value in location],
            "rotationDeg": [round(math.degrees(value), 9) for value in rotation.to_euler("XYZ")],
            "dimensions": [round(value, 9) for value in object_dimensions(obj, scale)],
            "mesh": mesh_readback(obj, scale),
        })
    return result
