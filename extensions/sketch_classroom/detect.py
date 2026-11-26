"""能力检测：把「视图与场景的状态变化」翻成「学生用过哪项 Blender 操作」。

为什么不用 `window_manager.operators`：P0-34 探针实测 33 步里操作记忆计数恒为 0，
程序化执行的操作一条都不进，真实按键也拿不到稳定时序。状态差分反而更贴课程定义——
看工具卡不变、点按钮也不变，只有画面或场景真变了才算用过。

本模块**不 import bpy**：采样由 `capture(context)` 负责，差分与判定是纯函数，
可以喂探针录下来的真实数据在命令行里回放验收（见 Sandbox/Verify/sketch-p0-34/detect）。
"""

import math

# 阈值全部来自探针实测噪声：PERSP 基线 0.0°，相机视图切换动画残留约 0.28°。
ORBIT_DEG = 0.5          # 视图环绕
PAN_DISTANCE = 0.01      # 视图平移
ZOOM_RATIO = 0.03        # 视图缩放
AXIS_TOLERANCE_DEG = 2.0 # 前/侧/顶视图与标准轴的容差
MOVE_EPS = 1e-3          # 物体平移
SCALE_EPS = 1e-3         # 物体缩放
ROTATE_DEG = 0.5         # 物体旋转
PROP_RATIO = 0.01        # 灯光强度／大小、焦距
MERGE_GAP = 0.5          # 操作段合并窗口（秒）

# capabilityId -> 中文名，交付 P0-31 的 skills.json 后按其中命名对齐。
NAMES = {
    "view.orbit": "视图环绕",
    "view.pan": "视图平移",
    "view.zoom": "视图缩放",
    "view.axis": "正交视图（前/侧/顶）",
    "view.visibility": "开关图层显隐",
    "camera.view": "相机视图",
    "camera.align": "相机对齐视图",
    "camera.lens": "焦距",
    "select.object": "选择",
    "select.light": "选择灯光",
    "transform.move": "移动",
    "transform.axisY": "Y 轴约束",
    "transform.rotate": "旋转",
    "transform.scale": "缩放",
    "light.energy": "灯光强度",
    "light.size": "灯光大小",
    "shading.mode": "视图着色模式",
    "shading.material": "材质预览",
    "object.add": "添加网格",
    "object.duplicate": "复制网格",
    "mesh.editMode": "进入编辑模式",
    "mesh.extrude": "挤出",
    "mesh.loopCut": "环切",
    "mesh.bevel": "倒角",
    "mesh.inset": "内插",
    "mesh.merge": "合并",
    "mesh.edit": "网格拓扑变化",
}

EDIT_OPERATORS = {
    "MESH_OT_extrude_region_move": "mesh.extrude",
    "MESH_OT_extrude_faces_move": "mesh.extrude",
    "MESH_OT_extrude_edges_move": "mesh.extrude",
    "VIEW3D_OT_edit_mesh_extrude_move_normal": "mesh.extrude",
    "MESH_OT_loopcut_slide": "mesh.loopCut",
    "MESH_OT_bevel": "mesh.bevel",
    "MESH_OT_inset": "mesh.inset",
    "MESH_OT_merge": "mesh.merge",
    "MESH_OT_remove_doubles": "mesh.merge",
}

_AXIS_VECTORS = {
    "front": (0.0, 1.0, 0.0),
    "back": (0.0, -1.0, 0.0),
    "right": (-1.0, 0.0, 0.0),
    "left": (1.0, 0.0, 0.0),
    "top": (0.0, 0.0, -1.0),
    "bottom": (0.0, 0.0, 1.0),
}


# --------------------------------------------------------------- 四元数小工具
# 只用标准库，避免采样模块被 mathutils 绑死（回放时不进 Blender）。


def quat_angle(a, b):
    dot = sum(x * y for x, y in zip(a, b))
    dot = max(-1.0, min(1.0, abs(dot)))
    return math.degrees(2.0 * math.acos(dot))


def quat_relative_axis(after, before):
    """after 相对 before 的旋转轴与角度。欧拉三分量会同时变，判轴必须走四元数。"""
    bw, bx, by, bz = before
    aw, ax, ay, az = after
    # inv(before) = conj(before)（单位四元数）
    rw = bw * aw + bx * ax + by * ay + bz * az
    rx = bw * ax - bx * aw - by * az + bz * ay
    ry = bw * ay + bx * az - by * aw - bz * ax
    rz = bw * az - bx * ay + by * ax - bz * aw
    norm = math.sqrt(rw * rw + rx * rx + ry * ry + rz * rz) or 1.0
    rw, rx, ry, rz = rw / norm, rx / norm, ry / norm, rz / norm
    angle = 2.0 * math.acos(max(-1.0, min(1.0, rw)))
    s = math.sqrt(max(1e-12, 1.0 - rw * rw))
    return (rx / s, ry / s, rz / s), math.degrees(angle)


