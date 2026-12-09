"""Shared drawing primitives for the classroom viewport overlays."""

from contextlib import contextmanager

import gpu
from gpu_extras.batch import batch_for_shader


@contextmanager
def uniform_color(depth_test=None, initial_width=None):
    gpu.state.blend_set("ALPHA")
    if depth_test is not None:
        gpu.state.depth_test_set(depth_test)
    if initial_width is not None:
        gpu.state.line_width_set(initial_width)
    try:
        yield gpu.shader.from_builtin("UNIFORM_COLOR")
    finally:
        if depth_test is not None:
            gpu.state.line_width_set(1.0)
            gpu.state.depth_test_set("NONE")
        gpu.state.blend_set("NONE")


def draw_batch(shader, color, primitive, coords):
    shader.uniform_float("color", color)
    batch_for_shader(shader, primitive, {"pos": coords}).draw(shader)


def draw_lines(shader, color, width, coords):
    if coords:
        gpu.state.line_width_set(float(width))
        draw_batch(shader, color, "LINES", coords)
