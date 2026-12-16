"""检查与「拍一张」时出的那张「我的画面」。

口径（团队动态 2026-11-24 16:37 派单）：**学生按下检查那一刻的三维视窗实机画面**，
保留他当时的视角、构图与色彩。所以这里不再借场景相机渲染、也不再转灰度——
那两步出来的图不是学生看到的东西。

取图分两级，每级都带明确的 `source`／`status`：

1. `viewport_area`：`bpy.ops.screen.screenshot_area`，只截当前那块 3D 视窗。
   Blender 自己把这块 area 画进离屏缓冲再回读，被别的窗口挡住也照样取得到；
2. `viewport_window_crop`：整窗截图再按视窗区域裁切。区域算子不可用时兜底，
   `status` 记为 `fallback`，让网页知道这张是退了一级的。

后台无头（没有窗口）时不出图，只回 `status="unavailable"` 与 `reason`，
由连接器如实记进回执——不许拿一张渲染图冒充实机截图。

三条老规矩照旧：不动学生视角与选择、不动场景渲染设置、出不了图不挡判分。
"""

import os
import struct
import time
import traceback

import bpy
import numpy

from . import guide_hud

# 网页「比」这一步的并排图按 1200 宽排版。这里不再缩放：原图的真实像素最可信，
# 排版交给网页 CSS。
TARGET_WIDTH = 1200

SOURCE_AREA = "viewport_area"
SOURCE_WINDOW = "viewport_window_crop"

STATUS_OK = "ok"
STATUS_FALLBACK = "fallback"
STATUS_UNAVAILABLE = "unavailable"

# 视窗小到没法看时不出图：比这还小的区域截出来也判不了形。
MIN_AREA_SIDE = 48


def _report(path, source, status, reason=None, extra=None):
    report = {"path": path, "source": source, "status": status, "reason": reason}
    if extra:
        report.update(extra)
    return report


def _unavailable(reason):
    return _report(None, None, STATUS_UNAVAILABLE, reason)


def _png_size(path):
    """只读 PNG 的 IHDR，拿真实像素尺寸；纯标准库，不依赖 Blender。"""
    try:
        with open(path, "rb") as handle:
            head = handle.read(24)
    except OSError:
        return None
    if len(head) < 24 or head[:8] != b"\x89PNG\r\n\x1a\n" or head[12:16] != b"IHDR":
        return None
    width, height = struct.unpack(">II", head[16:24])
    if width <= 0 or height <= 0:
        return None
    return width, height


def _active_view_area(scene):
    """挑出「学生正在看的那块 3D 视窗」：当前 area 优先，其次该窗口里最大的那块。"""
    context = bpy.context
    windows = [
        window
        for window in context.window_manager.windows
        if window.screen is not None and window.scene is scene
    ]
    if not windows:
        windows = [window for window in context.window_manager.windows if window.screen is not None]
    active = context.window
    if active in windows:
        windows.remove(active)
        windows.insert(0, active)
    for window in windows:
        areas = [
            area
            for area in window.screen.areas
            if area.type == "VIEW_3D" and area.width >= MIN_AREA_SIDE and area.height >= MIN_AREA_SIDE
        ]
        if not areas:
            continue
        areas.sort(key=lambda item: item.width * item.height, reverse=True)
        for area in areas:
            region = next((item for item in area.regions if item.type == "WINDOW"), None)
            if region is None:
                continue
            return window, area, region
    return None, None, None


def _shot_area(window, area, region, path):
    """第一级：只截这块 area 本身。"""
    temp = _temp_path(path)
    try:
        with bpy.context.temp_override(window=window, area=area, region=region):
            result = bpy.ops.screen.screenshot_area(filepath=temp, check_existing=False)
    except Exception:
        traceback.print_exc()
        _remove(temp)
        return None
    if "FINISHED" not in result or not os.path.exists(temp):
        _remove(temp)
        return None
    try:
        os.replace(temp, path)
    except OSError:
        traceback.print_exc()
        _remove(temp)
        return None
    return SOURCE_AREA


def _shot_window_crop(window, area, path):
    """第二级：整窗截图，再按视窗区域裁下来。"""
    temp = _temp_path(path)
    try:
        with bpy.context.temp_override(window=window, area=area):
            result = bpy.ops.screen.screenshot(filepath=temp, check_existing=False)
        if "FINISHED" not in result or not os.path.exists(temp):
            return None
        size = _png_size(temp)
        if size is None:
            return None
        window_width = max(1, int(getattr(window, "width", size[0])))
        window_height = max(1, int(getattr(window, "height", size[1])))
        # 截图是物理像素，area 坐标是 UI 单位；两者的比值就是这块屏的缩放。
        scale_x = size[0] / float(window_width)
        scale_y = size[1] / float(window_height)
        box = _crop_box(
            image_size=size,
            window_size=(window_width, window_height),
            area=(area.x, area.y, area.width, area.height),
            scale=(scale_x, scale_y),
        )
        if box is None:
            return None
        return path if _save_crop(temp, box, path) else None
    except Exception:
        traceback.print_exc()
        return None
    finally:
        _remove(temp)


