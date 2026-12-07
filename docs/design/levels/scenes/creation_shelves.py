"""Wall-to-wall cabinetry and independently movable still lifes for the graduation studio."""

import math

import bmesh
import bpy
from mathutils import Matrix, Vector

from build_studio import gray, mesh_box, mesh_uv_sphere, principled
from sketch_classroom import still_life
from sketch_classroom.lathe_mesh import lathe_geometry


def _object(collection, name, mesh, paint, location=(0, 0, 0)):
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


def _lathe(name, profile, count=64):
    vertices, faces, smooth = lathe_geometry(profile, count)
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(vertices, [], faces)
    mesh.update()
    for polygon, curved in zip(mesh.polygons, smooth):
        polygon.use_smooth = curved and count > 12
    return mesh


def _join(parts):
    bpy.ops.object.select_all(action="DESELECT")
    for part in parts:
        part.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    parts[0].select_set(False)
    return parts[0]


def _fixed(obj):
    obj.hide_select = True
    obj.lock_location = obj.lock_rotation = obj.lock_scale = (True,) * 3


def _cabinet(collection, name, width, center, angle, count, closed, paints):
    frame, shelf, lining, trim = paints
    pieces = []
    rotation = Matrix.Rotation(angle, 3, "Z")

    def panel(label, size, xyz, material):
        pieces.append(_object(collection, label, mesh_box(label, size, xyz), material))

    # Local negative Y faces into the room. Shared stiles line up across bays.
    bay = width / count
    panel("踢脚", (width - .06, .44, .13), (0, .042, -.995), frame)
    panel("通长底槛", (width, .58, .07), (0, 0, -.897), frame)
    panel("柜背", (width, .035, 3.57), (0, .265, .895), lining)
    panel("檐板", (width, .60, .09), (0, 0, 2.72), frame)
    panel("压顶细线", (width, .61, .022), (0, -.005, 2.777), shelf)
    for index in range(count + 1):
        x = -width / 2 + .027 + (width - .054) * index / count
        panel("竖梃", (.054, .55, 3.58), (x, 0, .895), frame)
    for index in range(count):
        x = (index + .5) * bay - width / 2
        opening = bay - .061
        high_door = index in closed
        for sign in (-1, 1):
            door_x = x + sign * opening / 4
            top = 2.68 if high_door else .00
            h = top + .845
            panel("门框", (opening / 2 - .009, .045, h), (door_x, -.25, top - h / 2), frame)
            panel("嵌板", (opening / 2 - .087, .021, h - .102), (door_x, -.276, top - h / 2), shelf)
            panel("拉手", (.074, .036, .016), (x + sign * .075, -.306, min(.46, top - .08)), trim)
        if not high_door:
            for z in (.05, .91, 1.78):
                panel("层板", (opening + .014, .565, .043), (x, -.008, z - .0215), shelf)
                panel("封边", (opening + .014, .016, .027), (x, -.293, z - .015), frame)
    obj = _join(pieces)
    obj.name = name
    obj.location = center
    obj.rotation_euler.z = angle
    _bevel(obj, .005)
    _fixed(obj)

    # Shelf space in world coordinates, including its facing direction.
    return [(Vector(center) + rotation @ Vector(((i + .5) * bay - width / 2 + shift, -.022, z)),
             angle) for i in range(count) if i not in closed
            for shift, z in ((-.17, .05), (.13, .91), (-.05, 1.78))]


def _handles(obj, sides, radius, z, height):
    # A half ellipse with a round section. Bury the ends in the turned body.
    vertices, faces = [], []
    for sign in sides:
        start = len(vertices)
        for i in range(33):
            u = i * math.pi / 32
            normal = Vector((sign * height * math.sin(u), 0, radius * math.cos(u))).normalized()
            center = Vector((sign * radius * (1.08 + .77 * math.sin(u)), 0, z + height * math.cos(u)))
            for j in range(10):
                a = math.tau * j / 10
                vertices.append(center + .012 * (normal * math.cos(a) + Vector((0, math.sin(a), 0))))
        for i in range(32):
            for j in range(10):
                k = start + i * 10
                face = (k+j, k+(j+1)%10, k+10+(j+1)%10, k+10+j)
                faces.append(face if sign < 0 else face[::-1])
    mesh = bpy.data.meshes.new("陶把")
    mesh.from_pydata(vertices, [], faces)
    for face in mesh.polygons:
        face.use_smooth = True
    handle = _object(obj.users_collection[0], "陶把", mesh, obj.data.materials[0])
    return _join([obj, handle])


