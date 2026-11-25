"""后台核对 0.2.28：检查回图改走「实机视窗原图」，以及窗口唤起的实测状态。

后台没有窗口，所以这里验的是四件在无头环境里也应该成立的事：

1. 无可操作视窗时，截图路径回明确的 `unavailable` + 原因码，而不是偷偷渲染一张；
2. 旧的「场景相机 + 灰度」入口已经不在了（取消那条链路是本轮硬要求）；
3. 裁切与取图的纯逻辑（缩放换算、越界裁边、太小拒收）算得对；
4. 窗口唤起在无头／非 Windows 下给出可读失败码，不抛异常。

真机上「点一下就能看见 Blender 窗口」与「截出来就是学生看到的那一帧」必须靠
Sage 真人桌面验收，后台脚本替不了。

跑法：
  blender -b --factory-startup --python-exit-code 1 \
    --python extensions/sketch_classroom/tools/check_viewport_capture.py
"""

import os
import sys
import tempfile
from pathlib import Path

import bpy
import numpy

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from sketch_classroom import frame, runner, window_control  # noqa: E402

checks = []


def check(name, condition, detail=""):
    checks.append((name, bool(condition), detail))
    print(("PASS " if condition else "FAIL ") + name + ("" if not detail else " | " + detail))


def make_png(path, width, height):
    """造一张有颜色的 PNG，用来验裁切与保存没有把颜色洗掉。"""
    image = bpy.data.images.new("probe", width=width, height=height, alpha=True)
    pixels = numpy.zeros((height, width, 4), dtype=numpy.float32)
    pixels[:, : width // 2, 0] = 1.0  # 左半红
    pixels[:, width // 2 :, 2] = 1.0  # 右半蓝
    pixels[:, :, 3] = 1.0
    image.pixels.foreach_set(pixels.reshape(-1))
    image.file_format = "PNG"
    image.filepath_raw = path
    image.save()
    bpy.data.images.remove(image)
    return path


def main():
    workdir = Path(tempfile.mkdtemp(prefix="sketch-viewport-capture-"))
    shot = str(workdir / "shot.png")

    # 1. 无头：不出图，只给状态码。
    report = frame.capture_viewport(shot)
    check(
        "无头时截图回 unavailable/headless_no_window",
        report.get("status") == frame.STATUS_UNAVAILABLE
        and report.get("reason") == "headless_no_window",
        str(report),
    )
    check("无头时没有留下半张图", not os.path.exists(shot))

    # 2. 旧的相机渲染 + 灰度链路必须已经不存在。
    for name in ("capture", "capture_view", "_render_gray", "_to_grayscale"):
        check("frame.%s 已移除" % name, not hasattr(frame, name))
    check("frame 不再引用 LUMA 灰度权重", not hasattr(frame, "LUMA"))

    # 3. 裁切与取图纯逻辑。
    box = frame._crop_box(
        image_size=(2560, 1440),
        window_size=(2048, 1152),
        area=(1024, 128, 1024, 576),
        scale=(1.25, 1.25),
    )
    check(
        "125% 缩放换算成物理像素",
        box == {"x": 1280, "y": 160, "w": 1280, "h": 720},
        str(box),
    )
    clamped = frame._crop_box(
        image_size=(800, 600),
        window_size=(800, 600),
        area=(600, 400, 400, 400),
        scale=(1.0, 1.0),
    )
    check(
        "越界时按图边裁小，不越出画面",
        clamped == {"x": 600, "y": 400, "w": 200, "h": 200},
        str(clamped),
    )
    check(
        "视窗太小直接拒收",
        frame._crop_box(
            image_size=(800, 600), window_size=(800, 600), area=(0, 0, 20, 20), scale=(1.0, 1.0)
        )
        is None,
    )
    check(
        "缩放比不为 1 时窗口坐标也能换回来",
        frame._crop_box(
            image_size=(1920, 1080),
            window_size=(1536, 864),
            area=(0, 0, 768, 432),
            scale=(1.25, 1.25),
        )
        == {"x": 0, "y": 0, "w": 960, "h": 540},
    )
    probe = make_png(str(workdir / "probe.png"), 200, 100)
    check("PNG 头能读出真实尺寸", frame._png_size(probe) == (200, 100))
    check("不是 PNG 就当读不到", frame._png_size(str(workdir / "none.png")) is None)
    cropped_path = str(workdir / "cropped.png")
    saved = frame._save_crop(probe, {"x": 0, "y": 0, "w": 100, "h": 50}, cropped_path)
    check("裁切后写出文件", saved and frame._png_size(cropped_path) == (100, 50))
    if saved:
        crop = bpy.data.images.load(cropped_path, check_existing=False)
        buffer = numpy.empty(crop.size[0] * crop.size[1] * 4, dtype=numpy.float32)
        crop.pixels.foreach_get(buffer)
        pixels = buffer.reshape(-1, 4)
        # 左半是红、右半是蓝：三个通道不能被压成同一个值（那正是取消掉的灰度）。
        check(
            "裁出来的仍是彩色原图",
            float(pixels[:, 0].max() - pixels[:, 2].min()) > 0.5,
            "r_max=%.3f b_min=%.3f" % (float(pixels[:, 0].max()), float(pixels[:, 2].min())),
        )
        bpy.data.images.remove(crop)

    # 4. 窗口唤起：无头下给出可读失败码，不抛异常。
    described = window_control.describe()
    check(
        "无头时窗口状态如实报没找到窗口",
        described.get("failure") in ("blender_window_missing", "unsupported_platform"),
        str(described.get("failure")),
    )
    revealed = window_control.reveal(focus=True, restore_frame=True)
    check(
        "无头时唤起不抛异常且带失败码",
        revealed.get("hwnd") == 0 and revealed.get("failure") is not None,
        str(revealed.get("failure")),
    )
    check(
        "失败码有中文说明",
        bool(window_control.FAILURE_TEXT.get(revealed.get("failure"))),
        str(revealed.get("failureText")),
    )
    check(
        "落在屏幕内的比例算法",
        window_control.visible_ratio(
            {"x": 0, "y": 0, "w": 100, "h": 100}, window_control.RECT(0, 0, 50, 1080)
        )
        == 0.5,
    )

    # 5. 视窗请求处理在无头下也不炸（旧内嵌/隐藏请求一律降级为 detached）。
    probe_runner = runner.Runner()
    probe_runner._apply_window_hint({"revision": 1, "mode": "detached", "focus": True})
    first = probe_runner.window_report
    check("无头时收到独立窗口请求也不抛异常", first is not None, str(first and first.get("failure")))
    probe_runner._apply_window_hint({"revision": 1, "mode": "detached", "focus": True})
    check("同一条请求不会重复执行", probe_runner.window_hint_revision == 1)
    probe_runner._apply_window_hint({"revision": 2, "mode": "inline", "focus": False})
    check("旧 inline 请求一律降级为 detached", probe_runner.window_mode == "detached")
    probe_runner._apply_window_hint({"revision": 3, "mode": "docked", "focus": False})
    check("旧 docked 请求一律降级为 detached", probe_runner.window_mode == "detached")

    # 6. REQ-009 防回归：render_queue 彻底移除，Win32 签名完整。
    addon_dir = Path(__file__).resolve().parents[1]
    check("render_queue.py 已移除", not (addon_dir / "render_queue.py").exists())
    check("render_worker.py 已移除", not (addon_dir / "render_worker.py").exists())
    check("runner 不再引用 render_queue", not hasattr(runner, "render_queue"))
    if window_control.IS_WINDOWS:
        u32 = window_control._user32()
        check(
            "EnumWindows 已声明 argtypes/restype",
            u32.EnumWindows.argtypes is not None and u32.EnumWindows.restype is not None,
        )
        check(
            "GetForegroundWindow 已声明 argtypes/restype",
            u32.GetForegroundWindow.argtypes == [] and u32.GetForegroundWindow.restype is not None,
        )
    check("空句柄 describe 安全返回缺失码", window_control.describe(hwnd=0).get("failure") in ("blender_window_missing", "unsupported_platform"))
    check("空句柄 ensure_frame_style 安全返回 False", window_control.ensure_frame_style(0) is False)

    failed = [name for name, ok, _ in checks if not ok]
    print("\n%d/%d checks passed" % (len(checks) - len(failed), len(checks)))
    if failed:
        print("failed: " + "; ".join(failed))
        raise SystemExit(1)
    print("viewport capture 0.2.30 headless checks passed")


main()
