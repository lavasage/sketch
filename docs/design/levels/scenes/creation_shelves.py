"""Fixed room cabinetry and movable still lifes for the graduation studio."""

import math

import bpy

from build_studio import gray, mesh_box, mesh_uv_sphere, principled
from sketch_classroom import still_life
from sketch_classroom.lathe_mesh import lathe_geometry


def _mesh_object(collection, name, mesh, paint, location):
    obj = bpy.data.objects.new(name, mesh)
    collection.objects.link(obj)
    mesh.materials.append(paint)
    obj.location = location
    return obj


def _bevel(obj, width):
    bevel = obj.modifiers.new("倒角高光", "BEVEL")
    bevel.width = width
    bevel.segments = 3
    bevel.harden_normals = True
    obj.modifiers.new("平面法线", "WEIGHTED_NORMAL")


def _revolved(name, profile):
    vertices, faces, smooth = lathe_geometry(profile, 64)
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(vertices, [], faces)
    mesh.update()
    for polygon, smooth_face in zip(mesh.polygons, smooth):
        polygon.use_smooth = smooth_face
    return mesh


def add_shelves(scene):
    environment = bpy.data.collections.new("画室环境")
    props = bpy.data.collections.new("静物柜道具")
    for collection in (environment, props):
        scene.collection.children.link(collection)

    frame = principled("陈列柜 · 石墨灰框", gray(.29), .68)
    shelves = principled("陈列柜 · 中灰层板", gray(.47), .76)
    backing = principled("陈列柜 · 雾灰背板", gray(.58), .86)
    plaster = principled("陈列 · 哑光石膏", gray(.81), .78)
    metal = principled("陈列 · 缎面金属", gray(.32), .29, metallic=.82)

    def cabinet(side, x, y):
        pieces = []

        def part(name, size, offset, paint):
            label = side + "静物柜 · " + name
            dx, dy, z = offset
            pieces.append(_mesh_object(environment, label, mesh_box(label, size), paint, (x + dx, y + dy, z)))

        for sign, edge in ((-1, "左"), (1, "右")):
            part(edge + "侧板", (.05, .40, 1.79), (sign * .545, 0, -.065), frame)
            part(edge + "柜门", (.521, .035, .48), (sign * .266, -.177, -.69), frame)
            part(edge + "把手", (.086, .021, .032), (sign * .10, -.204, -.53), metal)
        part("背板", (1.04, .027, 1.72), (0, .182, -.065), backing)
        part("顶板", (1.16, .42, .049), (0, 0, .83), frame)
        part("踢脚", (1.08, .29, .10), (0, .026, -1.01), frame)
        for name, z in (("上层", .11), ("下层", -.42)):
            part(name, (1.04, .39, .046), (0, -.005, z - .023), shelves)

        bpy.context.view_layer.update()
        for piece in pieces:
            piece.select_set(True)
        obj = pieces[0]
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.join()
        obj.name = side + "静物柜"
        _bevel(obj, .006)
        obj.select_set(False)
        obj.hide_select = True
        obj.lock_location = obj.lock_rotation = obj.lock_scale = (True,) * 3
        bpy.context.view_layer.objects.active = None

    cabinet("左", -1.72, 1.44)
    cabinet("右", 1.72, 1.44)

    def asset(name, asset_id, location, angle=0):
        obj = still_life.load_object(asset_id, props)
        still_life.set_real_material(obj, True)
        obj.name = name
        obj.location = location
        obj.rotation_euler.z = math.radians(angle)
        return obj

    y = 1.34
    upper, lower = .11, -.42
    left = (-2.06, -1.72, -1.38)
    right = (1.38, 1.72, 2.06)
    asset("陶罐", "asset-pottery-jar", (left[0], y, upper))
    asset("长颈花瓶", "asset-vase", (left[1], y, upper))
    asset("浅口瓷碗", "asset-bowl", (left[2], y, upper))
    asset("精装书", "asset-book", (left[0], y, lower), 17)
    asset("苹果", "asset-apple", (left[1], y, lower))
    asset("梨", "asset-pear", (left[2], y, lower))

    glass = asset("直筒玻璃杯", "asset-glass", (right[0], y, upper))
    goblet = _revolved("高脚玻璃杯", (
        (0, 0), (0, .038), (.003, .040), (.006, .038), (.012, .011),
        (.017, .005), (.082, .005), (.089, .009), (.094, .020),
        (.104, .034), (.122, .045), (.148, .048), (.174, .046),
        (.187, .043), (.188, .042), (.188, .040), (.175, .042),
        (.148, .045), (.123, .042), (.104, .031), (.098, .017), (.096, 0),
    ))
    _mesh_object(props, "高脚玻璃杯", goblet, glass.data.materials[0], (right[1], y, upper))
    lamp = _revolved("小台灯", (
        (0, 0), (0, .064), (.005, .067), (.014, .066), (.020, .057),
        (.020, .013), (.026, .010), (.167, .010), (.167, .031),
        (.128, .070), (.130, .074), (.137, .075), (.221, .042),
        (.226, .038), (.226, .010), (.232, .009), (.232, 0),
    ))
    _mesh_object(props, "小台灯", lamp, metal, (right[2], y, upper))

    cube = _mesh_object(props, "石膏立方体", mesh_box("石膏立方体", (.155,) * 3, (0, 0, .0775)),
                        plaster, (right[0], y, lower))
    _bevel(cube, .002)
    cube.rotation_euler.z = math.radians(-14)
    sphere = mesh_uv_sphere("石膏球体", radius=.085)
    for vertex in sphere.vertices:
        vertex.co.z += .085
    for face in sphere.polygons:
        face.use_smooth = True
    _mesh_object(props, "石膏球体", sphere, plaster, (right[1], y, lower))
    cone = _revolved("石膏圆锥", ((0, 0), (0, .078), (.003, .080), (.205, .0015), (.206, 0)))
    _mesh_object(props, "石膏圆锥", cone, plaster, (right[2], y, lower))