def add_shelves(scene):
    environment = bpy.data.collections.new("画室环境")
    props = bpy.data.collections.new("静物柜道具")
    for collection in (environment, props):
        scene.collection.children.link(collection)

    paints = (principled("柜架 · 铅灰", gray(.14), .67), principled("层板 · 烟灰", gray(.39), .74),
              principled("柜背 · 灰泥", gray(.21), .87), principled("五金 · 雾银", gray(.57), .32, metallic=.72))
    back = _cabinet(environment, "后墙连排静物柜", 6.29, (0, 2.21, 0), 0, 4, (), paints)
    left = _cabinet(environment, "左墙连排静物柜", 6.84, (-2.86, -1.515, 0), math.pi/2, 4, (0, 1), paints)
    right = _cabinet(environment, "右墙连排静物柜", 6.84, (2.86, -1.515, 0), -math.pi/2, 4, (2, 3), paints)

    paper = principled("背板 · 哑光素纸", gray(.17), .94)
    board = _object(environment, "静物台背板", mesh_box("静物台背板", (1.64, .028, .70)), paper, (0, .57, .345))
    _bevel(board, .005)
    _fixed(board)

    # Keep each pool of light at its own cabinet. A prop taken to the table
    # then receives the same key and fill as the starter still lifes.
    positions = [((x, 1.13, 1.75), (x, 2.23, 1.05)) for x in (-2.35, -.78, .78, 2.35)]
    positions.extend(((side * 1.70, y, 1.75), (side * 2.85, y, 1.05))
                     for side in (-1, 1) for y in (-.79, 1.0))
    for index, (position, target) in enumerate(positions, 1):
        name = f"静物柜照明 {index:02d}"
        light = bpy.data.lights.new(name, "AREA")
        light.energy, light.size = 82, 1.28
        light.use_custom_distance = True
        light.cutoff_distance = 3.0
        obj = bpy.data.objects.new(name, light)
        environment.objects.link(obj)
        obj.location = position
        obj.rotation_euler = (Vector(target) - obj.location).to_track_quat("-Z", "Y").to_euler()
        _fixed(obj)

    clay = principled("陈列 · 灰釉陶", gray(.34), .27)
    porcelain = principled("陈列 · 白瓷", gray(.78), .22)
    plaster = principled("陈列 · 石膏", gray(.76), .83)
    metal = paints[-1]

    def asset(name, asset_id):
        obj = still_life.load_object(asset_id, props)
        still_life.set_real_material(obj, True)
        obj.name = name
        return obj

    def turned(name, profile, material, count=64):
        return _object(props, name, _lathe(name, profile, count), material)

    jar = ((0,0), (0,.060), (.01,.065), (.034,.082), (.080,.091), (.126,.080),
           (.147,.053), (.152,.045), (.169,.047), (.172,.052), (.178,.051), (.178,.044),
           (.158,.040), (.139,.052), (.100,.080), (.032,.072), (.016,.055), (.016,0))
    large = _handles(turned("双耳罐", jar, clay), (-1,1), .073, .098, .043)
    mug = _handles(turned("马克杯", ((0,0),(0,.050),(.005,.058),(.117,.062),(.124,.061),
                                (.124,.055),(.110,.054),(.011,.049),(.011,0)), porcelain), (1,), .053, .068, .043)
    wide = turned("宽口瓶", ((0,0),(0,.048),(.012,.051),(.028,.06),(.080,.068),(.110,.065),
                            (.136,.045),(.147,.044),(.155,.057),(.161,.059),(.163,.054),
                            (.150,.041),(.135,.039),(.106,.060),(.030,.055),(.012,0)), porcelain)
    plate = turned("浅盘", ((0,0),(0,.053),(.004,.060),(.009,.061),(.019,.111),
                           (.028,.135),(.030,.136),(.031,.132),(.024,.105),(.013,.058),(.013,0)), porcelain)
    glass = asset("直筒玻璃杯", "asset-glass")
    goblet = turned("高脚玻璃杯", ((0,0),(0,.038),(.004,.040),(.008,.035),(.014,.008),(.085,.005),
                               (.094,.020),(.107,.036),(.126,.045),(.15,.048),(.185,.043),(.185,.040),
                               (.15,.045),(.127,.042),(.105,.030),(.098,.015),(.097,0)), glass.data.materials[0])
    lamp = turned("小台灯", ((0,0),(0,.064),(.005,.067),(.015,.065),(.022,.048),(.023,.010),
                           (.167,.010),(.167,.031),(.128,.071),(.131,.075),(.137,.075),
                           (.221,.042),(.226,.036),(.226,.010),(.232,.009),(.232,0)), metal)

    def block(name, size, material):
        return _object(props, name, mesh_box(name, size, (0, 0, size[2]/2)), material)

    def edged(obj):
        _bevel(obj, .002)
        return obj

    albums = []
    for angle in (0, -6, 3):
        book = asset("叠放画册", "asset-book")
        book.rotation_euler.z = math.radians(angle)
        book.location.z = sum(max(v.co.z for v in b.data.vertices) for b in albums)
        albums.append(book)
    stack = _join(albums)
    stack.name = "叠放画册"
    carton = block("折纸盒", (.154,.115,.094), paper)
    lid = block("折盖", (.160,.121,.019), paints[1])
    lid.location.z = .088
    carton = edged(_join([carton, lid]))

    sphere = mesh_uv_sphere("石膏球体", .082)
    sphere.transform(Matrix.Translation((0,0,.082)))
    for face in sphere.polygons:
        face.use_smooth = True
    ico = bpy.data.meshes.new("石膏多面体")
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=1, radius=.09)
    bm.to_mesh(ico)
    bm.free()
    ico.transform(Matrix.Translation((0,0,-min(v.co.z for v in ico.vertices))))

    # Each slot specifies maximum extent for a real, selectable tabletop prop.
    items = (
        (asset("大陶罐", "asset-pottery-jar"), .47), (wide, .43), (lamp, .50),
        (stack, .53), (large, .46), (asset("长颈花瓶", "asset-vase"), .54),
        (plate, .51), (mug, .34), (asset("浅口瓷碗", "asset-bowl"), .46),
        (asset("小陶罐", "asset-pottery-jar"), .32), (glass, .38), (goblet, .43),
        (asset("精装书", "asset-book"), .48), (asset("梨", "asset-pear"), .28), (carton, .39),
        (asset("苹果", "asset-apple"), .25), (asset("细颈酒瓶", "asset-wine-bottle"), .52),
        (asset("烛台", "asset-candlestick"), .44),
        (edged(block("石膏立方体", (.15,)*3, plaster)), .32), (_object(props, "石膏球体", sphere, plaster), .32),
        (turned("石膏圆锥", ((0,0),(0,.078),(.003,.080),(.205,.001),(.206,0)), plaster), .48),
        (turned("石膏圆柱", ((0,0),(0,.063),(.003,.066),(.142,.066),(.145,.063),(.145,0)), plaster), .42),
        (_object(props, "石膏多面体", ico, plaster), .37),
        (turned("石膏切面柱", ((0,0),(0,.060),(.012,.071),(.116,.071),(.161,.042),(.161,0)), plaster, 8), .43),
    )
    for index, ((obj, extent), (position, angle)) in enumerate(zip(items, back + left + right, strict=True)):
        bounds = [Vector(p) for p in obj.bound_box]
        longest = max(max(p[i] for p in bounds) - min(p[i] for p in bounds) for i in range(3))
        obj.scale = (extent / longest,) * 3
        obj.location = position
        obj.rotation_euler.z = angle + math.radians((-13, 8, -4, 11)[index % 4])
    bpy.context.view_layer.objects.active = None
