"""后台核对 0.2.27：认物合页、预置方体、检查后角色落盘。"""

import json
import sys
import tempfile
import uuid
from pathlib import Path

import bpy

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from sketch_classroom import roles, runner
from sketch_classroom.student_objects import ROLE_ATTR, SETUP_ATTR, ensure_requested_subjects


def main():
    scene = bpy.context.scene
    scene["sketch_template_id"] = "light"
    scene["sketch_template_version"] = 1
    cube = bpy.data.objects.new("方体", bpy.data.meshes.new("方体"))
    sphere = bpy.data.objects.new("球体", bpy.data.meshes.new("球体"))
    key = bpy.data.objects.new("主光", None)
    camera = bpy.data.objects.new("相机", bpy.data.cameras.new("相机"))
    for obj in (cube, sphere, key, camera):
        scene.collection.objects.link(obj)
    cube[ROLE_ATTR] = "shape-cube"
    sphere[ROLE_ATTR] = "shape-sphere"
    key[ROLE_ATTR] = "key-light"
    camera[ROLE_ATTR] = "camera-main"
    scene.camera = camera
    scene["sketch_studio_objects"] = {
        "shape-cube": cube,
        "shape-sphere": sphere,
        "key-light": key,
        "camera-main": camera,
    }
    roles.set_practice_lesson("studio-01-walk-around")
    shot = roles.snapshot(str(uuid.uuid4()), str(uuid.uuid4()))
    observation = shot["studioObservation"]
    roles_found = {item["role"] for item in observation["objects"]}
    assert "shape-cube" in roles_found and "shape-sphere" in roles_found, observation
    assert observation["selectedRole"] is None
    assert "viewportCardinal" in shot or shot.get("viewport") is None

    scene[SETUP_ATTR] = json.dumps({
        "objects": [{
            "role": "subject-cube",
            "primitive": "cube",
            "location": [0.1, 0.2, 0.12],
        }],
        "isolate": ["subject-cube"],
    })
    ensure_requested_subjects(scene)
    subject = next(obj for obj in scene.objects if obj.get(ROLE_ATTR) == "subject-cube")
    assert subject is not cube
    runner._collapse_file_browser()

    directory = Path(tempfile.mkdtemp())
    path = directory / "exercise.blend"
    bpy.ops.wm.save_as_mainfile(filepath=str(path))
    subject["sketch_role"] = "subject-cube"
    scene["sketch_checked"] = "kept"
    runner._persist_classroom_file()
    bpy.ops.wm.open_mainfile(filepath=str(path))
    reopened = bpy.context.scene
    assert reopened.get("sketch_checked") == "kept"
    assert any(obj.get(ROLE_ATTR) == "subject-cube" for obj in reopened.objects)
    print("rework 0.2.27 headless checks passed")


if __name__ == "__main__":
    main()
