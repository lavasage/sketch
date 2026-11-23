"""检查与「拍一张」时出一张「我的画面」。

从练习相机做一次 OpenGL 视口渲染，转成灰度 1200 像素宽，写到连接器指定的路径。
三条硬要求写在代码里：

1. 保留学生的视角、着色与选择。明暗检查临时使用相机视图和真实场景灯光；
2. 不动场景设置——渲染分辨率、格式、输出路径用完即还原；「拍一张」还要临时借
   场景相机摆到学生这一眼的位置，出完立刻把机位、焦距与传感器还原；
3. 出不了图不能挡住判分——任何异常都退化成 `None`，回执照常发。
"""

import os
import time
import traceback

import bpy
import numpy
from mathutils import Quaternion, Vector

from .roles import UNIT_ATTR

# 网页「比」这一步的并排图按 1200 宽排版，再大也只是浪费本机磁盘。
TARGET_WIDTH = 1200
# 亮度权重用 Rec.601：素描课看图只看明度，不用管色彩管理那套。
LUMA = (0.299, 0.587, 0.114)
# Blender 相机的传感器宽度默认 36 mm；视口焦距也是按这个口径给的。
SENSOR_WIDTH = 36.0


def _camera(scene):
    return scene.camera


def _settings(scene):
    render = scene.render
    image = render.image_settings
    return {
        "resolution_x": render.resolution_x,
        "resolution_y": render.resolution_y,
        "resolution_percentage": render.resolution_percentage,
        "filepath": render.filepath,
        "file_format": image.file_format,
        "color_mode": image.color_mode,
    }


def _restore(scene, saved):
    render = scene.render
    image = render.image_settings
    render.resolution_x = saved["resolution_x"]
    render.resolution_y = saved["resolution_y"]
    render.resolution_percentage = saved["resolution_percentage"]
    render.filepath = saved["filepath"]
    image.file_format = saved["file_format"]
    image.color_mode = saved["color_mode"]


def _to_grayscale(source, destination):
    """把渲染出的彩色图转成灰度另存，返回 (宽, 高)。

    `Render Result` 的像素在 4.5 里读不稳，所以先落盘再读回来，多花一次 IO
    换一个各版本都成立的做法。
    """
    image = bpy.data.images.load(source, check_existing=False)
    try:
        width, height = image.size
        buffer = numpy.empty(width * height * 4, dtype=numpy.float32)
        image.pixels.foreach_get(buffer)
        pixels = buffer.reshape(-1, 4)
        gray = pixels[:, :3] @ numpy.array(LUMA, dtype=numpy.float32)
        pixels[:, 0] = gray
        pixels[:, 1] = gray
        pixels[:, 2] = gray
        pixels[:, 3] = 1.0
        image.pixels.foreach_set(buffer)
        image.file_format = "PNG"
        image.filepath_raw = destination
        image.save()
        return width, height
    finally:
        bpy.data.images.remove(image)


def _render_gray(scene, path, width, aspect, view_context=False):
    """按给定画幅渲染一张灰度图到 path，返回回执字段；出不了图返回 None。

    只碰渲染设置，不碰相机；相机与渲染设置的还原由调用方负责。
    """
    start = time.perf_counter()
    render = scene.render
    directory = os.path.dirname(path)
    temp = os.path.join(directory, "_raw.png")
    try:
        os.makedirs(directory, exist_ok=True)
        render.resolution_x = max(1, int(width))
        render.resolution_y = max(1, int(round(width * aspect)))
        render.resolution_percentage = 100
        render.filepath = temp
        render.image_settings.file_format = "PNG"
        render.image_settings.color_mode = "RGB"
        bpy.context.view_layer.update()
        result = bpy.ops.render.opengl(
            write_still=True, view_context=view_context, animation=False
        )
        if "FINISHED" not in result or not os.path.exists(temp):
            return None
        real_width, real_height = _to_grayscale(temp, path)
        return {
            "path": path,
            "width": int(real_width),
            "height": int(real_height),
            "bytes": os.path.getsize(path),
            "captureMs": round((time.perf_counter() - start) * 1000, 1),
        }
    except Exception:  # 出图失败不该让「检查」或「拍一张」整体失败
        traceback.print_exc()
        return None
    finally:
        try:
            if os.path.exists(temp):
                os.remove(temp)
        except OSError:
            pass


