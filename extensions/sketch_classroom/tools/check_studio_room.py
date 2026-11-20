"""P0-48 构图样例的 Blender 后台 QA 驱动。"""

import json
import sys
import time
import uuid
from pathlib import Path

import bpy

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from sketch_classroom import api, roles, runner
from sketch_classroom.student_objects import ROLE_ATTR, SETUP_ATTR


def exercise(base_url, evidence_path):
    instance_id = str(uuid.uuid4())
    version = ".".join(map(str, bpy.app.version[:3]))
    attached = api.attach(base_url, instance_id, roles.document(), version)
    token = attached["accessToken"]
    client = runner.Runner()
    client.configure(base_url, token, instance_id)
    deadline = time.monotonic() + 85
    setup = None
    read = 0
    while time.monotonic() < deadline and read < 4:
        polled = api.poll(base_url, token, instance_id, roles.document())
        command = polled.get("command")
        if command is None:
            time.sleep(0.18)
            continue
        if command["type"] == "read_scene":
            read += 1
            if read == 1:
                assert setup is not None
                target = setup["objects"][0]
                bpy.ops.mesh.primitive_cube_add(location=target["location"])
                cube = bpy.context.object
                cube.location.x += 0.05
                cube.dimensions = target["dimensions"]
                target = setup["objects"][1]
                bpy.ops.mesh.primitive_uv_sphere_add(location=target["location"])
                sphere = bpy.context.object
                sphere.dimensions = target["dimensions"]
                bpy.ops.mesh.primitive_cube_add(size=0.25, location=(0.575, 0.3625, 0.125))
                bpy.ops.mesh.primitive_cylinder_add(radius=0.075, depth=0.15, location=(-0.575, 0.125, 0.075))
                bpy.ops.mesh.primitive_cone_add(radius1=0.075, depth=0.15, location=(0.50, 0.10, 0.075))
                bpy.ops.mesh.primitive_plane_add(size=0.10, location=(0.0, 0.375, 0.0025))
            elif read == 2:
                assert cube[ROLE_ATTR] == "subject-cube"
                assert sphere[ROLE_ATTR] == "subject-sphere"
                assert not cube.hide_select and not sphere.hide_select
                cube.location = setup["objects"][0]["location"]
            elif read == 3:
                sphere.name = "学生改名的前景球"
                sphere.location.x = -0.0625
                # Shift+D 的同类副本也会复制自定义属性；原球仍应保留角色。
                duplicate = sphere.copy()
                duplicate.data = sphere.data.copy()
                bpy.context.scene.collection.objects.link(duplicate)
                duplicate.location = setup["objects"][1]["location"]
            elif read == 4:
                assert sphere[ROLE_ATTR] == "subject-sphere"
                assert duplicate.get(ROLE_ATTR) is None
                bpy.data.objects.remove(duplicate, do_unlink=True)
                sphere.location.x = 0.0875
            # 后台模式没有学生视口，QA 在这条链路只验数值与 HTTP 回执。
            command.pop("framePath", None)
        client.queue.put(("poll", {"command": command}))
        client.pump()
        _, receipt = client.outbox.get_nowait()
        api.send_receipt(base_url, token, receipt)
        if receipt["outcome"] != "succeeded":
            raise RuntimeError(receipt["error"])
        if command["type"] == "open_exercise":
            setup = json.loads(bpy.context.scene[SETUP_ATTR])
            Path(evidence_path).write_text(json.dumps(setup), encoding="utf-8")
    assert read == 4, "没有收到全部四次 read_scene"


if __name__ == "__main__":
    exercise(*sys.argv[sys.argv.index("--") + 1:])
