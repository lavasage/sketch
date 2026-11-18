"""按关卡配置重建光影单元场景、导出协议快照并渲染对照图。

用法（Windows，Git Bash）：
  blender -b <light.blend> --python render-levels.py -- <levels.json> <outdir>

做三件事：
1. 读关卡 JSON，按 template.objects 与各关 overrides 还原起始状态；
2. 按各关 solution 还原解出状态；
3. 导出两份快照（协议 id）供 tools/verify.mjs 对账，同时渲染起始／解出各一张 PNG。

覆盖值口径：
  { "<id>": { "location": [x,y,z] } }              对象位移
  { "<id>": { "light": { "energy": 12.5 } } }      灯参数（写入快照的 lights 段）
"""

import json
import math
import os
import sys

import bpy
from mathutils import Vector

args = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
if len(args) < 2:
    raise SystemExit("需要 <levels.json> <outdir>")
LEVELS_PATH, OUTDIR = args[0], args[1]
os.makedirs(OUTDIR, exist_ok=True)

with open(LEVELS_PATH, encoding="utf-8") as fh:
    doc = json.load(fh)

# 协议稳定 id ↔ .blend 对象名
ID_TO_OBJECT = {
    "key-light": "Key Light",
    "fill-light": "Fill Light",
    "shape-cube": "Cube",
    "shape-sphere": "Sphere",
    "camera-main": "Camera",
    "ground": "Ground",
}

scn = bpy.context.scene
scn.render.resolution_x = 1200
scn.render.resolution_y = 675
try:
    scn.eevee.taa_render_samples = 24
except Exception:
    pass


def obj_by_id(object_id):
    return bpy.data.objects[ID_TO_OBJECT[object_id]]


def apply_patch(patch):
    for object_id, changes in (patch or {}).items():
        o = obj_by_id(object_id)
        if "location" in changes:
            o.location = Vector(changes["location"])
        if "rotation" in changes:
            o.rotation_euler = Vector(changes["rotation"])
        if "light" in changes:
            for key, value in changes["light"].items():
                setattr(o.data, key, value)


def snapshot():
    objects = {}
    lights = {}
    for object_id in ID_TO_OBJECT:
        o = obj_by_id(object_id)
        objects[object_id] = {
            "location": [round(v, 6) for v in o.location],
            "rotationQuaternion": [round(v, 6) for v in o.matrix_world.to_quaternion()],
            "scale": [round(v, 6) for v in o.scale],
        }
        if o.type == "LIGHT":
            lights[object_id] = {"energy": round(o.data.energy, 6), "size": round(o.data.size, 6)}
    return {
        "templateId": doc["template"]["templateId"],
        "templateVersion": doc["template"]["templateVersion"],
        "objects": objects,
        "lights": lights,
    }


def material(name, rgb, strength=2.2):
    m = bpy.data.materials.get(name)
    if m:
        return m
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    emi = nt.nodes.new("ShaderNodeEmission")
    emi.inputs["Color"].default_value = (*rgb, 1)
    emi.inputs["Strength"].default_value = strength
    nt.links.new(emi.outputs[0], out.inputs[0])
    return m


def hex_rgb(value):
    value = value.lstrip("#")
    return tuple(int(value[i : i + 2], 16) / 255.0 for i in (0, 2, 4))


def quad(name, x0, y0, x1, y1, rgb, z=0.012):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata([(x0, y0, z), (x1, y0, z), (x1, y1, z), (x0, y1, z)], [], [(0, 1, 2, 3)])
    mesh.update()
    o = bpy.data.objects.new(name, mesh)
    scn.collection.objects.link(o)
    o.data.materials.append(material("M_" + name, rgb))
    o.visible_shadow = False
    return o


# 先用一个不显示的对象名，避免和 .blend 里的对象重名
def clear_overlays():
    for o in list(bpy.data.objects):
        if o.name.startswith("OVL_"):
            bpy.data.objects.remove(o, do_unlink=True)


def draw_overlays(overlays):
    clear_overlays()
    for i, item in enumerate(overlays):
        rgb = hex_rgb(item.get("color", "#ff0000"))
        if item["kind"] == "rect":
            cx, cy = item["center"]
            w, h = item["size"]
            t = 0.035
            quad(f"OVL_{i}_s", cx - w / 2, cy - h / 2, cx + w / 2, cy - h / 2 + t, rgb)
            quad(f"OVL_{i}_n", cx - w / 2, cy + h / 2 - t, cx + w / 2, cy + h / 2, rgb)
            quad(f"OVL_{i}_w", cx - w / 2, cy - h / 2, cx - w / 2 + t, cy + h / 2, rgb)
            quad(f"OVL_{i}_e", cx + w / 2 - t, cy - h / 2, cx + w / 2, cy + h / 2, rgb)
        elif item["kind"] == "line":
            x0, y0 = item["from"]
            x1, y1 = item["to"]
            t = 0.02
            if abs(y1 - y0) < 1e-9:  # 水平线，做成虚线段
                step = 0.22
                x = min(x0, x1)
                index = 0
                while x < max(x0, x1):
                    quad(f"OVL_{i}_{index}", x, y0 - t, min(x + step * 0.6, max(x0, x1)), y0 + t, rgb)
                    x += step
                    index += 1
            else:
                quad(f"OVL_{i}", x0 - t, min(y0, y1), x0 + t, max(y0, y1), rgb)


def render(path):
    scn.render.filepath = path
    bpy.ops.render.render(write_still=True)


report = {"template": snapshot(), "levels": []}

# 出厂状态留底，关卡之间要还原，避免互相串味
FACTORY = {}
for object_id in ID_TO_OBJECT:
    o = obj_by_id(object_id)
    FACTORY[object_id] = {
        "location": o.location.copy(),
        "rotation": o.rotation_euler.copy(),
        "energy": o.data.energy if o.type == "LIGHT" else None,
        "size": o.data.size if o.type == "LIGHT" else None,
    }


def restore_factory():
    for object_id, values in FACTORY.items():
        o = obj_by_id(object_id)
        o.location = values["location"].copy()
        o.rotation_euler = values["rotation"].copy()
        if o.type == "LIGHT":
            o.data.energy = values["energy"]
            o.data.size = values["size"]


for level in doc["levels"]:
    apply_patch(level["scene"].get("overrides"))
    start = snapshot()
    draw_overlays(level["scene"].get("overlays", []))
    render(os.path.join(OUTDIR, f"{level['id']}-start.png"))

    apply_patch(level.get("solution"))
    solved = snapshot()
    render(os.path.join(OUTDIR, f"{level['id']}-solved.png"))

    report["levels"].append({"id": level["id"], "start": start, "solved": solved})
    restore_factory()

print("LEVELS_JSON_BEGIN")
print(json.dumps(report, ensure_ascii=False))
print("LEVELS_JSON_END")