def quat_forward(quat):
    """视图朝向：四元数作用在 (0, 0, -1) 上。"""
    w, x, y, z = quat
    # v' = v + 2*w*(q_v × v) + 2*(q_v × (q_v × v))
    vx, vy, vz = 0.0, 0.0, -1.0
    tx = 2.0 * (y * vz - z * vy)
    ty = 2.0 * (z * vx - x * vz)
    tz = 2.0 * (x * vy - y * vx)
    return (vx + w * tx + (y * tz - z * ty),
            vy + w * ty + (z * tx - x * tz),
            vz + w * tz + (x * ty - y * tx))


def axis_view_name(quat):
    """把视图朝向归到前/侧/顶之一；不像正交视图就返回 None。"""
    fx, fy, fz = quat_forward(quat)
    best, best_value = None, 0.0
    for name, (ax, ay, az) in _AXIS_VECTORS.items():
        value = fx * ax + fy * ay + fz * az
        if value > best_value:
            best, best_value = name, value
    if best is None:
        return None
    angle = math.degrees(math.acos(max(-1.0, min(1.0, best_value))))
    return best if angle <= AXIS_TOLERANCE_DEG else None


def _ratio(old, new):
    if not old:
        return 0.0 if not new else 1.0
    return abs(new - old) / abs(old)


# --------------------------------------------------------------- 采样


def capture(context):
    """把当前状态压成纯数据，交给 Controller。只在 Blender 里调用。"""
    import bpy  # 延迟导入：回放与单测不进 Blender
    import bmesh

    view = None
    shading = None
    for window in context.window_manager.windows:
        for area in window.screen.areas:
            if area.type != "VIEW_3D":
                continue
            space = area.spaces.active
            r3d = space.region_3d
            view = {
                "rotation": [round(float(v), 6) for v in r3d.view_rotation],
                "location": [round(float(v), 5) for v in r3d.view_location],
                "distance": round(float(r3d.view_distance), 5),
                "perspective": r3d.view_perspective,
            }
            shading = space.shading.type
            break
        if view:
            break

    objects = {}
    for obj in bpy.data.objects:
        entry = {
            "loc": [round(float(v), 5) for v in obj.matrix_world.translation],
            "quat": [round(float(v), 6) for v in obj.matrix_world.to_quaternion()],
            "scale": [round(float(v), 5) for v in obj.matrix_world.to_scale()],
            "kind": obj.type,
            "id": obj.as_pointer(),
        }
        if obj.type == "MESH":
            if obj.mode == "EDIT":
                source = bmesh.from_edit_mesh(obj.data)
                entry["topology"] = [len(source.verts), len(source.edges), len(source.faces)]
            else:
                entry["topology"] = [len(obj.data.vertices), len(obj.data.edges), len(obj.data.polygons)]
        if obj.type == "LIGHT" and obj.data is not None:
            entry["light"] = {
                "energy": round(float(getattr(obj.data, "energy", 0.0)), 3),
                "size": round(float(getattr(obj.data, "shadow_soft_size",
                                             getattr(obj.data, "size", 0.0))), 3),
            }
        if obj.type == "CAMERA" and obj.data is not None:
            entry["camera"] = {"lens": round(float(getattr(obj.data, "lens", 0.0)), 3)}
        objects[obj.name] = entry

    wall = next((obj for obj in context.scene.objects if obj.get("sketch_role") == "wall-right"), None)
    return {
        "view": view,
        "shading": shading,
        "selected": sorted(o.name for o in context.selected_objects),
        "objects": objects,
        "mode": context.mode,
        "operator": getattr(getattr(context, "active_operator", None), "bl_idname", None),
        "rightWallVisible": wall.visible_get(view_layer=context.view_layer) if wall is not None else None,
    }


# --------------------------------------------------------------- 判定


def _camera_names(sample):
    return {name for name, entry in (sample.get("objects") or {}).items()
            if entry.get("kind") == "CAMERA"}


