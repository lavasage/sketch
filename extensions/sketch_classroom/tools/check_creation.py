"""用两份独立课堂副本验证结业创作。可在 -- 后指定保留成图与工程的输出目录。"""

import hashlib
import json
import shutil
import sys
import tempfile
import uuid
from pathlib import Path

import bpy
from mathutils import Vector

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "extensions"))
from sketch_classroom import creation, frame, roles, runner

TEMPLATE = ROOT / "apps/web/public/blender-lessons/studio-room-creation.blend"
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
    scene = bpy.context.scene
    props = bpy.data.collections["静物柜道具"].objects
    environment = bpy.data.collections["画室环境"].objects
    cabinets = {environment[name] for name in ("后墙连排静物柜", "左墙连排静物柜", "右墙连排静物柜")}
    board = environment["静物台背板"]
    assert len(props) == 24
    assert all(obj.hide_select and all(obj.lock_location) for obj in environment)
    bpy.context.view_layer.update()
    graph = bpy.context.evaluated_depsgraph_get()
    occupied = {cabinet: set() for cabinet in cabinets}
    for obj in props:
        assert not obj.hide_select and not any((*obj.lock_location, *obj.lock_rotation, *obj.lock_scale))
        bottom = min((obj.matrix_world @ v.co).z for v in obj.data.vertices)
        assert abs(bottom - obj.location.z) < 1e-5, obj.name
        # Cast against joinery alone; the underside of a vessel touches its shelf.
        supports = []
        for cabinet in cabinets:
            origin = cabinet.matrix_world.inverted() @ (obj.location + Vector((0, 0, .005)))
            hit, top, _, _ = cabinet.ray_cast(origin, Vector((0, 0, -1)), distance=.006, depsgraph=graph)
            if hit and abs((cabinet.matrix_world @ top).z - bottom) < 1e-5:
                supports.append(cabinet)
        assert len(supports) == 1, obj.name
        occupied[supports[0]].add(round(bottom, 2))
    assert all(len(levels) == 3 for levels in occupied.values())
    # Cast actual camera rays, including all edges. The student sees only the
    # subjects, their cloth and the matte panel; its upper corners fill the frame.
    camera = scene.camera
    upper_right, lower_right, lower_left, upper_left = camera.data.view_frame(scene=scene)
    allowed = {front, middle, back, board, subjects["drape"]}
    for iy in range(11):
        for ix in range(13):
            local = lower_left.lerp(lower_right, ix / 12).lerp(upper_left.lerp(upper_right, ix / 12), iy / 10)
            direction = camera.matrix_world.to_quaternion() @ local.normalized()
            hit, _, _, _, obj, _ = scene.ray_cast(graph, camera.location, direction)
            assert hit and obj in allowed, (ix, iy, obj and obj.name)
            if iy == 10:
                assert obj == board, (ix, obj.name)
    bowl = props["浅口瓷碗"]
    placed = bowl.copy()
    props.link(placed)
    placed.name = "我摆放的瓷碗"
    placed.location = (.21, .12, 0)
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
    scene = bpy.context.scene
    assert tuple(round(value, 2) for value in scene.objects["我摆放的瓷碗"].location) == (.21, .12, 0)
    assert scene.objects["浅口瓷碗"].location.y > 1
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
