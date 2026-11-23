"""六面素材验收准备：逐件打开 12 个静物素材，报告网格读数与明显缺陷。

用法（真实 Blender 后台）：

    blender --background --python extensions/sketch_classroom/tools/check_structure_assets.py \
        -- --assets extensions/sketch_classroom/still-life-assets --out assets.json

只读：不改素材、不保存文件。判据是「能作为结构单元的参照物」：
至少有网格、有真实尺寸（最长边 0.02–0.6 米）、有面且非空。
内腔与书脊这类要靠指定视角看的特征，这里只记录对象名与包围盒，留给 QA 用视角图取证。
"""

import argparse
import json
import sys
from pathlib import Path

import bpy
from mathutils import Vector

MIN_LONGEST_EDGE = 0.02
MAX_LONGEST_EDGE = 0.6
# 衬布本来就铺满台面，用台面物件的尺度上限去卡它只会产生假警告。
DRAPE_PREFIX = "asset-cloth-"


def measure(path):
    bpy.ops.wm.open_mainfile(filepath=str(path))
    scene = bpy.context.scene
    meshes = [obj for obj in scene.objects if obj.type == "MESH"]
    vertices = sum(len(obj.data.vertices) for obj in meshes)
    faces = sum(len(obj.data.polygons) for obj in meshes)
    materials = sorted({slot.material.name for obj in meshes for slot in obj.material_slots if slot.material})
    corners = [obj.matrix_world @ Vector(corner) for obj in meshes for corner in obj.bound_box]
    dimensions = None
    if corners:
        low = Vector(min(point[axis] for point in corners) for axis in range(3))
        high = Vector(max(point[axis] for point in corners) for axis in range(3))
        dimensions = [round(high[axis] - low[axis], 4) for axis in range(3)]
    problems = []
    if not meshes:
        problems.append("没有网格对象")
    if meshes and vertices == 0:
        problems.append("网格没有顶点")
    if meshes and faces == 0:
        problems.append("网格没有面")
    if dimensions is not None:
        longest = max(dimensions)
        if longest < MIN_LONGEST_EDGE:
            problems.append(f"最长边只有 {longest:.3f} 米，小到看不清")
        if longest > MAX_LONGEST_EDGE and not path.name.startswith(DRAPE_PREFIX):
            problems.append(f"最长边 {longest:.3f} 米，超出台面尺度")
    return {
        "file": path.name,
        "objects": len(scene.objects),
        "meshes": [obj.name for obj in meshes],
        "vertices": vertices,
        "faces": faces,
        "materials": materials,
        "dimensions": dimensions,
        "problems": problems,
    }


def main(argv):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--assets", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    options = parser.parse_args(argv[sys.argv.index("--") + 1:])

    files = sorted(options.assets.resolve().glob("asset-*.blend"))
    if not files:
        raise SystemExit(f"没有找到素材：{options.assets}")
    report = {"assets": str(options.assets), "count": len(files), "items": []}
    for path in files:
        item = measure(path)
        report["items"].append(item)
        flag = "OK " if not item["problems"] else "WARN"
        print(f"{flag} {item['file']} dims={item['dimensions']} v={item['vertices']} f={item['faces']}")
    report["warnings"] = [item["file"] for item in report["items"] if item["problems"]]
    options.out.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"ASSETS {report['count']} warnings={len(report['warnings'])}")


if __name__ == "__main__":
    main(sys.argv)
