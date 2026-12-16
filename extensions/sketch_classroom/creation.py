"""学生的结业静物与同一次检查的成图、工程副本。"""

import hashlib
import os
import struct
import tempfile
import zlib
from contextlib import ExitStack
from pathlib import Path

import bpy
from mathutils import Vector

from . import roles, still_life, student_objects

LESSON = "creation-01"
OWNER = "sketch_creation_attempt"
SUBMISSION = "sketch_creation_submission"
CAMERA_LOCATION = (0, -1.40, 0.53)
CAMERA_TARGET = (0, 0, 0.105)
CAMERA_LENS = 55
SUBJECTS = (
    ("front", "前景静物", "asset-apple", -0.17),
    ("middle", "中景静物", "asset-pottery-jar", 0.00),
    ("back", "后景静物", "asset-book", 0.17),
)


def require_owner(command):
    if bpy.context.scene.get(OWNER) != command["attemptId"]:
        raise roles.RoleError("different_project", "请从创作单元重新打开自己的这份练习。")


def _material(obj, name):
    """分出可独立编辑的表面，保留静物素材的材质分区。"""
    if obj.data.users > 1:
        obj.data = obj.data.copy()
    if any(obj.data.materials):
        copies = {}
        for slot in obj.material_slots:
            source = slot.material
            if source is not None:
                if source not in copies:
                    copies[source] = source.copy()
                slot.material = copies[source]
        primary = student_objects.primary_material_slot(obj)
        if primary is not None:
            obj.active_material_index = primary
        return
    material = student_objects._make_principled_material(name, roughness=0.55)
    obj.data.materials.clear()
    obj.data.materials.append(material)
    for face in obj.data.polygons:
        face.material_index = 0


def _aim(obj, target):
    obj.rotation_mode = "XYZ"
    obj.rotation_euler = (Vector(target) - obj.location).to_track_quat("-Z", "Y").to_euler()


def prepare(command):
    scene = bpy.context.scene
    if OWNER in scene:
        require_owner(command)
        return
    for role, name, asset_id, x in SUBJECTS:
        obj = still_life.load_object(asset_id, scene.collection)
        still_life.set_real_material(obj, True)
        obj["sketch_role"] = role
        student_objects._place_on_table(scene, obj, (x, 0.0, 0.0))
        obj.name = name
        obj.hide_render = False
        obj.hide_set(False)
        obj.hide_select = False
        obj.lock_location = obj.lock_rotation = obj.lock_scale = (False,) * 3
        _material(obj, name + "材质")
        if role in ("front", "middle"):
            gray = .15 if role == "front" else .48
            material = obj.active_material
            surface = next(node for node in material.node_tree.nodes if node.type == "BSDF_PRINCIPLED")
            material.diffuse_color = surface.inputs["Base Color"].default_value = (gray, gray, gray, 1)
    camera = roles.find_role("camera-main")
    camera.name = "主相机"
    key = roles.find_role("key-light")
    fill = next((obj for obj in scene.objects if obj.type == "LIGHT" and obj.get("sketch_role") == "fill-light"), None)
    if fill is None:
        raise roles.RoleError("object_missing", "画室缺少辅光，请重新打开结业练习。")
    key.name, fill.name = "主光", "辅光"
    key.data.energy, fill.data.energy = 60, 12
    key.data.size = .48
    camera.location = CAMERA_LOCATION
    camera.data.lens = CAMERA_LENS
    _aim(camera, CAMERA_TARGET)
    key.location = (-.80, -.50, .72)
    fill.location = (0.62, -0.45, 0.81)
    for light in (key, fill):
        _aim(light, (0, 0, 0.08))
    scene.render.resolution_x = 960
    scene.render.resolution_y = 720
    scene.render.resolution_percentage = 100
    scene[OWNER] = command["attemptId"]


