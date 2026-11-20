"""真实 Blender 视口短录屏：走位、取景、移主光三段。

在**可见窗口**里跑（`render.opengl` 只在真窗口里有上下文）：

    blender <scene.blend> --python record-viewport.py -- --mode orbit --out <dir>
    blender <scene.blend> --python record-viewport.py -- --mode framing --out <dir>
    blender <scene.blend> --python record-viewport.py -- --mode light --out <dir>

只写 PNG 帧序列，编码交给 ffmpeg（无声、循环、≤ 6 秒）。

- orbit：绕静物走位，视口方位角 −42° → +42°，俯角与距离不变（「走进画室」该练的事）。
- framing：相机视图里只改焦距 24 → 57 mm（「构图」该练的事），机位不动。
- light：相机视图里只把主光沿 Y 从起点移到解出位置（「明暗」第一关）。
"""

import math
import os
import sys

import bpy
from mathutils import Euler, Vector

ARGS = sys.argv[sys.argv.index("--") + 1 :]
parsed = {"mode": "orbit", "out": ".", "frames": "96", "fps": "24", "width": "1200", "height": "675"}
index = 0
while index < len(ARGS):
    parsed[ARGS[index].lstrip("-")] = ARGS[index + 1]
    index += 2

MODE = parsed["mode"]
OUT = os.path.abspath(parsed["out"])
FRAMES = int(parsed["frames"])
WIDTH = int(parsed["width"])
HEIGHT = int(parsed["height"])


def view3d():
    for window in bpy.context.window_manager.windows:
        for area in window.screen.areas:
            if area.type != "VIEW_3D":
                continue
            region = next((item for item in area.regions if item.type == "WINDOW"), None)
            if region is not None:
                return window, area, region
    raise SystemExit("没有 3D 视口")


def setup():
    scene = bpy.context.scene
    scene.render.resolution_x = WIDTH
    scene.render.resolution_y = HEIGHT
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"
    scene.render.fps = int(parsed["fps"])
    scene.frame_start = 1
    scene.frame_end = FRAMES
    scene.render.film_transparent = False
    os.makedirs(OUT, exist_ok=True)
    return scene


def role(name):
    for obj in bpy.context.scene.objects:
        if obj.get("sketch_role") == name:
            return obj
    raise SystemExit("场景里没有 %s" % name)


STILL_TARGET = Vector((0.0, 1.0, 0.9))


def orbit_state(angle_deg, elevation_deg=18.0, distance=9.6):
    """视口方位角 → 四元数。俯角固定，距离固定，只绕竖轴转。"""
    angle = math.radians(angle_deg)
    elevation = math.radians(elevation_deg)
    offset = Vector(
        (
            math.sin(angle) * math.cos(elevation),
            -math.cos(angle) * math.cos(elevation),
            math.sin(elevation),
        )
    )
    location = STILL_TARGET + offset * distance
    rotation = (STILL_TARGET - location).to_track_quat("-Z", "Y")
    return location, rotation


def main():
    scene = setup()
    window, area, region = view3d()
    space = area.spaces.active
    space.region_3d.view_perspective = "PERSP"
    # 学生默认看到的就是这个视口：实体着色 + 材质颜色 + 阴影，形状比材质预览清楚。
    space.shading.type = "SOLID"
    space.shading.light = "STUDIO"
    space.shading.color_type = "MATERIAL"
    space.shading.show_shadows = True
    space.shading.show_cavity = True
    space.overlay.show_overlays = False
    if MODE == "light":
        # 「移主光」必须看得见光：实体着色不接场景灯，改成渲染着色走 EEVEE。
        space.shading.type = "RENDERED"
    camera = role("camera-main")

    if MODE == "orbit":
        key = role("key-light")
        key_original = list(key.location)
    elif MODE == "framing":
        lens_original = camera.data.lens
    elif MODE == "light":
        key = role("key-light")
        key_original = list(key.location)
    else:
        raise SystemExit("未知 mode：%s" % MODE)

    for frame in range(1, FRAMES + 1):
        t = (frame - 1) / float(max(1, FRAMES - 1))
        scene.frame_set(frame)
        if MODE == "orbit":
            angle = -42.0 + 84.0 * t
            location, rotation = orbit_state(angle)
            region_3d = space.region_3d
            region_3d.view_location = STILL_TARGET
            region_3d.view_distance = 9.6
            region_3d.view_rotation = rotation
            region_3d.update()
            bpy.context.view_layer.update()
            with bpy.context.temp_override(window=window, area=area, region=region):
                scene.render.filepath = os.path.join(OUT, "frame-%04d" % frame)
                bpy.ops.render.opengl(write_still=True, view_context=True)
        elif MODE == "framing":
            # 相机视图：只动焦距，机位不动。
            camera.data.lens = 24.0 + (57.0 - 24.0) * t
            space.region_3d.view_perspective = "CAMERA"
            bpy.context.view_layer.update()
            scene.render.filepath = os.path.join(OUT, "frame-%04d" % frame)
            bpy.ops.render.opengl(write_still=True, view_context=True)
        else:
            position = list(key_original)
            position[1] = key_original[1] + (3.3 - (-3.2)) * t
            key.location = position
            space.region_3d.view_perspective = "CAMERA"
            bpy.context.view_layer.update()
            scene.render.filepath = os.path.join(OUT, "frame-%04d" % frame)
            bpy.ops.render.opengl(write_still=True, view_context=True)
        if frame % 24 == 0:
            print("FRAME %d/%d" % (frame, FRAMES), flush=True)

    # 还原，别把改动留给下一次
    if MODE == "light":
        key.location = key_original
    elif MODE == "framing":
        camera.data.lens = lens_original
    print("FRAMES_DONE %d" % FRAMES, flush=True)
    bpy.ops.wm.quit_blender()


main()
