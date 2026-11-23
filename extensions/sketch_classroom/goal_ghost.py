"""画室摆放的半透明目标轮廓。只画视口辅助线，不向场景添加物体。"""

import json
import math

import bpy
import gpu
from gpu_extras.batch import batch_for_shader
from mathutils import Euler, Vector
from contextlib import contextmanager

from . import work_volume
from .student_objects import SETUP_ATTR

_handler = None
_scene = None
_roles = ()
_guides = ()
_bounds = ()
_hidden = False


def segments(primitive):
    if primitive == "cube":
        corners = [(x, y, z) for x in (-0.5, 0.5) for y in (-0.5, 0.5) for z in (-0.5, 0.5)]
        for index, corner in enumerate(corners):
            for other in corners[index + 1:]:
                if sum(a != b for a, b in zip(corner, other)) == 1:
                    yield corner, other
    elif primitive == "uv_sphere":
        for axis in range(3):
            ring = []
            for index in range(32):
                angle = math.tau * index / 32
                point = [0, 0, 0]
                point[(axis + 1) % 3] = 0.5 * math.cos(angle)
                point[(axis + 2) % 3] = 0.5 * math.sin(angle)
                ring.append(tuple(point))
            yield from zip(ring, ring[1:] + ring[:1])


def outline(target):
    profile = target.get("profile")
    if not profile:
        dimensions = target["dimensions"]
        for segment in segments(target["primitive"]):
            yield [Vector([value * size for value, size in zip(point, dimensions)])
                   for point in segment]
        return
    height = target["dimensions"][2]
    rings = []
    for index, radius in enumerate(profile):
        z = (index / (len(profile) - 1) - 0.5) * height
        rings.append([
            Vector((radius * math.cos(i * math.tau / 32),
                    radius * math.sin(i * math.tau / 32), z))
            for i in range(32)
        ])
    for index in (0, len(rings) // 2, len(rings) - 1):
        ring = rings[index]
        yield from zip(ring, ring[1:] + ring[:1])
    for lower, upper in zip(rings, rings[1:]):
        for index in range(0, 32, 4):
            yield lower[index], upper[index]


def draw():
    scene = bpy.context.scene
    if _hidden or scene is None or scene.as_pointer() != _scene or not (_guides or _bounds):
        return
    gpu.state.blend_set("ALPHA")
    gpu.state.depth_test_set("LESS_EQUAL")
    gpu.state.line_width_set(2.0)
    try:
        shader = gpu.shader.from_builtin("UNIFORM_COLOR")
        shader.bind()
        if _bounds:
            shader.uniform_float("color", (0.48, 0.75, 0.86, 0.25))
            batch_for_shader(shader, "LINES", {"pos": _bounds}).draw(shader)
        for coords, matched in _guides:
            shader.uniform_float("color", (0.30, 0.86, 0.42, 0.72) if matched else (0.22, 0.60, 1.0, 0.64))
            batch_for_shader(shader, "LINES", {"pos": coords}).draw(shader)
    finally:
        gpu.state.line_width_set(1.0)
        gpu.state.depth_test_set("NONE")
        gpu.state.blend_set("NONE")


def redraw():
    if bpy.context.window_manager is None:
        return
    for window in bpy.context.window_manager.windows:
        if window.screen is not None:
            for area in window.screen.areas:
                if area.type == "VIEW_3D":
                    area.tag_redraw()


def clear():
    global _handler, _scene, _roles, _guides, _bounds
    if _handler is not None:
        bpy.types.SpaceView3D.draw_handler_remove(_handler, "WINDOW")
    _handler, _scene, _roles, _guides, _bounds = None, None, (), (), ()
    redraw()


@contextmanager
def hide_during_capture():
    global _hidden
    before = _hidden
    _hidden = True
    try:
        yield
    finally:
        _hidden = before


def show_volume(scene):
    global _handler, _scene, _bounds
    if bpy.app.background:
        return
    volume = work_volume.read(scene)
    if not volume or not volume.get("showBounds"):
        return
    if _scene is not None and _scene != scene.as_pointer():
        clear()
    _scene = scene.as_pointer()
    _bounds = [
        tuple(lo + (coordinate + 0.5) * (hi - lo)
              for coordinate, lo, hi in zip(point, volume["min"], volume["max"]))
        for segment in segments("cube") for point in segment
    ]
    if _handler is None:
        _handler = bpy.types.SpaceView3D.draw_handler_add(draw, (), "WINDOW", "POST_VIEW")
    redraw()


def refresh(scene, snapshot, request=None):
    global _handler, _scene, _roles, _guides
    if bpy.app.background:
        return
    if request is not None:
        _roles = tuple(request.get("roles") or ())
        _scene = scene.as_pointer()
        # 显式空列表是「关掉轮廓」。只清空角色、留下旧的绘制回调，取消勾选后轮廓还在。
        if not _roles:
            clear()
            return
    if _scene != scene.as_pointer() or not _roles:
        return
    targets = json.loads(scene.get(SETUP_ATTR, "{}")).get("objects", [])
    actual = {item["role"]: item for item in snapshot.get("added", [])}
    guides = []
    for target in targets:
        role = target["role"]
        if role not in _roles:
            continue
        location = Vector(target["location"])
        rotation = Euler([math.radians(angle) for angle in target.get("rotationDeg", [0, 0, 0])])
        matrix = rotation.to_matrix()
        coords = [
            location + matrix @ point
            for edge in outline(target)
            for point in edge
        ]
        if not coords:
            continue
        item = actual.get(role)
        matched = item is not None and item["primitive"] == target["primitive"] and all(
            all(abs(a - b) <= target.get("tolerance", {}).get(field, 0.05)
                for a, b in zip(item[field], target[field]))
            for field in ("location", "dimensions")
        )
        guides.append((coords, matched))
    _guides = tuple(guides)
    if _guides and _handler is None:
        _handler = bpy.types.SpaceView3D.draw_handler_add(draw, (), "WINDOW", "POST_VIEW")
    redraw()
