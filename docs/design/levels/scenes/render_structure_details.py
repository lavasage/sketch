"""Render the four structure detail plates using the actual studio, dimensions in metres."""
import sys
from pathlib import Path

import bmesh
import bpy
from mathutils import Vector

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parents[3] / "extensions"))

from build_studio import gray, mesh_box, mesh_cylinder, principled
from build_studio_room import eased_edges
from sketch_classroom.student_objects import _lathe_subject_mesh, _reference_vase_mesh

ASSETS = HERE.parents[3] / "apps/web/public/blender-lessons"


def piece(mesh, location, material):
    obj = bpy.data.objects.new(mesh.name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = location
    mesh.materials.append(material)
    return obj


def lamp(clay, metal):
    base = piece(mesh_box("底座", (.14, .14, .03)), (0, 0, .015), metal)
    eased_edges(base, .0022)
    piece(mesh_cylinder("灯杆", .015, .2), (0, 0, .13), metal)
    foot = piece(mesh_cylinder("灯杆座圈", .023, .006), (0, 0, .033), metal)
    eased_edges(foot, .001)
    # The section shows both the rod end and the thickness of the spun shade.
    shell = ((0, .078), (.001, .080), (.003, .080), (.099, .003),
             (.100, .0015), (.097, .0015), (.003, .077), (0, .078))
    shade = piece(_lathe_subject_mesh("灯罩剖视", shell, 0), (0, 0, .20), clay)
    # Cut only the teaching copy; the exposed rod end is at .23 above the table.
    bm = bmesh.new()
    bm.from_mesh(shade.data)
    bmesh.ops.bisect_plane(bm, geom=[*bm.verts, *bm.edges, *bm.faces],
                          plane_co=(0, 0, 0), plane_no=(0, 1, 0), clear_inner=True, dist=1e-7)
    bm.to_mesh(shade.data)
    bm.free()
    return (0, 0, .15), (.28, -1.0, .20), .50


def jar(clay, metal):
    profile = ((0, 0), (0, .075), (.05, .075), (.10, .08625),
               (.15, .075), (.191, .048), (.196, .050), (.199, .050),
               (.20, .04875), (.20, .040), (.198, .03875), (.181, .03875),
               (.18, .037), (.18, 0))
    piece(_lathe_subject_mesh("陶罐", profile, 0), (0, 0, 0), clay)
    return (0, 0, .16), (.43, -.85, .66), .245


def book(clay, metal):
    cover = principled("炭灰布面精装封皮", gray(.055), .78)
    spine = piece(mesh_box("书脊", (.011, .22, .03)), (-.0745, 0, .015), cover)
    bm = bmesh.new()
    bm.from_mesh(spine.data)
    edge, = [edge for edge in bm.edges if all(v.co.x < 0 and v.co.z > 0 for v in edge.verts)]
    bmesh.ops.bevel(bm, geom=[edge], offset=.006, segments=1, affect="EDGES")
    bm.to_mesh(spine.data)
    bm.free()
    pages = principled("书页切口", gray(.74), .91)
    block = piece(mesh_box("书芯", (.147, .217, .0252)), (.0045, 0, .015), pages)
    eased_edges(block, .00035)
    for z in (.0012, .0288):
        board = piece(mesh_box("封皮出沿", (.148, .22, .0024)), (.006, 0, z), cover)
        eased_edges(board, .00055)
    key = next(o for o in bpy.context.scene.objects if o.get("sketch_role") == "key-light")
    key.location = (-.35, .40, .85)
    key.rotation_mode = "XYZ"
    key.rotation_euler = (-key.location).to_track_quat("-Z", "Y").to_euler()
    key.data.size = .30
    key.data.energy = 28
    return (0, 0, .015), (-1.1, -.55, .49), .30


def vase(clay, metal):
    piece(_reference_vase_mesh(), (-.098, 0, .10), principled("深灰釉面", gray(.13), .21))
    bpy.ops.mesh.primitive_uv_sphere_add(radius=1, location=(.098, 0, .075))
    body = bpy.context.object
    body.scale = (.07, .07, .075)
    body.data.materials.append(clay)
    for face in body.data.polygons:
        face.use_smooth = True
    piece(mesh_cylinder("瓶颈", .031, .060), (.098, 0, .17), clay)
    return (0, 0, .098), (.04, -1.3, .29), .392


def render(name, model):
    bpy.ops.wm.open_mainfile(filepath=str(ASSETS / "studio-room-structure.blend"))
    scene = bpy.context.scene
    clay = principled("石膏浅灰", gray(.60), .55)
    metal = principled("深灰金属", gray(.10), .28, metallic=.72)
    target, offset, scale = model(clay, metal)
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
