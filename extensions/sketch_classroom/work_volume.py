"""台面上方的练习区域。只读几何判边界，不限制原生 Blender 操作。"""

import json

from mathutils import Vector

VOLUME_ATTR = "sketch_work_volume"
EPSILON = 1e-5


def read(scene):
    raw = scene.get(VOLUME_ATTR)
    return json.loads(raw) if raw else None


def split(scene, members, depsgraph, *, below_table=0):
    volume = read(scene)
    if volume and below_table:
        x, y, z = volume["min"]
        volume["min"] = (x, y, z - below_table)
    inside, outside = [], []
    for obj in sorted(scene.objects, key=lambda item: item.name):
        if obj.type != "MESH" or obj in members:
            continue
        if volume is None or fits(obj, volume, depsgraph):
            inside.append(obj)
        else:
            outside.append(obj)
    return inside, outside


def fits(obj, volume, depsgraph):
    minimum, maximum = volume["min"], volume["max"]
    evaluated = obj.evaluated_get(depsgraph)
    transform = evaluated.matrix_world

    def contained(point):
        return all(lo - EPSILON <= value <= hi + EPSILON
                   for value, lo, hi in zip(point, minimum, maximum))

    corners = [transform @ Vector(corner) for corner in evaluated.bound_box]
    if all(contained(corner) for corner in corners):
        return True
    columns = tuple(zip(*corners))
    if any(min(values) > hi + EPSILON or max(values) < lo - EPSILON
           for values, lo, hi in zip(columns, minimum, maximum)):
        return False
    # 倾斜形体的包围盒可能伸出，但实际网格仍完全在框中。
    return all(contained(transform @ vertex.co) for vertex in evaluated.data.vertices)