def capture(path, width=TARGET_WIDTH, preview_only=False):
    """从场景相机出一张灰度图（「检查」用），画幅取当前渲染设置。"""
    if not isinstance(path, str) or not path:
        return None
    scene = getattr(bpy.context, "scene", None)
    if scene is None or _camera(scene) is None:
        return None
    saved = _settings(scene)
    try:
        aspect = saved["resolution_y"] / max(1, saved["resolution_x"])
        if preview_only or scene.get(UNIT_ATTR) in ("studio", "composition"):
            return _render_gray(scene, path, width, aspect)
        return _capture_lit_camera(scene, path, width, aspect)
    except Exception:
        traceback.print_exc()
        return None
    finally:
        _restore(scene, saved)


def _capture_lit_camera(scene, path, width, aspect):
    """从真实灯光下的相机视图出图。没有可用视口时交回缺图，成绩仍有效。"""
    for window in bpy.context.window_manager.windows:
        if window.scene != scene:
            continue
        for area in window.screen.areas:
            if area.type != "VIEW_3D":
                continue
            region = next((item for item in area.regions if item.type == "WINDOW"), None)
            space = area.spaces.active
            view = space.region_3d
            if region is None or view is None:
                continue
            shading = space.shading
            overlay = space.overlay
            saved_space = space.use_local_camera, overlay.show_overlays
            saved_shading = shading.type, shading.use_scene_lights, shading.use_scene_world
            saved_view = (
                view.view_perspective,
                view.view_location.copy(),
                view.view_rotation.copy(),
                view.view_distance,
            )
            with bpy.context.temp_override(window=window, area=area, region=region):
                try:
                    space.use_local_camera = False
                    overlay.show_overlays = False
                    view.view_perspective = "CAMERA"
                    shading.type = "MATERIAL"
                    shading.use_scene_lights = True
                    shading.use_scene_world = True
                    return _render_gray(scene, path, width, aspect, view_context=True)
                finally:
                    shading.type, shading.use_scene_lights, shading.use_scene_world = saved_shading
                    space.use_local_camera, overlay.show_overlays = saved_space
                    (
                        view.view_perspective,
                        view.view_location,
                        view.view_rotation,
                        view.view_distance,
                    ) = saved_view
    return None


def capture_view(path, view, lens, height_ratio, width=TARGET_WIDTH):
    """从学生这一眼的视口位姿出图（「拍一张」用）。

    借用场景相机：先把机位摆到 `view` 描述的观察位置、焦距取视口的焦距，
    画幅按视口的「高／宽」比例（`height_ratio`），出完立刻还原。学生的视角
    （`region_3d`）、选择与场景相机对象都不改；临时摆机位只在本函数里存在。
    """
    if not isinstance(path, str) or not path:
        return None
    scene = getattr(bpy.context, "scene", None)
    camera = None if scene is None else _camera(scene)
    if camera is None:
        return None
    saved = _settings(scene)
    saved_matrix = camera.matrix_world.copy()
    saved_mode = camera.rotation_mode
    data = camera.data
    saved_lens = data.lens
    saved_sensor = data.sensor_width
    try:
        rotation = Quaternion(view["viewRotation"])
        offset = rotation @ Vector((0.0, 0.0, float(view["viewDistance"])))
        camera.rotation_mode = "QUATERNION"
        camera.rotation_quaternion = rotation
        camera.location = Vector(view["viewLocation"]) + offset
        data.lens = max(1.0, float(lens))
        data.sensor_width = SENSOR_WIDTH
        return _render_gray(scene, path, width, float(height_ratio))
    except Exception:
        traceback.print_exc()
        return None
    finally:
        camera.matrix_world = saved_matrix
        camera.rotation_mode = saved_mode
        data.lens = saved_lens
        data.sensor_width = saved_sensor
        _restore(scene, saved)
