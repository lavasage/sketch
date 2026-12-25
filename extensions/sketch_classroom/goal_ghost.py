"""画室摆放的半透明目标轮廓。只画视口辅助线，不向场景添加物体。"""

import math

import bpy
from mathutils import Vector
from contextlib import contextmanager

from . import work_volume
from .classroom_view import redraw
from .overlay_draw import draw_batch, uniform_color

_handler = None
_scene = None
_bounds = ()
_hidden = False
LAMP_LESSON = "structure-01-lamp-frame"
_guide_lines = ()
_guide_visible = False
_lesson = None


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


def _primitive_edges(primitive, dimensions):
    for segment in segments(primitive):
        yield [Vector([value * size for value, size in zip(point, dimensions)])
               for point in segment]


def _profile_edges(dimensions, profile):
    width, depth, height = dimensions
    directions = [(math.cos(angle), math.sin(angle))
                  for angle in (math.tau * i / 32 for i in range(32))]
    rings = [
        [Vector((width * radius * x / 2, depth * radius * y / 2,
                 height * (index / (len(profile) - 1) - .5))) for x, y in directions]
        for index, radius in enumerate(profile)
    ]
    for ring in rings:
        yield from zip(ring, ring[1:] + ring[:1])
    for lower, upper in zip(rings, rings[1:]):
        yield from zip(lower[::8], upper[::8])


def _lamp_edges(primitive, dimensions):
    if primitive == "cube":
        yield from _primitive_edges(primitive, dimensions)
        return
    width, depth, height = dimensions
    lower = [
        Vector((width / 2 * math.cos(angle), depth / 2 * math.sin(angle), -height / 2))
        for angle in (math.tau * i / 32 for i in range(32))
    ]
    yield from zip(lower, lower[1:] + lower[:1])
    if primitive == "cone":
        apex = Vector((0, 0, height / 2))
        yield from ((point, apex) for point in lower[::4])
    else:
        upper = [point + Vector((0, 0, height)) for point in lower]
        yield from zip(upper, upper[1:] + upper[:1])
        yield from zip(lower[::4], upper[::4])


def lamp_lines(volume, guide):
    """Convert a lesson's table-space guide into pairs of world-space dash vertices."""
    if not volume or not isinstance(guide, dict):
        return ()
    targets = guide.get("objects")
    radius = guide.get("radius")
    if not isinstance(targets, list) or not isinstance(radius, (int, float)) or not 0 < radius < 1:
        return ()
    vertices = []
    origin = _table_origin(volume)
    for target in targets:
        position = origin + Vector(target["location"])
        primitive = target["primitive"]
        if primitive not in ("cube", "cylinder", "cone"):
            continue
        _append_dashes(vertices, _lamp_edges(primitive, target["dimensions"]), position)
        if target["role"] == "lamp-base":
            _append_ring(vertices, position, origin.z + .001, radius)
    return tuple(vertices)


def _table_origin(volume):
    low, high = volume["min"], volume["max"]
    return Vector(((low[0] + high[0]) / 2, (low[1] + high[1]) / 2, low[2]))


def _append_dashes(vertices, edges, origin):
    for start, end in edges:
        count = max(1, math.ceil((end - start).length / .014))
        for index in range(count):
            vertices.extend(origin + start.lerp(end, (index + t) / count) for t in (0, .62))


def _append_ring(vertices, center, z, radius):
    for index in range(36):
        for t in (0, .62):
            angle = math.tau * (index + t) / 36
            vertices.append(Vector((center.x + radius * math.cos(angle),
                                    center.y + radius * math.sin(angle), z)))


def guide_lines(volume, guide):
    if not volume or not isinstance(guide, dict):
        return ()
    kind = guide["kind"]
    if kind == "lamp":
        return lamp_lines(volume, guide)
    origin = _table_origin(volume)
    vertices = []
    for target in guide["objects"]:
        position = origin + Vector(target["location"])
        if kind in ("placement", "structure"):
            primitive, dimensions = target["primitive"], target["dimensions"]
            profile = target.get("profile")
            if profile:
                edges = _profile_edges(dimensions, profile)
            elif primitive in ("cylinder", "cone"):
                edges = _lamp_edges(primitive, dimensions)
            else:
                edges = _primitive_edges(primitive, dimensions)
            _append_dashes(vertices, edges, position)
            if target.get("radius"):
                _append_ring(vertices, position, origin.z + .001, target["radius"])
        elif kind == "layers":
            width, depth = target["region"]
            corners = [Vector((x * width / 2, y * depth / 2, .001))
                       for x, y in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
            _append_dashes(vertices, zip(corners, corners[1:] + corners[:1]), position)
    return tuple(vertices)


def has_guide(scene, lesson=None):
    return bool(_guide_lines and scene and scene.as_pointer() == _scene
                and (lesson is None or lesson == _lesson))


def guide_visible(scene):
    return has_guide(scene) and _guide_visible


def set_guide_visible(scene, visible):
    global _guide_visible
    if has_guide(scene) and visible != _guide_visible:
        _guide_visible = visible
        redraw()


def show_guide(scene, lesson, guide):
    global _scene, _lesson, _guide_lines, _guide_visible
    if _scene is not None and _scene != scene.as_pointer():
        clear()
    try:
        _guide_lines = guide_lines(work_volume.read(scene), guide)
    except (AttributeError, KeyError, TypeError, ValueError, OverflowError):
        _guide_lines = ()
    if _guide_lines:
        _scene, _lesson, _guide_visible = scene.as_pointer(), lesson, True
        _watch()


def _watch():
    global _handler
    if not bpy.app.background and _handler is None:
        _handler = bpy.types.SpaceView3D.draw_handler_add(draw, (), "WINDOW", "POST_VIEW")
    redraw()


def draw():
    try:
        scene = getattr(bpy.context, "scene", None)
        if _hidden or scene is None or scene.as_pointer() != _scene:
            return
        guide_on = guide_visible(scene)
        if not (_bounds or guide_on):
            return
        with uniform_color("LESS_EQUAL", initial_width=2.0) as shader:
            shader.bind()
            if _bounds:
                draw_batch(shader, (0.48, 0.75, 0.86, 0.25), "LINES", _bounds)
            if guide_on:
                draw_batch(shader, (0.38, 0.38, 0.37, 0.67), "LINES", _guide_lines)
    except Exception:
        pass


def clear():
    global _handler, _scene, _lesson, _bounds, _guide_lines, _guide_visible
    if _handler is not None:
        bpy.types.SpaceView3D.draw_handler_remove(_handler, "WINDOW")
    _handler, _scene, _lesson, _bounds = None, None, None, ()
    _guide_lines, _guide_visible = (), False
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
    global _scene, _bounds
    if bpy.app.background or scene.get("sketch_lesson_id") == "space-01-layers":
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
    _watch()
