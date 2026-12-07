"""后台核对回图、窗口唤起、右墙显隐及课程网格。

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
import math
import sys
import tempfile
import tomllib
import uuid
from pathlib import Path

import bpy
import bmesh
import numpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from sketch_classroom import api, frame, guides_overlay, roles, runner, student_objects, window_control  # noqa: E402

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

    # 7. REQ-012: guides_overlay 无头安全导入、注册/注销与古典素描透视几何 / 光影辅助线计算，以及 P3 自动补参考方盒。
    with (Path(__file__).resolve().parents[1] / "blender_manifest.toml").open("rb") as manifest:
        version = tomllib.load(manifest)["version"]
    check("插件 API 与 manifest 版本一致", api.ADDON_VERSION == version, api.ADDON_VERSION)
    check(
        "guides_overlay 关卡模式路由正确",
        guides_overlay.mode_for_lesson("perspective-01-face") == guides_overlay.MODE_PERSPECTIVE
        and guides_overlay.mode_for_lesson("light-01-shadow-tile") == guides_overlay.MODE_LIGHT
        and guides_overlay.mode_for_lesson("structure-01-lamp-frame") is None,
    )
    scene = bpy.context.scene
    # 清空默认立方体以便测 P3 自动补盒
    for obj in list(scene.objects):
        if obj.type == "MESH":
            bpy.data.objects.remove(obj, do_unlink=True)
    student_objects.ensure_requested_subjects(scene, "perspective-01-face")
    auto_box = next(
        (obj for obj in scene.objects if obj.get(student_objects.ROLE_ATTR) == "perspective-box"),
        None,
    )
    bpy.context.view_layer.update()
    check(
        "perspective-01-face 缺方盒时自动补 0.24×0.16×0.14 位置 (0,0,0.07) 的建筑方盒",
        auto_box is not None
        and all(abs(a - b) < 1e-4 for a, b in zip(auto_box.dimensions, (0.24, 0.16, 0.14)))
        and all(abs(a - b) < 1e-4 for a, b in zip(auto_box.location, (0.0, 0.0, 0.07))),
        "" if auto_box is None else "dims=%s loc=%s" % (tuple(round(v, 3) for v in auto_box.dimensions), tuple(round(v, 3) for v in auto_box.location)),
    )
    # 后台注册/注销幂等，不挂 GPU handler
    check(
        "无头开启透视辅助线返回 perspective 且不挂 GPU/BLF handler",
        guides_overlay.activate("perspective-01-face", scene) == guides_overlay.MODE_PERSPECTIVE
        and guides_overlay.is_active()
        and guides_overlay._handler_view is None
        and guides_overlay._handler_pixel is None,
    )
    # 0° 一点透视：正面高位视点
    from math import radians
    from mathutils import Vector

    cam_loc = Vector((0.0, -1.2, 0.38))
    cam_fwd = (Vector((0.0, 0.0, 0.07)) - cam_loc).normalized()
    auto_box.rotation_euler = (0.0, 0.0, 0.0)
    bpy.context.view_layer.update()
    geom_1pt = guides_overlay.compute_perspective_geometry(scene, cam_loc=cam_loc, cam_fwd=cam_fwd)
    check(
        "0° 一点透视几何产出 8 角点、正交 X/Y 轴、4 条对角线与 7 可见 / 5 背面棱",
        geom_1pt is not None
        and len(geom_1pt["corners"]) == 8
        and len(geom_1pt["diagonals"]) == 4
        and abs(geom_1pt["x_axis"].dot(cam_fwd)) < guides_overlay.PARALLEL_DOT_THRESHOLD
        and abs(geom_1pt["y_axis"].dot(cam_fwd)) >= guides_overlay.PARALLEL_DOT_THRESHOLD
        and len(geom_1pt["visible_edges"]) == 7
        and len(geom_1pt["hidden_edges"]) == 5,
        "" if geom_1pt is None else "vis=%d hid=%d xdot=%.3f ydot=%.3f" % (
            len(geom_1pt["visible_edges"]),
            len(geom_1pt["hidden_edges"]),
            abs(geom_1pt["x_axis"].dot(cam_fwd)),
            abs(geom_1pt["y_axis"].dot(cam_fwd)),
        ),
    )
    # 36° 两点透视：X/Y 两轴均收敛，9 可见主棱 / 3 背面虚线棱
    auto_box.rotation_euler = (0.0, 0.0, radians(36.0))
    bpy.context.view_layer.update()
    geom_2pt = guides_overlay.compute_perspective_geometry(scene, cam_loc=cam_loc, cam_fwd=cam_fwd)
    check(
        "36° 两点透视几何产出双收敛 X/Y 轴与 9 可见 / 3 背面棱",
        geom_2pt is not None
        and len(geom_2pt["corners"]) == 8
        and len(geom_2pt["diagonals"]) == 4
        and abs(geom_2pt["x_axis"].dot(cam_fwd)) >= guides_overlay.PARALLEL_DOT_THRESHOLD
        and abs(geom_2pt["y_axis"].dot(cam_fwd)) >= guides_overlay.PARALLEL_DOT_THRESHOLD
        and len(geom_2pt["visible_edges"]) == 9
        and len(geom_2pt["hidden_edges"]) == 3,
        "" if geom_2pt is None else "vis=%d hid=%d xdot=%.3f ydot=%.3f" % (
            len(geom_2pt["visible_edges"]),
            len(geom_2pt["hidden_edges"]),
            abs(geom_2pt["x_axis"].dot(cam_fwd)),
            abs(geom_2pt["y_axis"].dot(cam_fwd)),
        ),
    )
    check(
        "无头切换到光影辅助线返回 light",
        guides_overlay.activate("light-01-shadow-tile", scene) == guides_overlay.MODE_LIGHT
        and guides_overlay.current_mode() == guides_overlay.MODE_LIGHT,
    )
    # 确保场景里有一盏在台面上方的主光
    key_light = next((obj for obj in scene.objects if obj.type == "LIGHT"), None)
    if key_light is not None:
        key_light[student_objects.ROLE_ATTR] = "key-light"
        key_light.location = (-1.2, -1.0, 1.8)
        bpy.context.view_layer.update()
    light_batches = guides_overlay.compute_light_lines(scene)
    check(
        "光影辅助线产出主射线、光锥与投影方向 3 组线段",
        len(light_batches) == 3 and all(len(batch[2]) >= 2 for batch in light_batches),
        "batches=%d" % len(light_batches),
    )
    guides_overlay.clear()
    guides_overlay.clear()
    guides_overlay.unregister()
    check("guides_overlay.clear/unregister 幂等注销无异常", not guides_overlay.is_active())

    # 7. 材质与空间单元自动补齐可判分静物。
    template_dir = Path(__file__).resolve().parents[3] / "apps/web/public/blender-lessons"
    bpy.ops.wm.open_mainfile(filepath=str(template_dir / "studio-room-structure.blend"))
    mat_scene = bpy.context.scene
    student_objects.ensure_requested_subjects(mat_scene, "material-01-value")
    jar_obj = next((o for o in mat_scene.objects if o.get(student_objects.ROLE_ATTR) == "jar"), None)
    check(
        "material-01-value 自动补齐带原理化材质的陶罐",
        jar_obj is not None and student_objects.material_readback(jar_obj) is not None,
    )
    student_objects.ensure_requested_subjects(mat_scene, "material-04-glass")
    cup_obj = next((o for o in mat_scene.objects if o.get(student_objects.ROLE_ATTR) == "cup"), None)
    check(
        "material-04-glass 自动补齐带可视透射配置的原理化玻璃杯",
        cup_obj is not None and student_objects.material_readback(cup_obj) is not None
        and mat_scene.eevee.use_raytracing and cup_obj.active_material.use_raytrace_refraction,
    )
    assert cup_obj is not None
    bm = bmesh.new()
    bm.from_mesh(cup_obj.data)
    location, normal, _, _ = BVHTree.FromBMesh(bm).ray_cast(Vector((0, 0, .08)), Vector((0, 0, -1)))
    check("杯口贯通到内杯底且玻璃壁是封闭流形",
          location is not None and abs(location.z + .05) < 1e-5 and normal.z > 0
          and all(edge.is_manifold for edge in bm.edges))
    bm.free()
    old_cup = student_objects._cylinder_mesh("玻璃杯网格", .045, .12)
    material = cup_obj.active_material
    cup_location = cup_obj.location.copy()
    old_cup.materials.append(material)
    cup_obj.data = old_cup
    student_objects.ensure_requested_subjects(mat_scene, "material-04-glass")
    check("封口旧杯保留角色、位置及材质并升级杯体",
          cup_obj.data != old_cup and cup_obj.active_material == material
          and math.dist(cup_obj.location, cup_location) < 1e-7)
    space_scene = bpy.data.scenes.new("probe-space")
    student_objects.ensure_requested_subjects(space_scene, "space-02-overlap")
    space_roles = {o.get(student_objects.ROLE_ATTR) for o in space_scene.objects}
    check(
        "space-02-overlap 自动补齐前/中/后三层静物",
        {"front", "middle", "back"}.issubset(space_roles),
        "roles=%s" % sorted(r for r in space_roles if r),
    )
    bpy.data.scenes.remove(space_scene)

    # 8. 真模板检查当前视图层的墙显隐，与渲染开关独立。
    prefs = bpy.context.preferences.view
    prefs.language = "zh_HANS"
    prefs.use_translate_new_dataname = True
    bpy.ops.mesh.primitive_cylinder_add()
    edited = bpy.context.object
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.subdivide(number_cuts=3)
    bpy.ops.object.mode_set(mode="OBJECT")
    check("简体中文新建柱体改过网格仍可认作陶罐的柱体",
          edited.name.startswith("柱体") and student_objects.primitive_type(edited) == "cylinder")
    template = Path(__file__).resolve().parents[3] / "apps/web/public/blender-lessons/studio-room-walk-around.blend"
    bpy.ops.wm.open_mainfile(filepath=str(template))
    roles.set_practice_lesson("studio-02-identify")
    view_layer = bpy.context.view_layer
    wall = next(obj for obj in bpy.context.scene.objects if obj.get("sketch_role") == "wall-right")
    scene = bpy.context.scene
    four = {obj.get("sketch_role"): obj for obj in scene.objects
            if str(obj.get("sketch_role", "")).startswith("shape-")}
    check("四件石膏各有独立身份，底面均在 Z=0",
          set(four) == {"shape-cube", "shape-sphere", "shape-cylinder", "shape-cone"} and
          all(abs(min((obj.matrix_world @ Vector(corner)).z for corner in obj.bound_box)) < 1e-5
              for obj in four.values()))
    # Probe from inside the room, so the ray first meets the mounted drawing
    # sheet. The same probe must pass the old sheet position when the eye closes.
    def board_hit():
        view_layer.update()
        hit, _, _, face, obj, _ = scene.ray_cast(
            bpy.context.evaluated_depsgraph_get(), Vector((2, .08, .64)), Vector((1, 0, 0)), distance=1.5)
        return (obj.name, obj.data.materials[obj.data.polygons[face].material_index].name) if hit else None

    session, attempt = str(uuid.uuid4()), str(uuid.uuid4())
    wall.hide_set(False, view_layer=view_layer)
    wall.hide_render = True
    opening = roles.snapshot(session, attempt)
    visible = opening["studioObservation"]["wallRightVisible"]
    check("画板与画架不占学生角色或认物选项",
          not opening["added"] and {item["role"] for item in opening["studioObservation"]["objects"]} == set(four))
    mounted = board_hit()
    wall.hide_set(True, view_layer=view_layer)
    hidden = roles.snapshot(session, attempt)["studioObservation"]["wallRightVisible"]
    clear = board_hit()
    wall.hide_set(False, view_layer=view_layer)
    revealed = roles.snapshot(session, attempt)["studioObservation"]["wallRightVisible"]
    check("内侧射线命中右墙画纸、隐藏穿过、恢复再命中",
          mounted == (wall.name, "石膏白画纸") and clear is None and board_hit() == mounted,
          str((mounted, clear, board_hit())))
    check("右墙初始显示、用视图层隐藏、恢复显示可被区分", (visible, hidden, revealed) == (True, False, True))
    camera = bpy.context.scene.camera
    camera.rotation_mode = "QUATERNION"
    camera.rotation_quaternion = (0.8, 0.6, 0, 0)
    before = camera.rotation_quaternion.copy()
    roles.expose_rotation_degrees(camera)
    check("练习显示可填写的旋转角度且同姿态",
          camera.rotation_mode == "XYZ" and abs(camera.rotation_euler.to_quaternion().dot(before) - 1) < 1e-6)

    failed = [name for name, ok, _ in checks if not ok]
    print("\n%d/%d checks passed" % (len(checks) - len(failed), len(checks)))
    if failed:
        print("failed: " + "; ".join(failed))
        raise SystemExit(1)
    print(f"viewport capture {version} headless checks passed")


main()
