"""Render the four structure detail plates using the actual studio, dimensions in metres."""
import sys
from pathlib import Path

import bmesh
import bpy
from mathutils import Vector

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parents[3] / "extensions"))

from build_studio import mesh_box, mesh_cylinder, mesh_cone, principled
from sketch_classroom.student_objects import _lathe_subject_mesh, _reference_vase_mesh

ASSETS = HERE.parents[3] / "apps/web/public/blender-lessons"


def piece(mesh, location, material):
    obj = bpy.data.objects.new(mesh.name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = location
    mesh.materials.append(material)
    return obj


def lamp(clay, brass):
    piece(mesh_box("底座", (.14, .14, .03)), (0, 0, .015), clay)
    piece(mesh_cylinder("灯杆", .015, .2), (0, 0, .13), brass)
    shade = piece(mesh_cone("灯罩剖视", .08, .10), (0, 0, .25), clay)
    # Cut only the teaching copy; the exposed rod end is at .23 above the table.
    bm = bmesh.new()
    bm.from_mesh(shade.data)
    bmesh.ops.bisect_plane(bm, geom=[*bm.verts, *bm.edges, *bm.faces],
                          plane_co=(0, 0, 0), plane_no=(0, 1, 0), clear_inner=True, dist=1e-7)
    bm.to_mesh(shade.data)
    bm.free()
    return (0, 0, .21), (.28, -1.0, .19), .26


def jar(clay, brass):
    profile = ((0, 0), (0, .075), (.05, .075), (.10, .08625),
               (.15, .075), (.20, .04875), (.20, .03875), (.18, .03875), (.18, 0))
    piece(_lathe_subject_mesh("陶罐", profile, 0), (0, 0, 0), clay)
    return (0, 0, .16), (.43, -.85, .66), .245


def book(clay, brass):
    cover = principled("靛青书封", (.055, .116, .13, 1), .27)
    obj = piece(mesh_box("书", (.16, .22, .03)), (0, 0, .015), cover)
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    edge, = [edge for edge in bm.edges if all(v.co.x < 0 and v.co.z > 0 for v in edge.verts)]
    bmesh.ops.bevel(bm, geom=[edge], offset=.006, segments=1, affect="EDGES")
    bm.to_mesh(obj.data)
    bm.free()
    key = next(o for o in bpy.context.scene.objects if o.get("sketch_role") == "key-light")
    key.location = (-.35, .40, .85)
    key.rotation_mode = "XYZ"
    key.rotation_euler = (-key.location).to_track_quat("-Z", "Y").to_euler()
    key.data.size = .30
    key.data.energy = 28
    return (-.04, -.005, .02), (-1.1, -.55, .49), .228


def vase(clay, brass):
    piece(_reference_vase_mesh(), (-.098, 0, .10), clay)
    bpy.ops.mesh.primitive_uv_sphere_add(radius=1, location=(.098, 0, .075))
    body = bpy.context.object
    body.scale = (.07, .07, .075)
    body.data.materials.append(clay)
    for face in body.data.polygons:
        face.use_smooth = True
    piece(mesh_cylinder("瓶颈", .031, .060), (.098, 0, .17), brass)
    return (0, 0, .098), (.04, -1.3, .29), .392


def render(name, model):
    bpy.ops.wm.open_mainfile(filepath=str(ASSETS / "studio-room-structure.blend"))
    scene = bpy.context.scene
    clay = principled("素陶", (.55, .44, .315, 1), .48)
    brass = principled("黄铜色", (.42, .235, .086, 1), .35)
    target, offset, scale = model(clay, brass)
    camera = scene.camera
    camera.data.type = "ORTHO"
    camera.data.ortho_scale = scale
    camera.rotation_mode = "XYZ"
    camera.location = Vector(target) + Vector(offset)
    camera.rotation_euler = (-Vector(offset)).to_track_quat("-Z", "Y").to_euler()
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 12
    scene.cycles.use_denoising = True
    scene.render.resolution_x = 768
    scene.render.resolution_y = 500
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "JPEG"
    scene.render.image_settings.quality = 90
    # Blender can embed stamp fields as JPEG comments even when the visible
    # watermark is off. In particular, the File field is an absolute path.
    for prop in scene.render.bl_rna.properties:
        if prop.identifier.startswith("use_stamp"):
            setattr(scene.render, prop.identifier, False)
    scene.render.filepath = str(ASSETS / "levels" / f"structure-detail-{name}.jpg")
    bpy.ops.render.render(write_still=True)


if __name__ == "__main__":
    for model in (lamp, jar, book, vase):
        render(model.__name__, model)