def _transform_changed(before, after, name):
    old = (before.get("objects") or {}).get(name)
    new = (after.get("objects") or {}).get(name)
    if old is None or new is None:
        return False
    moved = any(abs(a - b) > MOVE_EPS for a, b in zip(new["loc"], old["loc"]))
    rotated = quat_angle(old["quat"], new["quat"]) > ROTATE_DEG
    scaled = any(_ratio(b, a) > SCALE_EPS for a, b in zip(new["scale"], old["scale"]))
    return moved or rotated or scaled


def diff_capabilities(before, after):
    """返回 [(capabilityId, detail), ...]，同一帧可同时命中多项。"""
    found = []
    operator = after.get("operator")
    editing = after.get("mode") == "EDIT_MESH"
    if editing and before.get("mode") != "EDIT_MESH":
        found.append(("mesh.editMode", {}))
    wall_before, wall_after = before.get("rightWallVisible"), after.get("rightWallVisible")
    if isinstance(wall_before, bool) and isinstance(wall_after, bool) and wall_before != wall_after:
        found.append(("view.visibility", {"visible": wall_after}))

    view_before = before.get("view")
    view_after = after.get("view")
    camera_moved = any(_transform_changed(before, after, name)
                       for name in _camera_names(after))

    if view_before and view_after:
        orbit = quat_angle(view_before["rotation"], view_after["rotation"])
        pan = max(abs(a - b) for a, b in zip(view_before["location"], view_after["location"]))
        zoom = _ratio(view_before["distance"], view_after["distance"])
        became_camera = view_after["perspective"] == "CAMERA"
        was_camera = view_before["perspective"] == "CAMERA"

        if became_camera and not was_camera:
            found.append(("camera.align" if camera_moved else "camera.view", {}))
        elif became_camera and camera_moved:
            found.append(("camera.align", {}))
        else:
            if orbit > ORBIT_DEG:
                found.append(("view.orbit", {"deg": round(orbit, 2)}))
            if pan > PAN_DISTANCE:
                found.append(("view.pan", {"delta": round(pan, 4)}))
            if zoom > ZOOM_RATIO:
                found.append(("view.zoom", {"ratio": round(zoom, 4)}))
            if view_after["perspective"] == "ORTHO" and orbit > ORBIT_DEG:
                axis = axis_view_name(view_after["rotation"])
                if axis in ("front", "right", "top"):
                    found.append(("view.axis", {"axis": axis}))
        # 相机视图下缩放与环绕不生效，探针实测确认，不记。

    if before.get("shading") and after.get("shading") and before["shading"] != after["shading"]:
        found.append(("shading.mode", {"type": after["shading"]}))
        # Leader 裁决：掌握判定只认 MATERIAL 预览，RENDERED 是可选、不进账本。
        if after["shading"] == "MATERIAL":
            found.append(("shading.material", {"type": after["shading"]}))

    added = [name for name in after.get("selected", []) if name not in before.get("selected", [])]
    if added:
        objects = after.get("objects") or {}
        if any((objects.get(name) or {}).get("kind") == "LIGHT" for name in added):
            found.append(("select.light", {"objects": added}))
        else:
            found.append(("select.object", {"objects": added}))

    previous_objects = before.get("objects") or {}
    previous_by_id = {entry["id"]: entry for entry in previous_objects.values() if "id" in entry}
    for name, entry in (after.get("objects") or {}).items():
        old = previous_by_id.get(entry["id"]) if "id" in entry else previous_objects.get(name)
        if entry.get("kind") == "MESH":
            if old is None:
                capability = "object.duplicate" if operator in ("OBJECT_OT_duplicate_move", "OBJECT_OT_duplicate") else "object.add"
                found.append((capability, {"object": name}))
            elif editing and before.get("mode") == "EDIT_MESH" and old.get("topology") != entry.get("topology"):
                # 操作名以 Blender 当时仍可见的原生操作为证据。只读到网格变化时保留通用证据。
                capability = EDIT_OPERATORS.get(operator, "mesh.edit")
                found.append((capability, {"object": name}))
        if old is None or entry.get("kind") == "CAMERA" and camera_moved and view_after \
                and view_after["perspective"] == "CAMERA" and not view_before["perspective"] == "CAMERA":
            # 相机对齐视图会把相机本体挪走，那是「对齐」的副作用，不算学生移动物体。
            continue
        moved = max((abs(a - b) for a, b in zip(entry["loc"], old["loc"])), default=0.0)
        scaled = max((_ratio(b, a) for a, b in zip(entry["scale"], old["scale"])), default=0.0)
        axis, deg = quat_relative_axis(entry["quat"], old["quat"])
        if moved > MOVE_EPS:
            found.append(("transform.move", {"object": name, "delta": [round(v, 4) for v in
                         [a - b for a, b in zip(entry["loc"], old["loc"])]]}))
            others = [abs(entry["loc"][i] - old["loc"][i]) for i in (0, 2)]
            if abs(entry["loc"][1] - old["loc"][1]) > MOVE_EPS and max(others) < MOVE_EPS:
                found.append(("transform.axisY", {"object": name}))
        if deg > ROTATE_DEG:
            dominant = max(range(3), key=lambda i: abs(axis[i]))
            found.append(("transform.rotate", {"object": name, "axis": ["x", "y", "z"][dominant],
                                               "deg": round(deg, 2)}))
        if scaled > SCALE_EPS:
            found.append(("transform.scale", {"object": name}))
        if entry.get("light") and old.get("light"):
            if _ratio(old["light"]["energy"], entry["light"]["energy"]) > PROP_RATIO:
                found.append(("light.energy", {"object": name,
                                               "value": entry["light"]["energy"]}))
            if _ratio(old["light"]["size"], entry["light"]["size"]) > PROP_RATIO:
                found.append(("light.size", {"object": name, "value": entry["light"]["size"]}))
        if entry.get("camera") and old.get("camera"):
            if _ratio(old["camera"]["lens"], entry["camera"]["lens"]) > PROP_RATIO:
                found.append(("camera.lens", {"object": name, "value": entry["camera"]["lens"]}))

    # 去重：同一能力一帧只报一次（选择与移动同一帧出现时保留两条不同能力）
    seen, unique = set(), []
    for capability, detail in found:
        if capability in seen:
            continue
        seen.add(capability)
        unique.append((capability, detail))
    return unique


