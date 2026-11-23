"""隔离的后台 Blender 进程。逐个读取场景副本并渲染，输出 PNG 时原子换名。"""

import json
import os
import sys
import time
from pathlib import Path

import bpy
from mathutils import Quaternion, Vector


def render(job):
    bpy.ops.wm.open_mainfile(filepath=job["source"], use_scripts=False)
    scene = bpy.context.scene
    output = Path(job["output"])
    temporary = output.with_suffix(".tmp.png")
    camera, data = None, None
    try:
        state = job["view"]
        if state is not None and state["view"]["viewPerspective"] != "CAMERA":
            data = bpy.data.cameras.new("课堂观察相机")
            data.lens = state["lens"]
            data.sensor_width = 36
            if state["view"]["viewPerspective"] == "ORTHO":
                data.type = "ORTHO"
                data.ortho_scale = 36 * state["view"]["viewDistance"] / state["lens"]
            camera = bpy.data.objects.new("课堂观察相机", data)
            scene.collection.objects.link(camera)
            rotation = Quaternion(state["view"]["viewRotation"])
            camera.rotation_mode = "QUATERNION"
            camera.rotation_quaternion = rotation
            camera.location = Vector(state["view"]["viewLocation"]) + rotation @ Vector((0, 0, state["view"]["viewDistance"]))
            scene.camera = camera
        settings = scene.render
        aspect = state["frameAspect"] if camera else settings.resolution_y / settings.resolution_x
        settings.engine = "BLENDER_EEVEE_NEXT"
        eevee = getattr(scene, "eevee", None)
        if eevee is not None and hasattr(eevee, "taa_render_samples"):
            eevee.taa_render_samples = 16
        settings.resolution_x = 1200
        settings.resolution_y = max(1, round(1200 * aspect))
        settings.resolution_percentage = 100
        settings.image_settings.file_format = "PNG"
        settings.filepath = str(temporary)
        settings.use_file_extension = False
        if time.time() > job["deadline"] + 70:
            raise TimeoutError("render deadline")
        bpy.ops.render.render(write_still=True)
        # 20 秒是网页改显示预览的时间，不是把已经渲完的图丢掉的时间。
        if temporary.is_file() and temporary.stat().st_size > 0:
            os.replace(temporary, output)
        else:
            raise RuntimeError("render produced no image")
    finally:
        if camera:
            bpy.data.objects.remove(camera, do_unlink=True)
        if data:
            bpy.data.cameras.remove(data)
        temporary.unlink(missing_ok=True)


for line in sys.stdin:
    job = None
    try:
        job = json.loads(line)
        if time.time() > job["deadline"] + 70:
            raise TimeoutError("queued render deadline")
        render(job)
    except Exception:
        if isinstance(job, dict) and "output" in job:
            Path(job["output"] + ".failed").touch()
