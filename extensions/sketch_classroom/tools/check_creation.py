"""用两份独立课堂副本验证结业创作。可在 -- 后指定保留成图与工程的输出目录。"""

import hashlib
import json
import shutil
import sys
import tempfile
import uuid
from pathlib import Path

import bpy

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "extensions"))
from sketch_classroom import creation, frame, roles, runner

TEMPLATE = ROOT / "apps/web/public/blender-lessons/studio-room-structure.blend"
OUTPUT = Path(sys.argv[sys.argv.index("--") + 1]) if "--" in sys.argv else Path(tempfile.mkdtemp())
SESSION = str(uuid.uuid4())


def command(kind, path, attempt, lesson=creation.LESSON, **kwargs):
    return dict(type=kind, sessionId=SESSION, attemptId=attempt, commandId=str(uuid.uuid4()),
                exercisePath=str(path), lessonId=lesson, **kwargs)


def run(cmd):
    result = runner.run_command(cmd)
    assert result.ok, (result.code, result.message)
    return result.result


def sample(folder):
    folder.mkdir(parents=True, exist_ok=True)
    working = folder / "work.blend"
    attempt = str(uuid.uuid4())
    shutil.copyfile(TEMPLATE, working)
    bpy.ops.wm.open_mainfile(filepath=str(working))
    opening = command("open_exercise", working, attempt)
    run(opening)
    subjects = {obj.get("sketch_role"): obj for obj in bpy.context.scene.objects}
    front, middle, back = [subjects[key] for key in ("front", "middle", "back")]
    assert all(not obj.hide_select and not any(obj.lock_location) for obj in (front, middle, back, subjects["camera-main"], subjects["key-light"], subjects["fill-light"]))
    assert [obj.get("sketch_asset_id") for obj in (front, middle, back)] == [
        "asset-apple", "asset-pottery-jar", "asset-book",
    ]
    # Free creation permits removing a starter and replacing it with a different subject.
    bpy.data.objects.remove(front, do_unlink=True)
    bpy.ops.mesh.primitive_cone_add(radius1=.07, depth=.14, location=(-.14, -.03, .07))
    bpy.context.object.name = "我的纸锥"
    scene = bpy.context.scene
    bpy.data.objects.remove(subjects["key-light"], do_unlink=True)
    camera = scene.camera.copy()
    scene.collection.objects.link(camera)
    camera.name = "自由取景"
    bpy.data.objects.remove(scene.camera, do_unlink=True)
    scene.camera = camera
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 4
    final = command("read_scene", working, attempt, stepId="submit", creationRenderPath=str(folder / "final.png"),
                    creationProjectPath=str(folder / "final.blend"))
    wrong_target = folder / "wrong-attempt.png"
    wrong = runner.run_command({**final, "attemptId": str(uuid.uuid4()), "creationRenderPath": str(wrong_target)})
    assert not wrong.ok and wrong.code == "different_project"
    assert not wrong_target.exists()
    run(command("read_scene", working, attempt, stepId="compose"))
    bpy.ops.wm.open_mainfile(filepath=str(working))
    run(opening)
    assert bpy.context.scene.objects.get("我的纸锥")
    assert not any(obj.get("sketch_role") == "front" for obj in bpy.context.scene.objects)
    receipt = run(final)
    for kind, name in (("render", "final.png"), ("project", "final.blend")):
        assert receipt["creationDigests"][kind] == hashlib.sha256((folder / name).read_bytes()).hexdigest()
    result = receipt["snapshot"]
    identity = {"attemptId": attempt, "commandId": final["commandId"], "creationDigests": receipt["creationDigests"]}
    (folder / "submission.json").write_text(json.dumps(identity, indent=2), encoding="utf-8")
    (folder / "snapshot.json").write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    assert frame._png_size(str(folder / "final.png")) == (960, 720)
    image = bpy.data.images.load(str(folder / "final.png"))
    assert tuple(image.size) == (960, 720)
    png = (folder / "final.png").read_bytes()
    assert final["commandId"].encode() in png and attempt.encode() in png
    assert bpy.data.filepath == str(working)
    assert creation.SUBMISSION not in bpy.context.scene
    bpy.ops.wm.open_mainfile(filepath=str(folder / "final.blend"))
    assert bpy.context.scene[creation.OWNER] == attempt and bpy.context.scene[creation.SUBMISSION] == final["commandId"]
    assert runner.run_command(command("open_exercise", working, attempt, "space-05-finish")).code == "unsaved_changes"
    bpy.ops.wm.read_factory_settings(use_empty=True)
    print("PASS real PNG, editable blend, free subjects, resume and ownership", flush=True)


sample(OUTPUT)
