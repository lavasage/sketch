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


def material(obj):
    return next(node for node in obj.active_material.node_tree.nodes if node.type == "BSDF_PRINCIPLED")


def finish_space_and_open_creation(folder, upstream, working, attempt):
    scene = bpy.context.scene
    checkpoint = folder / "space-checkpoint.blend"
    run(command("read_scene", upstream, str(uuid.uuid4()), "space-05-finish", spaceCheckpointPath=str(checkpoint)))
    shutil.copyfile(checkpoint, working)

    png = folder / "student-space.png"
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 1
    scene.render.resolution_percentage = 8
    scene.render.filepath = str(png)
    assert "FINISHED" in bpy.ops.render.render(write_still=True)
    assert frame._png_size(str(png))

    personal = folder / "student-space.blend"
    assert "FINISHED" in bpy.ops.wm.save_as_mainfile(filepath=str(personal), copy=True)
    assert Path(bpy.data.filepath) == upstream
    personal_digest = hashlib.sha256(personal.read_bytes()).digest()
    checkpoint_digest = hashlib.sha256(checkpoint.read_bytes()).digest()
    before = {obj.get("sketch_role"): (obj.name, tuple(obj.location), len(obj.data.vertices))
              for obj in scene.objects if obj.get("sketch_role") in ("front", "middle", "back")}
    opened = run(command("open_exercise", working, attempt))
    assert Path(bpy.data.filepath) == working
    after = {obj.get("sketch_role"): (obj.name, tuple(obj.location), len(obj.data.vertices))
             for obj in bpy.context.scene.objects if obj.get("sketch_role") in before}
    assert len(before) == 3 and before == after
    assert hashlib.sha256(personal.read_bytes()).digest() == personal_digest
    assert hashlib.sha256(checkpoint.read_bytes()).digest() == checkpoint_digest

    bpy.ops.wm.open_mainfile(filepath=str(personal))
    personal_object = next(obj for obj in bpy.context.scene.objects if obj.get("sketch_role") == "front")
    personal_object.location.x += 0.01
    denied = runner.run_command(command("open_exercise", working, attempt))
    assert not denied.ok and denied.code == "unsaved_changes"
    assert Path(bpy.data.filepath) == personal and roles.template_identity() is not None
    assert hashlib.sha256(personal.read_bytes()).digest() == personal_digest
    bpy.ops.wm.open_mainfile(filepath=str(working))
    print("PASS 07-5 PNG + Save Copy → 08; inherited all three roles; edited personal copy blocked", flush=True)
    return opened["snapshot"]


def sample(folder, carry):
    folder.mkdir(parents=True, exist_ok=True)
    working = folder / "work.blend"
    upstream = folder / "space.blend"
    attempt = str(uuid.uuid4())
    opening = command("open_exercise", working, attempt)
    if carry:
        shutil.copyfile(TEMPLATE, upstream)
        bpy.ops.wm.open_mainfile(filepath=str(upstream))
        run(command("open_exercise", upstream, str(uuid.uuid4()), "space-05-finish"))
        initial = finish_space_and_open_creation(folder, upstream, working, attempt)
        upstream_digest = hashlib.sha256(upstream.read_bytes()).digest()
    else:
        shutil.copyfile(TEMPLATE, working)
        # 后台新建空窗同样报告 is_dirty。直开样本从已打开的副本开始。
        bpy.ops.wm.open_mainfile(filepath=str(working))
        initial = run(opening)["snapshot"]
    assert initial["lights"]["key-light"]["energy"] == initial["lights"]["fill-light"]["energy"]
    subjects = {obj.get("sketch_role"): obj for obj in bpy.context.scene.objects}
    front, middle, back = [subjects[key] for key in ("front", "middle", "back")]
    assert all(not obj.hide_select and not any(obj.lock_location) for obj in (front, middle, back, subjects["camera-main"], subjects["key-light"], subjects["fill-light"]))
    if carry:
        assert [obj.get("sketch_asset_id") for obj in (front, middle, back)] == [
            "asset-book", "asset-pottery-jar", "asset-vase",
        ]
        camera = subjects["camera-main"]
        camera.location = (0.12, -1.4, 0.56)
        creation._aim(camera, (0, 0, 0.12))
        camera.data.lens = 52
        subjects["key-light"].location = (-0.70, -0.55, 0.95)
        creation._aim(subjects["key-light"], (0, 0, 0.10))
    else:
        assert [obj.get("sketch_asset_id") for obj in (front, middle, back)] == [
            "asset-apple", "asset-pottery-jar", "asset-book",
        ]
        front.location.y -= 0.12
        back.location.y += 0.12
    subjects["fill-light"].data.energy = 24 if carry else 30
    material(front).inputs["Roughness"].default_value = 0.18
    material(middle).inputs["Roughness"].default_value = 0.78
    material(front).inputs["Base Color"].default_value = (0.33, 0.08, 0.05, 1) if not carry else (0.05, 0.10, 0.17, 1)
    material(middle).inputs["Base Color"].default_value = (0.68, 0.49, 0.31, 1) if not carry else (0.32, 0.46, 0.49, 1)
    scene = bpy.context.scene
    scene.render.resolution_x, scene.render.resolution_y = 960, 720
    if carry:
        scene.render.engine = "CYCLES"
        scene.cycles.samples = 12
        scene.cycles.use_denoising = True
    final = command("read_scene", working, attempt, stepId="submit", creationRenderPath=str(folder / "final.png"),
                    creationProjectPath=str(folder / "final.blend"))
    wrong_target = folder / "wrong-attempt.png"
    wrong = runner.run_command({**final, "attemptId": str(uuid.uuid4()), "creationRenderPath": str(wrong_target)})
    assert not wrong.ok and wrong.code == "different_project"
    assert not wrong_target.exists()
    for role in ("front", "fill-light"):
        subjects[role].hide_render = True
    negative = run(command("read_scene", working, attempt, stepId="contrast"))["snapshot"]
    assert not next(obj for obj in negative["added"] if obj["role"] == "front")["renderVisible"]
    assert "fill-light" not in negative["lights"]
    for role in ("front", "fill-light"):
        subjects[role].hide_render = False
    run(command("read_scene", working, attempt, stepId="compose"))
    # 用真正的文件重开来覆盖暂停／重启，再走一次开练，确保已有调整不被初始化覆盖。
    bpy.ops.wm.open_mainfile(filepath=str(working))
    resumed = run(opening)["snapshot"]
    assert resumed["lights"]["fill-light"]["energy"] in (24, 30)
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
    if carry:
        assert hashlib.sha256(upstream.read_bytes()).digest() == upstream_digest
    print("PASS", folder.name, "real PNG, editable blend, resume, visibility and ownership", flush=True)


for theme, inherited in (("morning-pottery", False), ("blue-study", True)):
    sample(OUTPUT / theme, inherited)