def _label_png(path, command):
    # 写入标准 tEXt 块，避免把课堂编号画到学生作品上。
    with path.open("r+b") as stream:
        stream.seek(-12, os.SEEK_END)
        end = stream.read()
        if end[4:8] != b"IEND":
            raise ValueError("incomplete PNG")
        stream.seek(-12, os.SEEK_END)
        for key, value in ((OWNER, command["attemptId"]), (SUBMISSION, command["commandId"])):
            text = key.encode("ascii") + b"\0" + value.encode("ascii")
            chunk = b"tEXt" + text
            stream.write(struct.pack(">I", len(text)) + chunk + struct.pack(">I", zlib.crc32(chunk)))
        stream.write(end)


def _shelving(scene):
    """复制和移出的道具仍在原集合中，按柜体局部包围盒识别留在架上的道具。"""
    environment = scene.collection.children.get("画室环境")
    props = scene.collection.children.get("静物柜道具")
    if not environment:
        return
    shelves = []
    for obj in environment.objects:
        if obj.name.endswith("连排静物柜"):
            shelves.append((obj.matrix_world.inverted_safe(), obj.bound_box[0], obj.bound_box[6]))
            yield obj
        elif obj.name.startswith("静物柜照明") and obj.type == "LIGHT":
            yield obj
    if props:
        for obj in props.objects:
            for inverse, low, high in shelves:
                point = inverse @ obj.matrix_world.translation
                if all(a <= x <= b for a, x, b in zip(low, point, high)):
                    yield obj
                    break


def export_work(command):
    require_owner(command)
    scene = bpy.context.scene
    try:
        image = Path(command["creationRenderPath"])
        project = Path(command["creationProjectPath"])
        if image.suffix.lower() != ".png" or project.suffix.lower() != ".blend":
            raise ValueError("invalid export paths")
        image.parent.mkdir(parents=True, exist_ok=True)
        project.parent.mkdir(parents=True, exist_ok=True)
        with ExitStack() as stack:
            image_dir = stack.enter_context(tempfile.TemporaryDirectory(dir=image.parent))
            png = Path(image_dir) / "render.png"
            with tempfile.NamedTemporaryFile(dir=project.parent, prefix=".sketch-", suffix=".blend", delete=False) as staged:
                blend = Path(staged.name)
            blend.unlink()
            stack.callback(blend.unlink, missing_ok=True)
            render = scene.render
            old_path, old_format = render.filepath, render.image_settings.file_format
            hidden = [obj for obj in _shelving(scene) if not obj.hide_render]
            try:
                for obj in hidden:
                    obj.hide_render = True
                render.filepath = str(png)
                render.image_settings.file_format = "PNG"
                if "FINISHED" not in bpy.ops.render.render(write_still=True, scene=scene.name):
                    raise RuntimeError("render cancelled")
            finally:
                for obj in hidden:
                    obj.hide_render = False
                render.filepath = old_path
                render.image_settings.file_format = old_format
            _label_png(png, command)
            # 在最终工程的目录中保存，保留对本地外部素材的相对引用。
            scene[SUBMISSION] = command["commandId"]
            try:
                result = bpy.ops.wm.save_as_mainfile(
                    filepath=str(blend), copy=True, compress=False, relative_remap=True, check_existing=False,
                )
                if "FINISHED" not in result:
                    raise RuntimeError("save cancelled")
            finally:
                del scene[SUBMISSION]
            with png.open("rb") as stream:
                render_hash = hashlib.file_digest(stream, "sha256").hexdigest()
            with blend.open("rb") as stream:
                project_hash = hashlib.file_digest(stream, "sha256").hexdigest()
            os.replace(blend, project)
            os.replace(png, image)
            return {"render": render_hash, "project": project_hash}
    except (KeyError, OSError, ValueError, RuntimeError) as error:
        raise roles.RoleError("save_failed", "作品尚未存好。请检查渲染、相机和可用磁盘空间，再点一次提交。") from error

