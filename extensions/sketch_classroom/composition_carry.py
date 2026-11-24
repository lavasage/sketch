"""封存构图网格，并把静物接入下一份练习。"""

import json
import os
import traceback
from pathlib import Path

import bpy
from mathutils import Matrix, Vector

from . import roles, work_volume
from .student_objects import ROLE_ATTR, ROOM_OBJECTS_ATTR, object_dimensions

SOURCE_ATTR = "sketch_composition_source"
SHADOW_ROLES = {"subject-cube": "shape-cube", "subject-sphere": "shape-sphere"}


def save_checkpoint(path, snapshot):
    _save_checkpoint(path, snapshot, SHADOW_ROLES.keys())


def save_space_checkpoint(path, snapshot):
    _save_checkpoint(path, snapshot, {"front", "middle", "back"})


def _save_checkpoint(path, snapshot, required_roles):
    if not path or not required_roles <= {item["role"] for item in snapshot.get("added", [])}:
        return
    target = Path(path)
    staged = target.with_suffix(".tmp.blend")
    try:
        target.parent.mkdir(parents=True, exist_ok=True)
        result = bpy.ops.wm.save_as_mainfile(
            filepath=str(staged), copy=True, compress=True, relative_remap=True, check_existing=False,
        )
        if "FINISHED" in result:
            os.replace(staged, target)
    except (OSError, RuntimeError):
        traceback.print_exc()
    finally:
        try:
            staged.unlink(missing_ok=True)
        except OSError:
            pass


def apply_to_shadow(source):
    scene = bpy.context.scene
    if scene.get(SOURCE_ATTR) == source["sourceId"]:
        return False
    members = scene.get(ROOM_OBJECTS_ATTR)
    if not members or not all(members.get(role) for role in ("target-tile", "limit-line", *SHADOW_ROLES.values())):
        return False

    requested = source["objects"]
    try:
        with bpy.data.libraries.load(source["path"], link=False) as (available, imported):
            names = set(available.objects)
            if not all(item["name"] in names for item in requested):
                return False
            imported.objects = [item["name"] for item in requested]
    except (OSError, RuntimeError):
        return False
    subjects = {}
    for item, obj in zip(requested, imported.objects):
        if obj is not None and obj.type == "MESH":
            scene.collection.objects.link(obj)
            role = SHADOW_ROLES.get(item["role"])
            if role:
                subjects[role] = obj

    bpy.context.view_layer.update()
    volume = work_volume.read(scene)
    depsgraph = bpy.context.evaluated_depsgraph_get()
    if len(subjects) != 2 or not all(
        obj and obj.type == "MESH" and _matches_checkpoint(obj, item)
        and (volume is None or work_volume.fits(obj, volume, depsgraph))
        for obj, item in zip(imported.objects, requested)
    ):
        for obj in imported.objects:
            if obj:
                bpy.data.objects.remove(obj, do_unlink=True)
        return False

    old_cube = members["shape-cube"]
    plaster = old_cube.data.materials[0]
    _unit_box(subjects["shape-cube"])
    bpy.context.view_layer.update()
    offset = subjects["shape-cube"].matrix_world.translation - old_cube.matrix_world.translation
    offset.z = 0
    updated = dict(members.items())
    for role, obj in subjects.items():
        old = updated[role]
        if not obj.data.materials:
            obj.data.materials.append(plaster)
        obj[ROLE_ATTR] = role
        updated[role] = obj
        bpy.data.objects.remove(old, do_unlink=True)
    for index, obj in enumerate(imported.objects):
        if obj is not None and obj.type == "MESH" and obj not in subjects.values():
            if ROLE_ATTR in obj:
                del obj[ROLE_ATTR]
            if not obj.data.materials:
                obj.data.materials.append(plaster)
            updated[f"carried-{index}"] = obj

    for role in ("target-tile", "limit-line", "key-light", "camera-main"):
        updated[role].location += offset
    guard = json.loads(scene[roles.GUARD_ATTR])
    for rule in guard["operable"]:
        if rule["role"] == "key-light":
            for index, axis in enumerate("xy"):
                rule["bounds"][axis] = [value + offset[index] for value in rule["bounds"][axis]]
    scene[roles.GUARD_ATTR] = json.dumps(guard)
    scene[ROOM_OBJECTS_ATTR] = updated
    scene[SOURCE_ATTR] = source["sourceId"]
    scene[roles.SHADOW_OFFSET_ATTR] = list(offset)
    return True


def _matches_checkpoint(obj, item):
    location, _rotation, scale = obj.matrix_world.decompose()
    dimensions = object_dimensions(obj, scale)
    return (location - Vector(item["location"])).length < 1e-4 and (
        Vector(dimensions) - Vector(item["dimensions"])
    ).length < 1e-4


def _unit_box(obj):
    """把局部包围盒化到 ±1，保持每一个世界空间顶点。旧投影判分用这个单位盒。"""
    corners = tuple(obj.bound_box)
    low = Vector(min(point[axis] for point in corners) for axis in range(3))
    high = Vector(max(point[axis] for point in corners) for axis in range(3))
    half = (high - low) / 2
    if min(half) <= 0:
        return
    basis = Matrix.Translation((high + low) / 2) @ Matrix.Diagonal((*half, 1))
    world = obj.matrix_world.copy()
    obj.data = obj.data.copy()
    obj.data.transform(basis.inverted(), shape_keys=True)
    obj.matrix_world = world @ basis
