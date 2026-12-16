"""Generate scoring snapshots for 04-2 through 04-4 in background Blender."""
import json
import math
from pathlib import Path
import sys
from unittest.mock import patch

import bmesh
import bpy
from mathutils import Vector

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "extensions"))
from sketch_classroom import goal_ghost, roles, runner

ROOM = ROOT / "apps/web/public/blender-lessons/studio-room-structure.blend"
SESSION = "e08b0e10-71af-49d4-ae56-c795ce96b321"
ATTEMPT = "a08b0e10-71af-49d4-ae56-c795ce96b321"

assert bpy.app.background and not bpy.data.filepath
levels = json.loads((ROOT / "curriculum/levels/modeling.levels.json").read_text("utf8"))


def sculpt_jar(target):
    # A cylinder edited into five outer rings plus the inset and extruded inner wall.
    profile = [(0, .061), (.04, .083), (.096, .091), (.151, .071), (.195, .052),
               (.195, .043), (.173, .043)]
    vertices = [
        (radius * math.cos(angle), radius * math.sin(angle), height)
        for height, radius in profile for angle in [math.tau * i / 32 for i in range(32)]
    ]
    faces = [tuple(reversed(range(32)))]
    for ring in range(len(profile) - 1):
        for index in range(32):
            a, b = ring * 32 + index, ring * 32 + (index + 1) % 32
            faces.append((a, b, b + 32, a + 32))
    faces.append(tuple(range(len(vertices) - 32, len(vertices))))
    mesh = bpy.data.meshes.new("Edited cylinder")
    mesh.from_pydata(vertices, [], faces)
    mesh.update()
    jar = bpy.data.objects.new("My jar", mesh)
    bpy.context.scene.collection.objects.link(jar)
    jar.location = Vector((target["location"][0] + .033, target["location"][1], -.001809))
    for face in mesh.polygons:
        face.use_smooth = True
    return jar


def bevel_book(target):
    bpy.ops.mesh.primitive_cube_add()
    book = bpy.context.object
    book.dimensions = (.184, .246, .037)
    book.location = Vector((target["location"][0] - .037, target["location"][1], .037 / 2))
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    book.rotation_euler.z = math.radians(12)
    mesh = bmesh.new()
    mesh.from_mesh(book.data)
    left = min(vertex.co.x for vertex in mesh.verts)
    top = max(vertex.co.z for vertex in mesh.verts)
    edge = next(edge for edge in mesh.edges
                if all(abs(v.co.x - left) < 1e-6 and abs(v.co.z - top) < 1e-6
                       for v in edge.verts))
    bmesh.ops.bevel(mesh, geom=[edge], offset=.005, segments=1, affect="EDGES")
    mesh.to_mesh(book.data)
    mesh.free()
    book.data.update()
    book.name = "My book"
    return book


def build_vase(targets):
    for create, target in zip((bpy.ops.mesh.primitive_uv_sphere_add, bpy.ops.mesh.primitive_cylinder_add), targets):
        location = Vector(target["location"])
        location.x -= .036
        location.z *= 1.14
        create(location=location)
        bpy.context.object.dimensions = Vector(target["dimensions"]) * 1.14


cases = {
    "structure-02-jar": ("jar", lambda targets: sculpt_jar(targets[0])),
    "structure-03-book": ("book", lambda targets: bevel_book(targets[0])),
    "structure-04-bull": ("vase", build_vase),
}
results = {}
for lesson, (key, build) in cases.items():
    guide = next(level["sceneGuide"] for level in levels["levels"] if level["id"] == lesson)
    bpy.ops.wm.open_mainfile(filepath=str(ROOM))
    with patch.object(runner, "_save_mainfile"), patch.object(runner, "_reveal_window"):
        opened = runner.run_command({
            "type": "open_exercise", "exercisePath": str(ROOM), "lessonId": lesson,
            "sessionId": SESSION, "attemptId": ATTEMPT, "sceneGuide": guide,
        })
    assert opened.ok, opened.message
    assert goal_ghost.guide_visible(bpy.context.scene)
    assert len(goal_ghost.guide_lines({"min": [-1, -1, 0], "max": [1, 1, 1]}, guide)) > 150
    build(guide["objects"])
    bpy.context.view_layer.update()
    result = roles.snapshot(SESSION, ATTEMPT)
    if key == "vase":
        assert len([part for part in result["added"] if part["role"] is None]) == 2
    else:
        mesh = next(part["mesh"] for part in result["added"] if part["role"] == key)
        assert mesh["recessedRim" if key == "jar" else "leftSpine"], key
    results[lesson] = result

out = ROOT / "test-results/ghost-lab/structure.json"
out.parent.mkdir(parents=True, exist_ok=True)
out.write_text(json.dumps(results, ensure_ascii=False), encoding="utf8")
print("PASS structure guides and three Blender snapshots", bpy.app.version_string)