# 离散操作：切换一次就是一步（顶视图→侧视图是两次操作，不该被合并窗口吃掉）。
# 连续操作（拖动、缩放、改数值）签名固定，只按时间窗口合并。
_DISCRETE = {
    "view.axis", "view.visibility", "camera.view", "camera.align", "shading.mode", "shading.material",
    "object.add", "object.duplicate", "mesh.editMode", *EDIT_OPERATORS.values(),
}

# 限定词：同样是「用过」，但它是另一项操作的修饰，不该单独计一步。
# 「移动 + Y 轴约束」是一次操作；「切到材质预览」是着色模式的一种，不是两次。
_QUALIFIERS = {"transform.axisY", "shading.material"}


def _step_signature(capability, detail):
    if capability not in _DISCRETE:
        return None
    return tuple(sorted((str(k), str(v)) for k, v in (detail or {}).items()))


class Controller(object):
    """持有上一次采样，输出能力事件与「操作段」计数。

    `steps` 按操作段计：同一能力连续变化、间隔不超过 MERGE_GAP 秒算一段。
    轮询看不出按键次数（一次 3 秒拖动横跨十几个采样点），所以不按按键计。
    """

    def __init__(self, merge_gap=MERGE_GAP):
        self.merge_gap = merge_gap
        self.previous = None
        self.events = []
        self.steps = 0
        self._last_step_at = {}
        self._last_signature = {}

    def observe(self, sample, now):
        if self.previous is None:
            self.previous = sample
            return []
        found = diff_capabilities(self.previous, sample)
        self.previous = sample
        detected = []
        for capability, detail in found:
            event = {"capabilityId": capability, "at": now, "detail": detail}
            self.events.append(event)
            if capability in _QUALIFIERS:
                event["startsStep"] = False
                self._last_step_at[capability] = now
                detected.append(event)
                continue
            last_at = self._last_step_at.get(capability)
            signature = _step_signature(capability, detail)
            changed = signature != self._last_signature.get(capability)
            if last_at is None or changed or now - last_at > self.merge_gap:
                self.steps += 1
                event["startsStep"] = True
            else:
                event["startsStep"] = False
            self._last_step_at[capability] = now
            self._last_signature[capability] = signature
            detected.append(event)
        return detected

    def used(self):
        """本次实练真正用过的能力（按首次出现排序，去重）。"""
        order = []
        for event in self.events:
            if event["capabilityId"] not in order:
                order.append(event["capabilityId"])
        return order

    def report(self):
        return {
            "capabilities": self.used(),
            "steps": self.steps,
            "events": [{"capabilityId": e["capabilityId"], "at": e["at"],
                        "startsStep": e["startsStep"]} for e in self.events],
        }
