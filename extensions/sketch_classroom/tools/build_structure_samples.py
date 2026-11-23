"""结构三关的可开练样件与错误样件（P0-55 标定）。

用法（真实 Blender 后台）：

    blender --background apps/web/public/blender-lessons/studio-room-structure.blend \
        --python extensions/sketch_classroom/tools/build_structure_samples.py -- \
        --out <输出目录>

产物：每关一对 .blend（达标／错误）+ 一份 `snapshots.json`（每份样件的 added 读数，
直接喂 docs/design/levels/tools/score-structure-snapshots.mjs 核对判分）。

坐标口径：台面顶面 z=0，工作区 x ±0.805、y ±0.57、z 0–0.8（与场景里的 sketch_work_volume 一致）。
角色名与维度按 STRUCTURE_FIELDS 固定，网页步骤卡按同一套字段接。
"""

import argparse
import json
import sys
from pathlib import Path

import bpy
import bmesh
from mathutils import Vector

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from sketch_classroom import mesh_analysis, student_objects  # noqa: E402

ROLE_ATTR = "sketch_role"
RESERVED = {"key-light", "camera-main", "shape-cube", "shape-sphere"}

FIELDS = {
    "lamp-base": {"dimensions": [0.14, 0.14, 0.03], "primitive": "cube"},
    "lamp-rod": {"dimensions": [0.03, 0.03, 0.2], "primitive": "cylinder"},
    "jar": {"dimensions": [0.18, 0.18, 0.2], "primitive": "cylinder"},
    "book": {"dimensions": [0.16, 0.22, 0.03], "primitive": "cube"},
}

JAR_PROFILE = [
    0.06, 0.075, 0.085, 0.09, 0.09, 0.088, 0.082, 0.072, 0.06, 0.05, 0.043, 0.038, 0.035,
    0.034, 0.034, 0.036, 0.045,
]


def clear_previous():
    for obj in list(bpy.context.scene.objects):
        if ROLE_ATTR in obj and obj[ROLE_ATTR] not in RESERVED:
            bpy.data.objects.remove(obj, do_unlink=True)


def tag(obj, role, name):
    obj.name = name
    obj[ROLE_ATTR] = role
    for polygon in obj.data.polygons:
        polygon.use_smooth = True


def cube(role, name, dimensions, location):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=location)
    obj = bpy.context.object
    obj.scale = [value / 1.0 for value in dimensions]
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    tag(obj, role, name)
    return obj


def cylinder(role, name, diameter, height, location):
    bpy.ops.mesh.primitive_cylinder_add(radius=diameter / 2, depth=height, vertices=48, location=location)
    obj = bpy.context.object
    tag(obj, role, name)
    return obj


def lathe(role, name, profile, height, location):
    """按 17 个半径旋出一只罐：剖面即判分读的那一条。"""
    mesh = bpy.data.meshes.new(name)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    bm = bmesh.new()
    rings = []
    for index, radius in enumerate(profile):
        z = height * index / (len(profile) - 1)
        ring = [
            bm.verts.new((radius * __import__("math").cos(a), radius * __import__("math").sin(a), z))
            for a in [i * 6.283185307179586 / 32 for i in range(32)]
        ]
        rings.append(ring)
    for lower, upper in zip(rings, rings[1:]):
        for index in range(32):
            nxt = (index + 1) % 32
            bm.faces.new((lower[index], lower[nxt], upper[nxt], upper[index]))
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])
    bm.to_mesh(mesh)
    bm.free()
    obj.location = location
    tag(obj, role, name)
    return obj


def bevel_spine(obj, width=0.004):
    """书脊一侧倒角：给 +X 那条长边加倒角，判分只认「有没有倒角」。"""
    modifier = obj.modifiers.new("书脊倒角", type="BEVEL")
    modifier.width = width
    modifier.segments = 2
    modifier.limit_method = "ANGLE"
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=modifier.name)


def snapshot_added(roles):
    """按协议的 added 结构导出读数，供判分脚本直接吃。"""
    added = []
    depsgraph = bpy.context.evaluated_depsgraph_get()
    for role in roles:
        obj = next(item for item in bpy.context.scene.objects if item.get(ROLE_ATTR) == role)
        scale = obj.matrix_world.to_scale()
        dimensions = student_objects.object_dimensions(obj, scale)
        mesh = mesh_analysis.mesh_readback(obj, scale)
        location = obj.matrix_world.translation
        added.append(
            {
                "name": obj.name,
                "role": role,
                "primitive": FIELDS[role]["primitive"],
                "location": [round(value, 6) for value in location],
                "rotationDeg": [0, 0, 0],
                "dimensions": [round(value, 6) for value in dimensions],
                **({"mesh": mesh} if mesh else {}),
            }
        )
    return added


def save(outdir, name):
    path = outdir / f"{name}.blend"
    bpy.ops.wm.save_as_mainfile(filepath=str(path), copy=True, compress=True)
    return path


def build_variant(outdir, cases, name, roles, builder):
    clear_previous()
    builder()
    bpy.context.view_layer.update()
    save(outdir, name)
    cases[name] = {"added": snapshot_added(roles)}
    print(f"BUILT {name} roles={roles}")


def main(argv):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    options = parser.parse_args(argv[sys.argv.index("--") + 1:])
    outdir = options.out.resolve()
    outdir.mkdir(parents=True, exist_ok=True)
    cases = {}

    build_variant(
        outdir, cases, "structure-01-lamp-pass", ["lamp-base", "lamp-rod"],
        lambda: (
            cube("lamp-base", "学生底座", FIELDS["lamp-base"]["dimensions"], (0, 0, 0.015)),
            cylinder("lamp-rod", "学生灯杆", 0.03, 0.2, (0, 0, 0.13)),
        ),
    )
    build_variant(
        outdir, cases, "structure-01-lamp-fail-hover", ["lamp-base", "lamp-rod"],
        lambda: (
            cube("lamp-base", "学生底座", FIELDS["lamp-base"]["dimensions"], (0, 0, 0.015)),
            cylinder("lamp-rod", "学生灯杆", 0.03, 0.2, (0, 0, 0.16)),
        ),
    )
    build_variant(
        outdir, cases, "structure-02-jar-pass", ["jar"],
        lambda: lathe("jar", "学生陶罐", JAR_PROFILE, 0.2, (0, 0, 0)),
    )
    build_variant(
        outdir, cases, "structure-02-jar-fail-straight", ["jar"],
        lambda: cylinder("jar", "学生陶罐", 0.18, 0.2, (0, 0, 0.1)),
    )
    build_variant(
        outdir, cases, "structure-03-book-pass", ["book"],
        lambda: bevel_spine(cube("book", "学生书", FIELDS["book"]["dimensions"], (0, 0, 0.015))),
    )
    build_variant(
        outdir, cases, "structure-03-book-fail-thick", ["book"],
        lambda: cube("book", "学生书", [0.16, 0.22, 0.05], (0, 0, 0.025)),
    )

    (outdir / "snapshots.json").write_text(
        json.dumps({"cases": cases}, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(f"SAMPLES {len(cases)} -> {outdir}")


if __name__ == "__main__":
    main(sys.argv)