def _crop_box(image_size, window_size, area, scale):
    """算出裁切矩形（原图像素，左下原点）+ 尺寸。

    独立成纯函数：缩放、边界、越界这些容易算错的东西要能在无头环境里单测。
    """
    image_width, image_height = image_size
    scale_x, scale_y = scale
    left = int(round(area[0] * scale_x))
    bottom = int(round(area[1] * scale_y))
    width = int(round(area[2] * scale_x))
    height = int(round(area[3] * scale_y))
    if width < MIN_AREA_SIDE or height < MIN_AREA_SIDE:
        return None
    left = max(0, min(left, image_width - 1))
    bottom = max(0, min(bottom, image_height - 1))
    width = min(width, image_width - left)
    height = min(height, image_height - bottom)
    if width < MIN_AREA_SIDE or height < MIN_AREA_SIDE:
        return None
    return {"x": left, "y": bottom, "w": width, "h": height}


def _save_crop(source, box, path):
    image = bpy.data.images.load(source, check_existing=False)
    try:
        width, height = image.size
        if width <= 0 or height <= 0:
            return False
        buffer = numpy.empty(width * height * 4, dtype=numpy.float32)
        image.pixels.foreach_get(buffer)
        pixels = buffer.reshape(height, width, 4)
        # 行序是自下而上，正好与 area 的 y 同向。
        cropped = pixels[box["y"] : box["y"] + box["h"], box["x"] : box["x"] + box["w"]]
        if cropped.size == 0:
            return False
        out = bpy.data.images.new(
            "sketch_viewport_shot", width=box["w"], height=box["h"], alpha=True
        )
        try:
            out.pixels.foreach_set(numpy.ascontiguousarray(cropped).reshape(-1))
            out.file_format = "PNG"
            out.filepath_raw = path
            out.save()
        finally:
            bpy.data.images.remove(out)
        return os.path.exists(path)
    except Exception:
        traceback.print_exc()
        return False
    finally:
        bpy.data.images.remove(image)


def _temp_path(path):
    directory = os.path.dirname(path) or "."
    os.makedirs(directory, exist_ok=True)
    return os.path.join(directory, "_viewport_capture.png")


def _remove(path):
    try:
        if path and os.path.exists(path):
            os.remove(path)
    except OSError:
        pass


def _album_preview(path, size):
    """单独生成画册预览，交作业、标点和放大仍使用未改动的 PNG。"""
    target = path + ".preview.jpg"
    _remove(target)
    try:
        image = bpy.data.images.load(path, check_existing=False)
        try:
            ratio = min(1.0, TARGET_WIDTH / max(size))
            if ratio < 1:
                image.scale(*(max(1, round(edge * ratio)) for edge in size))
            image.file_format = "JPEG"
            image.filepath_raw = target
            image.save()
        finally:
            bpy.data.images.remove(image)
    except Exception:
        _remove(target)
        traceback.print_exc()


def capture_viewport(path, annotation_lesson=None):
    """取一张「现在这块 3D 视窗」的实机原图，返回回执字段。

    返回的字段直接进检查回执的 `frame`：`path`／`width`／`height`／`bytes`／
    `captureMs` 是老字段，`source`／`status`／`reason` 是新加的截图状态。
    """
    if not isinstance(path, str) or not path:
        return _unavailable("invalid_path")
    if getattr(bpy.app, "background", False):
        return _unavailable("headless_no_window")
    scene = getattr(bpy.context, "scene", None)
    window, area, region = _active_view_area(scene)
    if window is None or area is None or region is None:
        return _unavailable("viewport_missing")

    start = time.perf_counter()
    with guide_hud.without_guide(area):
        source = _shot_area(window, area, region, path)
        if source is None:
            source = _shot_window_crop(window, area, path)
            if source is not None:
                source = SOURCE_WINDOW
    if source is None:
        return _unavailable("screenshot_failed")

    size = _png_size(path)
    if size is None:
        _remove(path)
        return _unavailable("screenshot_failed")
    try:
        byte_count = os.path.getsize(path)
    except OSError:
        byte_count = 0
    if byte_count <= 0:
        _remove(path)
        return _unavailable("screenshot_failed")
    if byte_count > 1024 * 1024:
        _album_preview(path, size)
    annotation = None
    if annotation_lesson:
        try:
            from . import annotation_regions
            annotation = annotation_regions.capture(annotation_lesson, window, area, region)
        except Exception:
            traceback.print_exc()
    return _report(
        path,
        source,
        STATUS_OK if source == SOURCE_AREA else STATUS_FALLBACK,
        None,
        {
            "width": int(size[0]),
            "height": int(size[1]),
            "bytes": int(byte_count),
            "captureMs": round((time.perf_counter() - start) * 1000, 1),
            **({"annotationRegions": annotation} if annotation else {}),
            "viewport": {
                "x": int(area.x),
                "y": int(area.y),
                "width": int(area.width),
                "height": int(area.height),
            },
        },
    )
