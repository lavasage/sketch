"""Find the visible lesson targets in the exact viewport used for a screenshot."""

import bpy
from bpy_extras.view3d_utils import region_2d_to_origin_3d, region_2d_to_vector_3d

from .roles import ROLE_ATTR

COLUMNS = 64
ROWS = 48
LAYER_CODES = {"front": 1, "middle": 2, "back": 3}


def capture(lesson_id, window, area, region):
    """Return a compact image-space map, with the upper-left pixel as origin."""
    scene = window.scene
    space = area.spaces.active
    view = space.region_3d
    visible = {obj for obj in scene.objects if obj.visible_get(view_layer=window.view_layer, viewport=space)}
    objects = {obj.get(ROLE_ATTR): obj for obj in visible}
    light = objects.get("key-light")
    cube = objects.get("subject-cube") or objects.get("shape-cube")
    lights_lesson = lesson_id == "light-04-three-planes"
    if view is None or (lights_lesson and (light is None or cube is None)):
        return None
    with bpy.context.temp_override(window=window, area=area, region=region):
        depsgraph = bpy.context.evaluated_depsgraph_get()
        def ray(column, row):
            x = area.x - region.x + area.width * (column + 0.5) / COLUMNS
            y = area.y - region.y + area.height * (1.0 - (row + 0.5) / ROWS)
            if 0 <= x < region.width and 0 <= y < region.height:
                origin = region_2d_to_origin_3d(region, view, (x, y), clamp=50.0)
                return origin, region_2d_to_vector_3d(region, view, (x, y))
            return None

        return sample_regions(scene, depsgraph, ray, visible,
                              cube if lights_lesson else None, light if lights_lesson else None)


def sample_regions(scene, depsgraph, ray, visible, cube=None, light=None):
    light_pos = light.matrix_world.translation if light else None
    face_light, tiles = {}, []
    for row in range(ROWS):
        for column in range(COLUMNS):
            line = ray(column, row)
            if line is None:
                tiles.append(0)
                continue
            hit, point, normal, _, obj, _ = scene.ray_cast(depsgraph, *line)
            if not hit or obj not in visible:
                tiles.append(0)
            elif cube is None:
                tiles.append(LAYER_CODES.get(obj.get(ROLE_ATTR), 0))
            elif obj == cube:
                face = tuple(round(value, 2) for value in normal)
                face_light.setdefault(face, []).append(normal.dot((light_pos - point).normalized()))
                tiles.append(face)
            elif normal.z > 0.9 and obj.get(ROLE_ATTR) in {"drape", "support", "table", "ground"} and _under_cube_shadow(cube, point, light_pos, scene, depsgraph):
                tiles.append(4)
            else:
                tiles.append(0)
    if cube is not None:
        # The largest surfaces are the faces, even when the student has bevelled the edges.
        faces = sorted(face_light, key=lambda face: len(face_light[face]), reverse=True)[:3]
        faces.sort(key=lambda face: sum(face_light[face]) / len(face_light[face]), reverse=True)
        rank = {face: level for level, face in enumerate(faces, 1)}
        tiles = [rank.get(tile, 0) if isinstance(tile, tuple) else tile for tile in tiles]
    return {
        "columns": COLUMNS,
        "rows": ROWS,
        "tiles": "".join(str(tile) for tile in tiles),
    }


def _under_cube_shadow(cube, point, light_pos, scene, depsgraph):
    direction = light_pos - point
    distance = direction.length
    if distance <= 0.002:
        return False
    direction.normalize()
    hit, _, _, _, obj, _ = scene.ray_cast(
        depsgraph, point + direction * 0.001, direction, distance=distance - 0.001
    )
    return hit and obj == cube
