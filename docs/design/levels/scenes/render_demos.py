"""受控示范图：明暗的单灯位移对照、走进画室的三视角。

用法（Windows，Git Bash）：

  blender -b <still-life.blend> --factory-startup --python render_demos.py -- \
      --out <dir> --report <out.json>

控制变量写在代码里，换图之前先看这一节：

- **明暗两图**：同一相机、同一曝光、同一组静物与辅光，只把主光沿第一关允许的方向
  （世界 Y）从起点挪到解出位置。两图的主光位置、能量都记进报告，可逐位复跑。
- **三视角**：静物与灯光一律不动，只把相机绕静物转到正面、斜侧、侧面三个方位，
  半径与高度不变，镜头固定 42 mm。
- 画面里不烧字。制品靠文件名与报告里的 `label`（`Blender 教学示范`）标识，
  由网页在正文与图注里注明生成来源。

口径依据：课程素材分工 `docs/design/course/reference-materials.md` 的「受控对照与真实练习」。
"""

import json
import math
import os
import sys

import bpy
from mathutils import Vector

ARGS = sys.argv[sys.argv.index("--") + 1 :]
parsed = {"out": ".", "report": None}
index = 0
while index < len(ARGS):
    parsed[ARGS[index].lstrip("-")] = ARGS[index + 1]
    index += 2
OUT_DIR = os.path.abspath(parsed["out"])
LABEL = "Blender 教学示范"

# 与 build_studio.py 的 STILL_CAMERA 同源：半径、高度、目标点一致，只改方位角。
TARGET = Vector((0.0, 1.0, 0.9))
RADIUS = 9.6
HEIGHT = 3.8
LENS = 42.0
VIEWS = (
    ("front", 0.0, "正面"),
    ("oblique", 35.0, "斜侧"),
    ("side", 75.0, "侧面"),
)

# 第一关起点与解出位置（light-unit.levels.json）：只动 Y。
KEY_START = (-3.0, -3.2, 4.9)
KEY_MOVED = (-3.0, 3.3, 4.9)


def role(name):
    for obj in bpy.context.scene.objects:
        if obj.get("sketch_role") == name:
            return obj
    raise SystemExit("场景里没有 %s" % name)


def setup(width=1200, height=900, samples=48):
    scene = bpy.context.scene
    scene.render.resolution_x = width
    scene.render.resolution_y = height
    scene.render.resolution_percentage = 100
    scene.render.engine = "BLENDER_EEVEE_NEXT"
    scene.render.film_transparent = False
    scene.render.use_freestyle = False
    scene.render.image_settings.file_format = "JPEG"
    scene.render.image_settings.quality = 92
    try:
        scene.eevee.taa_render_samples = samples
    except Exception:
        pass
    return scene


def render(path):
    bpy.context.scene.render.filepath = path
    bpy.ops.render.render(write_still=True)


def camera_state(camera):
    location, rotation, _ = camera.matrix_world.decompose()
    return {
        "location": [round(float(value), 6) for value in location],
        "rotationQuaternion": [
            round(float(rotation.w), 6),
            round(float(rotation.x), 6),
            round(float(rotation.y), 6),
            round(float(rotation.z), 6),
        ],
        "lens": float(camera.data.lens),
        "sensorWidth": float(camera.data.sensor_width),
    }


def place_camera(camera, azimuth_deg):
    angle = math.radians(azimuth_deg)
    camera.location = TARGET + Vector((math.sin(angle) * RADIUS, -math.cos(angle) * RADIUS, HEIGHT - TARGET.z))
    camera.rotation_mode = "XYZ"
    camera.rotation_euler = (TARGET - camera.location).to_track_quat("-Z", "Y").to_euler("XYZ")
    camera.data.lens = LENS
    bpy.context.view_layer.update()


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    scene = setup()
    camera = role("camera-main")
    key = role("key-light")
    fill = role("fill-light")
    original_camera = camera_state(camera)
    original_key = list(key.location)
    exposure = float(scene.view_settings.exposure)

    # ---- 明暗：同一相机，只挪主光
    place_camera(camera, 0.0)
    light_shots = []
    for suffix, location, note in (("start", KEY_START, "起点"), ("moved", KEY_MOVED, "主光沿 Y 移到解出位置")):
        key.location = location
        bpy.context.view_layer.update()
        path = os.path.join(OUT_DIR, "light-key-%s.jpg" % suffix)
        render(path)
        light_shots.append(
            {
                "file": os.path.basename(path),
                "note": note,
                "keyLight": {
                    "location": [round(float(value), 6) for value in key.location],
                    "energy": float(key.data.energy),
                    "size": float(key.data.size),
                },
            }
        )

    # ---- 走进画室：灯光与静物不动，只换方位
    key.location = original_key
    view_shots = []
    for suffix, azimuth, title in VIEWS:
        place_camera(camera, azimuth)
        path = os.path.join(OUT_DIR, "studio-view-%s.jpg" % suffix)
        render(path)
        view_shots.append(
            {
                "file": os.path.basename(path),
                "title": title,
                "azimuthDeg": azimuth,
                "camera": camera_state(camera),
            }
        )

    # 还原，别把还原步骤留给下一次调用
    place_camera(camera, 0.0)
    camera.location = original_camera["location"]
    key.location = original_key
    bpy.context.view_layer.update()

    document = {
        "label": LABEL,
        "source": "docs/design/levels/scenes/build_studio.py --variant still-life",
        "control": {
            "resolution": [scene.render.resolution_x, scene.render.resolution_y],
            "engine": scene.render.engine,
            "exposure": exposure,
            "fillLight": {"energy": float(fill.data.energy), "size": float(fill.data.size)},
            "camera": original_camera,
            "note": "明暗两图只改主光位置；三视角只改相机方位角，半径与高度不变。"
            "明暗起点与正面视角是同一机位、同一灯光，两张图逐像素一致，不是重复出图。",
        },
        "lightPair": light_shots,
        "views": view_shots,
    }
    report_path = parsed["report"] or os.path.join(OUT_DIR, "demos-report.json")
    with open(os.path.abspath(report_path), "w", encoding="utf-8") as handle:
        json.dump(document, handle, ensure_ascii=False, indent=1)
    print("DEMOS_JSON_BEGIN")
    print(json.dumps({"files": [item["file"] for item in light_shots + view_shots]}, ensure_ascii=False))
    print("DEMOS_JSON_END")


main()
