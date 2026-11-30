"""重做 04-4 指定操作，检查世界网格并渲染对照原件。

blender -b --factory-startup --python-exit-code 1 --python check_structure_comparison.py \
  -- <结构模板.blend> <对照.png> [解压的插件上一级目录]
"""

import json
import sys
import uuid
from pathlib import Path

import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree

template, output, *addon = sys.argv[sys.argv.index("--") + 1:]
output = Path(output).resolve()
sys.path.insert(0, addon[0] if addon else str(Path(__file__).resolve().parents[2]))
from sketch_classroom import api, roles, student_objects


def world_vertices(obj):
    return [obj.matrix_world @ vertex.co for vertex in obj.data.vertices]


def tree(obj):
    return BVHTree.FromPolygons(world_vertices(obj), [tuple(face.vertices) for face in obj.data.polygons])


def add_primitive(operator, dimensions, location):
    operator(location=location)
    obj = bpy.context.object
    obj.dimensions = dimensions
    return obj


assert bpy.app.version[:3] == (4, 5, 16)
bpy.ops.wm.open_mainfile(filepath=str(Path(template).resolve()))
scene = bpy.context.scene
lesson = "structure-04-bull"
roles.set_practice_lesson(lesson)
# 前三步的保守外框，涵盖绑定作品在正视图里的整段横向投影。
mesh = bpy.ops.mesh
prior_work = []
for role, operator, dimensions, location in (
    ("lamp-base", mesh.primitive_cube_add, (0.14, 0.14, 0.03), (0, -0.12, 0.015)),
    ("lamp-rod", mesh.primitive_cylinder_add, (0.03, 0.03, 0.20), (0, -0.12, 0.13)),
    ("lamp-shade", mesh.primitive_cone_add, (0.16, 0.16, 0.10), (0, -0.12, 0.25)),
    ("jar", mesh.primitive_cylinder_add, (0.1725, 0.1725, 0.20), (0.24, -0.04, 0.10)),
    ("book", mesh.primitive_cube_add, (0.16, 0.22, 0.03), (-0.24, 0.04, 0.015)),
):
    obj = add_primitive(operator, dimensions, location)
    obj["sketch_role"] = role
    prior_work.append(obj)
student_objects.ensure_requested_subjects(scene, lesson)
vase = next(obj for obj in scene.objects if obj.get("sketch_role") == "asset-vase")
vase.hide_set(True)
belly = add_primitive(mesh.primitive_uv_sphere_add, (0.14, 0.14, 0.15), (0.44, 0.14, 0.075))
neck = add_primitive(mesh.primitive_cylinder_add, (0.062, 0.062, 0.06), (0.44, 0.14, 0.17))
vase.hide_set(False)
bpy.context.view_layer.update()

reference = tree(vase)
overlaps = [len(reference.overlap(tree(part))) for part in (belly, neck)]
gap = min(vertex.x for vertex in world_vertices(vase)) - max(
    vertex.x for part in (belly, neck) for vertex in world_vertices(part)
)
assert vase.visible_get() and not vase.hide_render and overlaps == [0, 0] and gap >= 0.09, (overlaps, gap)
prior_right = max(vertex.x for obj in prior_work for vertex in world_vertices(obj))
front_gap = min(vertex.x for obj in (belly, neck, vase) for vertex in world_vertices(obj)) - prior_right
assert front_gap >= 0.04, front_gap
snapshot = roles.snapshot(str(uuid.uuid4()), str(uuid.uuid4()))
output.parent.mkdir(parents=True, exist_ok=True)
output.with_suffix(".json").write_text(json.dumps(snapshot, ensure_ascii=False), encoding="utf-8")
print(f"PASS Blender {bpy.app.version_string}, plugin {api.ADDON_VERSION}; "
      f"reference/part polygon overlaps {overlaps}, X clearance {gap:.4f} m; "
      f"front-view clearance from prior work {front_gap:.4f} m", flush=True)

# 用近似正视的相机拍同一份场景。圆柱侧面与球腹平滑着色，保留圆柱的端面边。
for part in (belly, neck):
    for face in part.data.polygons:
        face.use_smooth = part == belly or len(face.vertices) == 4
    mat = bpy.data.materials.new("概括体块")
    mat.diffuse_color = (0.67, 0.61, 0.51, 1) if part == belly else (0.50, 0.40, 0.28, 1)
    part.data.materials.append(mat)

camera = scene.camera
camera.location = (0.56, -0.9, 0.39)
camera.rotation_euler = (Vector((0.56, 0.14, 0.102)) - camera.location).to_track_quat("-Z", "Y").to_euler()
camera.data.type = "ORTHO"
camera.data.ortho_scale = 0.45
camera.data.dof.use_dof = False
scene.render.engine = "CYCLES"
scene.cycles.samples = 24
scene.cycles.use_denoising = True
scene.render.resolution_x, scene.render.resolution_y = 1200, 780
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = "PNG"
scene.render.filepath = str(output)
bpy.ops.render.render(write_still=True)
assert output.is_file()
