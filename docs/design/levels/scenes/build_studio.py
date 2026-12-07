"""从零生成统一静物场景，并按单元存练习副本。

用法（Windows，Git Bash）：

  blender -b --factory-startup --python build_studio.py -- --variant light \
      --blend <out.blend> --report <out.json>

  blender -b --factory-startup --python build_studio.py -- --variant still-life
      --blend <out.blend> --render <dir> --report <out.json>

  blender -b --factory-startup --python build_studio.py -- --variant units
      --out-dir <dir> --report <out.json>

三种副本：

  light        光影单元的课堂场景。只有立方体、球体、地面、主光、辅光、相机，
               六件对象的变换与 `tools/fixtures/light-template.json` 逐位一致，
               P0-28 的判分与 `verify.mjs` 对账不受影响。
  still-life   统一静物：立方体、球体、圆柱、圆锥、衬布、台面、背景板、两盏灯、相机。
               `stillLife.objects` 里的十个 id 全在，模板身份是 `still-life` v1。
  composition  构图单元的六件套：立方体、球体、地面、两盏灯、相机。与 `light` 同一组静物，
               相机换成构图第一关的起始取景（24 mm、4:3）。
  units        四份练习副本：`unit-studio.blend`（全锁，只动视角）、
               `unit-composition-how-big.blend` 与 `unit-composition-where.blend`
               （同一组六件套，各自的起始机位与镜头，边界写在 `sketch_guard` 里）、
               `unit-light.blend`（六件套，只开主光平移）。

设计约束（改脚本前先看这一节）：

1. **冻结的都是"六件套"**：立方体 `(-2, 0.7, 0.8)` 缩放 0.8、球体 `(0.55, 0.15, 1)`、
   地面 `(0, 0, 0)`、两盏灯、相机。这些数来自 P0-28 的固件，任何一位都不能动，
   否则「影子进格」的判分与 `verify.mjs` 的对账一起失效。`--variant light` 时脚本
   自己断言一遍。
2. **台面顶面在 z = 0**：静物全部落在 z = 0 上，所以冻结姿态在新场景里原样成立——
   立方体底面、球体最低点都正好贴台面，不需要重算高度。
3. **不用 operator 建几何**：`bmesh` 与 `from_pydata` 没有上下文依赖，后台、可见
   两种模式结果一致，重复生成的误差只取决于浮点运算本身。
4. **确定性**：没有随机数，没有依赖当前时间的值，材质用常量。同一台机器上重复
   生成，变换差应为 0。
"""

import json
import math
import os
from pathlib import Path
import sys

import bmesh
import bpy
from mathutils import Euler, Quaternion

sys.path.insert(0, str(Path(__file__).resolve().parents[4] / "extensions"))
from sketch_classroom import classroom_view

ROLE_ATTR = "sketch_role"
TEMPLATE_ID_ATTR = "sketch_template_id"
TEMPLATE_VERSION_ATTR = "sketch_template_version"
GUARD_ATTR = "sketch_guard"
UNIT_ATTR = "sketch_unit"

# P0-28 固件里的冻结姿态。四元数是权威值，欧拉角由它反算，避免手抄误差。
FROZEN = {
    "key-light": {
        "location": (-3.0, -3.2, 4.9),
        "quaternion": (0.859419, 0.355201, -0.140463, -0.339855),
        "energy": 1320.0,
        "size": 1.2,
    },
    "fill-light": {
        "location": (2.0, -2.0, 4.8),
        "quaternion": (0.891328, 0.243079, 0.100687, 0.3692),
        "energy": 130.0,
        "size": 4.0,
    },
    "shape-cube": {
        "location": (-2.0, 0.7, 0.8),
        "quaternion": (1.0, 0.0, 0.0, 0.0),
        "scale": (0.8, 0.8, 0.8),
    },
    "shape-sphere": {
        "location": (0.55, 0.15, 1.0),
        "quaternion": (1.0, 0.0, 0.0, 0.0),
        "scale": (1.0, 1.0, 1.0),
    },
    "camera-main": {
        "location": (1.3, -9.4, 4.3),
        "quaternion": (0.821688, 0.564786, 0.043305, 0.063002),
        "lens": 44.0,
        "sensor": 36.0,
    },
    "ground": {
        "location": (0.0, 0.0, 0.0),
        "quaternion": (1.0, 0.0, 0.0, 0.0),
        "scale": (1.0, 1.0, 1.0),
    },
}

# 静物组里新增的几件。圆锥挪到立方体左侧，圆柱立在球体右后，四件一起撑出前后层次。
SECONDARY = {
    "shape-cylinder": {"location": (2.75, 1.2, 0.65), "radius": 0.42, "depth": 1.3},
    "shape-cone": {"location": (-4.3, 1.0, 0.7), "radius": 0.55, "depth": 1.4},
}

# 静物副本自己的取景。光影单元的相机是冻结的（P0-28 固件），静物副本不受那条约束，
# 所以按静物组的重心重新取景；构图副本用关卡配置里的起始机位与 24 mm。
STILL_CAMERA = {"location": (1.2, -9.6, 3.8), "target": (0.0, 1.0, 0.9), "lens": 42.0, "sensor": 36.0}
# 构图副本用「正对静物组」的机位：构图单元的判分里 frame.balanceX 目标为 0，
# 起始机位若还偏着，学生第一眼看到的就是歪的。这一组四元数取自
# studio-frame.levels.json 里 composition-02 的参考解（同一位置、已对齐）。
COMPOSITION_CAMERA = {
    "location": (0.4, -9.6, 4.3),
    "quaternion": (0.81858, 0.57167, 0.03198, 0.04579),
    "lens": 24.0,
    "sensor": 36.0,
}

# 构图两关各自的起始机位与镜头，与 studio-frame.levels.json 的 `start` 同口径。
# 两关共用同一组六件套（立方体、球体、地面、两盏灯、相机），只差相机：
#   第一关「主体多大」位置与朝向锁定，只开放焦距，起点 24 mm；
#   第二关「放在哪里」可以转向，起点偏向一侧，参考解是正对静物。
COMPOSITION_LEVELS = {
    "composition-01-how-big": COMPOSITION_CAMERA,
    "composition-02-where": {
        "location": (0.4, -9.6, 4.3),
        "quaternion": (0.8107, 0.58243, -0.03473, -0.04835),
        "lens": 55.0,
        "sensor": 36.0,
    },
}

# 构图第二关：机位可挪，但只能待在静物正前方的半圆里。
#   相机与静物都在 z 轴上方，半圆按水平面算：中心 (0, 0)、半径 6–14 米、高度 1–8 米，
#   `frontSign = -1` 表示只许待在 -Y 一侧（静物的正面），越过中线就推回直径上。
COMPOSITION_CAMERA_BOUNDS = {
    "centerX": 0.0,
    "centerY": 0.0,
    "frontSign": -1.0,
    "minRadius": 6.0,
    "maxRadius": 14.0,
    "minZ": 1.0,
    "maxZ": 8.0,
}

# 台面与背景纸要够宽：走进画室的三个视角绕到侧面（75°）时，窄台面会露出边沿。
# 只有一面后墙时，侧面视角越过台面尽头就是空场，台面的厚度还会在画面上切出一道台阶；
# 所以背景纸做成 U 形围合（后墙 + 左右侧墙），三个方位看到的后景都是连续纸面。
TABLE = {"size": (52.0, 52.0, 0.9), "center": (0.0, 0.0, 0.0)}
BACKDROP_Y = 7.2
BACKDROP_HALF_WIDTH = 26.0
BACKDROP_SIDE_X = 22.0
BACKDROP_FRONT_Y = -14.0
BACKDROP_HEIGHT = 20.0
# 衬布两侧收到侧墙以内（±21.5）：铺到台面边沿之外会悬在空中，侧面视角就是那条台阶。
# amp 不能再大：褶子是沿 x 的整条正弦，振幅一过 0.01 就在台面上压出几道贯通斜带，
# 看着像拼起来的纸板。布纹要多明显，得连褶子形状一起重做，等视觉口径定了再动。
DRAPE = {"x": (-21.5, 21.5), "flat": (-6.0, 7.2), "radius": 0.0, "amp": 0.008}

# 浅灰纸色：P0-39 起示范与题图统一用纸色背景、柔和主光，禁用深色渐变底。
# 背景纸要亮，石膏与台面要压得住：一整片近白会把三大面洗没，素描就没有明暗可讲。
def gray(value):
    return (value, value, value, 1.0)


PAPER = gray(0.67)
PLASTER = gray(0.72)
FABRIC = gray(0.38)
WOOD = gray(0.24)
BACKDROP = gray(0.78)

# 静物与构图副本用柔光：灯更大、更近的面光源，投影边缘软，暗部不死。
# 光影单元的课堂副本仍用 P0-28 固件（`assert_frozen` 与 `verify.mjs` 按那份对账）。
SOFT_LIGHTS = {
    "key-light": {"energy": 700.0, "size": 2.8},
    "fill-light": {"energy": 170.0, "size": 7.0},
}

# 单元副本的边界规则，写进 .blend 的 `sketch_guard`，由扩展的 `ensure_level_guards` 执行。
# 口径来自 P0-31 的课程清单与两份关卡配置：
#   studio-frame.levels.json / studio-01-walk-around  全部锁定，只动视角
#   studio-frame.levels.json / composition-01、02      只开相机（朝向与焦距）
#   light-unit.levels.json   / light-01-shadow-tile    只开主光平移，带世界空间边界
STILL_ROLES = (
    "shape-cube",
    "shape-sphere",
    "shape-cylinder",
    "shape-cone",
    "drape",
    "table",
    "backdrop",
    "key-light",
    "fill-light",
    "camera-main",
)
LIGHT_ROLES = ("shape-cube", "shape-sphere", "key-light", "fill-light", "ground", "camera-main")
GUARD_SPECS = {
    "studio": {
        "unit": "studio",
        "operable": [],
        "locked": list(STILL_ROLES),
    },
    "composition-01-how-big": {
        "unit": "composition",
        "level": "composition-01-how-big",
        "operable": [
            {
                "role": "camera-main",
                "translate": False,
                "rotate": False,
                "scale": False,
                "lens": [18, 120],
            }
        ],
        "locked": [role for role in LIGHT_ROLES if role != "camera-main"],
    },
    # 构图第二关：可以转向，也可以小范围挪机位，但只许待在静物正前方的半圆里。
    "composition-02-where": {
        "unit": "composition",
        "level": "composition-02-where",
        "operable": [
            {
                "role": "camera-main",
                "translate": True,
                "rotate": True,
                "scale": False,
                "lens": [18, 120],
                "cameraBounds": dict(COMPOSITION_CAMERA_BOUNDS),
            }
        ],
        "locked": [role for role in LIGHT_ROLES if role != "camera-main"],
    },
    "light": {
        "unit": "light",
        "operable": [
            {
                "role": "key-light",
                "translate": True,
                "rotate": False,
                "scale": False,
                "bounds": {"x": [-9.0, 6.0], "y": [-4.0, 9.0], "z": [2.0, 8.0]},
            }
        ],
        "locked": [role for role in LIGHT_ROLES if role != "key-light"],
    },
}


def args():
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    parsed = {"variant": "still-life", "blend": None, "report": None, "render": None, "out-dir": None}
    index = 0
    while index < len(argv):
        key = argv[index].lstrip("-")
        parsed[key] = argv[index + 1]
        index += 2
    if parsed["variant"] not in ("light", "still-life", "composition", "units"):
        raise SystemExit("未知 variant：%s" % parsed["variant"])
    return parsed


# ---------------------------------------------------------------- 场景骨架


def world_background(world):
    """按节点类型找环境光，不依赖 Blender 版本里的默认节点名。"""
    world.use_nodes = True
    nodes = world.node_tree.nodes
    background = next((node for node in nodes if node.type == "BACKGROUND"), None)
    if background is None:
        background = nodes.new("ShaderNodeBackground")
        output = next((node for node in nodes if node.type == "OUTPUT_WORLD"), None)
        if output is None:
            output = nodes.new("ShaderNodeOutputWorld")
        world.node_tree.links.new(background.outputs["Background"], output.inputs["Surface"])
    return background


def reset_scene():
    """空场景起步。用空模板而不是删对象，避免 6.9 万面默认立方体混进统计。"""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE_NEXT"
    scene.render.film_transparent = False
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "None"
    scene.view_settings.exposure = 0.0
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"
    scene.render.resolution_percentage = 100
    world = bpy.data.worlds.new("World")
    background = world_background(world)
    # 环境光也按纸色走：深色渐变底会在成图里留下灰幕，P0-39 起统一取消。
    background.inputs[0].default_value = gray(0.76)
    background.inputs[1].default_value = 0.22
    scene.world = world
    return scene


def principled(name, rgba, roughness, gradient=None, metallic=0.0):
    material = bpy.data.materials.new(name)
    material.use_nodes = True
    nodes = material.node_tree.nodes
    bsdf = next((node for node in nodes if node.type == "BSDF_PRINCIPLED"), None)
    if bsdf is None:
        bsdf = nodes.new("ShaderNodeBsdfPrincipled")
        output = next((node for node in nodes if node.type == "OUTPUT_MATERIAL"), None)
        if output is None:
            output = nodes.new("ShaderNodeOutputMaterial")
        material.node_tree.links.new(bsdf.outputs["BSDF"], output.inputs["Surface"])
    material.diffuse_color = rgba
    material.metallic = metallic
    material.roughness = roughness
    bsdf.inputs["Base Color"].default_value = rgba
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if gradient is not None:
        _vertical_gradient(material, gradient)
    return material


def _vertical_gradient(material, top_rgba):
    """背景板的竖向渐变：物体空间 z 越低越暗，纸面感来自这道弱渐变而不是贴图。"""
    nodes = material.node_tree.nodes
    links = material.node_tree.links
    bsdf = next(node for node in nodes if node.type == "BSDF_PRINCIPLED")
    coords = nodes.new("ShaderNodeTexCoord")
    split = nodes.new("ShaderNodeSeparateXYZ")
    ramp = nodes.new("ShaderNodeValToRGB")
    links.new(coords.outputs["Object"], split.inputs[0])
    links.new(split.outputs["Z"], ramp.inputs["Fac"])
    low = bsdf.inputs["Base Color"].default_value
    ramp.color_ramp.elements[0].position = 0.0
    ramp.color_ramp.elements[0].color = (low[0] * 0.62, low[1] * 0.62, low[2] * 0.62, 1.0)
    ramp.color_ramp.elements[1].position = 0.85
    ramp.color_ramp.elements[1].color = top_rgba
    links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])


def tag(obj, role):
    obj[ROLE_ATTR] = role
    return obj


def link(scene, mesh, name, role, material=None, smooth=False):
    obj = bpy.data.objects.new(name, mesh)
    scene.collection.objects.link(obj)
    if material is not None:
        mesh.materials.append(material)
    if smooth:
        for polygon in mesh.polygons:
            polygon.use_smooth = True
    return tag(obj, role)


def euler_of(quaternion):
    return Quaternion(quaternion).to_euler("XYZ")


def place(obj, spec):
    obj.location = spec["location"]
    if "quaternion" in spec:
        obj.rotation_mode = "XYZ"
        obj.rotation_euler = euler_of(spec["quaternion"])
    if "scale" in spec:
        obj.scale = spec["scale"]
    return obj


# ---------------------------------------------------------------- 几何


def mesh_box(name, size, origin=(0.0, 0.0, 0.0)):
    """轴对齐长方体。origin 是盒体中心，size 是三边全长。"""
    sx, sy, sz = (value / 2.0 for value in size)
    ox, oy, oz = origin
    verts = [
        (ox - sx, oy - sy, oz - sz),
        (ox + sx, oy - sy, oz - sz),
        (ox + sx, oy + sy, oz - sz),
        (ox - sx, oy + sy, oz - sz),
        (ox - sx, oy - sy, oz + sz),
        (ox + sx, oy - sy, oz + sz),
        (ox + sx, oy + sy, oz + sz),
        (ox - sx, oy + sy, oz + sz),
    ]
    faces = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    return mesh


def mesh_uv_sphere(name, radius=1.0, segments=64, rings=32):
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=segments, v_segments=rings, radius=radius)
    bm.to_mesh(mesh)
    bm.free()
    mesh.update()
    return mesh


def mesh_cylinder(name, radius, depth, segments=64):
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        cap_tris=False,
        segments=segments,
        radius1=radius,
        radius2=radius,
        depth=depth,
    )
    bm.to_mesh(mesh)
    bm.free()
    mesh.update()
    return mesh


def mesh_cone(name, radius, depth, segments=64):
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        cap_tris=False,
        segments=segments,
        radius1=radius,
        radius2=0.0,
        depth=depth,
    )
    bm.to_mesh(mesh)
    bm.free()
    mesh.update()
    return mesh


def mesh_plane(name, x, y, z=0.0):
    """水平面片，四角按世界坐标给。"""
    verts = [(x[0], y[0], z), (x[1], y[0], z), (x[1], y[1], z), (x[0], y[1], z)]
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], [(0, 1, 2, 3)])
    mesh.update()
    return mesh


def mesh_drape(name, x, flat, radius, amp, columns=64, rows=32):
    """衬布：铺在台面上、靠后折起一道圆弧接到背景板的布。

    只铺平的布会在静物背后留一条硬直边，看上去像台面上摊了张纸。这里把后半段按四分之一
    圆弧折上去（摄影里的无缝背景），布的边就落到画面外，也不会在物体后面再压一道直线。

    褶子是两段正弦错相位叠出来的：一条低频大褶定走向，一条高频小褶做布纹；四边用平滑窗
    压到 0，边缘才不会翘成硬纸板。全用确定函数，没有随机，重复生成的顶点逐位相同。
    """
    def window(t, edge=0.14):
        """0..1 的平滑窗：中间是 1，靠近两头收到 0。"""
        if t < edge:
            return 0.5 - 0.5 * math.cos(math.pi * t / edge)
        if t > 1.0 - edge:
            return 0.5 - 0.5 * math.cos(math.pi * (1.0 - t) / edge)
        return 1.0

    y0, y1 = flat
    flat_length = y1 - y0
    # radius 为 0 就是纯平铺：布一直铺到背景板脚下，中途不留台面。
    profile = flat_length + max(0.0, radius) * math.pi / 2.0
    verts = []
    for row in range(rows + 1):
        s = row / rows
        distance = s * profile
        if distance <= flat_length or radius <= 0.0:
            world_y = y0 + distance
            bend = 0.0
            on_flat = 1.0
        else:
            angle = (distance - flat_length) / radius
            world_y = y1 + radius * math.sin(angle)
            bend = radius * (1.0 - math.cos(angle))
            on_flat = max(0.0, 1.0 - angle / (math.pi / 2.0) * 1.6)
        for column in range(columns + 1):
            u = column / columns
            world_x = x[0] + (x[1] - x[0]) * u
            damp = window(u) * on_flat
            ripple = math.sin(u * math.pi * 3.0 + 0.4) * amp
            fold = math.sin(u * math.pi * 13.0 + s * 3.1) * amp * 0.45
            # 布面整体抬到褶子振幅之上：最低点也得高过台面，否则布会插进台面，
            # Freestyle 会在布与台面的交线上画出一道假褶。前缘再压回台面高度，
            # 布边才不会在画面下方留下一条生硬的台阶。
            front = min(1.0, distance / 0.7) ** 2 if flat_length > 0 else 1.0
            base_z = 0.0015 + 0.0125 * front
            verts.append((world_x, world_y, base_z + bend + (ripple + fold) * damp * front))
    faces = []
    for row in range(rows):
        for column in range(columns):
            a = row * (columns + 1) + column
            faces.append((a, a + 1, a + columns + 2, a + columns + 1))
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    return mesh


def mesh_backdrop(name, half_width, side_x, back_y, front_y, height):
    """背景纸：后墙加左右两面侧墙，合成一个网格。

    单面后墙只能挡住正后方。相机绕到侧面（75°）时，画面左侧越过台面尽头就是空场，
    台面厚度在那里切出一道台阶，看着像布景穿帮。围成 U 形后三个方位都有纸面兜住，
    墙角也是真的墙角。

    三个面放进同一个物体：单元副本按 `sketch_role` 锁物体，墙多一块不该多锁一次，
    锁物体数量与 `STILL_ROLES` 的对应关系保持不变。
    """
    verts = [
        # 后墙，法线朝 -Y（朝静物）
        (-half_width, back_y, 0.0),
        (half_width, back_y, 0.0),
        (half_width, back_y, height),
        (-half_width, back_y, height),
        # 左墙，法线朝 +X
        (-side_x, front_y, 0.0),
        (-side_x, back_y, 0.0),
        (-side_x, back_y, height),
        (-side_x, front_y, height),
        # 右墙，法线朝 -X
        (side_x, back_y, 0.0),
        (side_x, front_y, 0.0),
        (side_x, front_y, height),
        (side_x, back_y, height),
    ]
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], [(0, 1, 2, 3), (4, 5, 6, 7), (8, 9, 10, 11)])
    mesh.update()
    return mesh


# ---------------------------------------------------------------- 组装


def add_light(scene, role, name, spec, light_type="AREA"):
    data = bpy.data.lights.new(name, light_type)
    data.energy = spec["energy"]
    data.size = spec["size"]
    obj = bpy.data.objects.new(name, data)
    scene.collection.objects.link(obj)
    place(obj, {"location": spec["location"], "quaternion": spec["quaternion"]})
    return tag(obj, role)


def add_camera(scene, role, name, spec, location=None, quaternion=None, target=None):
    data = bpy.data.cameras.new(name)
    data.lens = spec["lens"]
    data.sensor_width = spec["sensor"]
    data.sensor_fit = "HORIZONTAL"
    obj = bpy.data.objects.new(name, data)
    scene.collection.objects.link(obj)
    if target is not None:
        from mathutils import Vector

        obj.location = location
        # 相机看向 -Z、上方向 +Y；给一个目标点就够了，不手抄四元数。
        obj.rotation_mode = "XYZ"
        obj.rotation_euler = (Vector(target) - Vector(location)).to_track_quat("-Z", "Y").to_euler("XYZ")
    else:
        place(
            obj,
            {
                "location": location or spec["location"],
                "quaternion": quaternion or spec["quaternion"],
            },
        )
    scene.camera = obj
    return tag(obj, role)


def build_core(scene, plaster, cube_material):
    """六件套：立方体、球体、两盏灯、相机。地面与台面由调用方决定。"""
    cube = link(scene, mesh_box("Cube", (2.0, 2.0, 2.0)), "Cube", "shape-cube", cube_material)
    place(cube, FROZEN["shape-cube"])

    sphere = link(
        scene,
        mesh_uv_sphere("Sphere", 1.0),
        "Sphere",
        "shape-sphere",
        plaster,
        smooth=True,
    )
    place(sphere, FROZEN["shape-sphere"])

    add_light(scene, "key-light", "Key Light", FROZEN["key-light"])
    add_light(scene, "fill-light", "Fill Light", FROZEN["fill-light"])
    return cube, sphere


def build_six_piece(scene):
    """六件套的静态物：立方体、球体、地面、主光、辅光。相机由各单元自己取景。"""
    plaster = principled("Matte plaster", PLASTER, 0.68)
    cube_material = principled("Stone cube", PLASTER, 0.68)
    ground_material = principled("Drawing ground", PAPER, 0.84)
    build_core(scene, plaster, cube_material)
    ground = link(
        scene, mesh_plane("Plane", (-100.0, 100.0), (-100.0, 100.0)), "Ground", "ground", ground_material
    )
    place(ground, FROZEN["ground"])


def build_light(scene):
    """光影单元的课堂场景：与 P0-28 固件逐位一致，只有六件套加地面。"""
    build_six_piece(scene)
    add_camera(scene, "camera-main", "Camera", FROZEN["camera-main"])
    scene.name = "Light and shadow"
    scene.render.resolution_x = 1600
    scene.render.resolution_y = 900
    return "light"


def build_composition(scene, camera_spec):
    """构图单元的六件套：与光影同一组静物，相机换成这一关的起始取景。"""
    build_six_piece(scene)
    soften_lights(scene)
    add_camera(
        scene,
        "camera-main",
        "Camera",
        camera_spec,
        location=camera_spec["location"],
        quaternion=camera_spec["quaternion"],
    )
    scene.name = "Composition"
    # 4:3 与关卡配置的 aspect 一致；判分按这个画幅投影。
    scene.render.resolution_x = 1200
    scene.render.resolution_y = 900
    return "composition"


def soften_lights(scene):
    """把静物／构图副本的灯换成柔光；光影单元的课堂副本不走这里。"""
    for role, spec in SOFT_LIGHTS.items():
        for obj in scene.objects:
            if obj.get(ROLE_ATTR) != role or obj.type != "LIGHT":
                continue
            obj.data.energy = spec["energy"]
            obj.data.size = spec["size"]


def build_still_life(scene):
    """统一静物：六件套 + 圆柱、圆锥、衬布、台面、背景板。"""
    plaster = principled("Matte plaster", PLASTER, 0.68)
    cube_material = principled("Stone cube", PLASTER, 0.68)
    fabric = principled("Drape fabric", FABRIC, 0.92)
    wood = principled("Table wood", WOOD, 0.78)
    backdrop_material = principled("Backdrop paper", BACKDROP, 0.9, gradient=BACKDROP)

    build_core(scene, plaster, cube_material)
    soften_lights(scene)

    # 台面顶面正好在 z = 0：静物按冻结姿态直接落在上面，不用重算高度。
    size = TABLE["size"]
    top = TABLE["center"][2]
    table = link(
        scene,
        mesh_box("Table", size, origin=(TABLE["center"][0], TABLE["center"][1], top - size[2] / 2.0)),
        "Table",
        "table",
        wood,
    )
    table.location = (0.0, 0.0, 0.0)

    cylinder_spec = SECONDARY["shape-cylinder"]
    cylinder = link(
        scene,
        mesh_cylinder("Cylinder", cylinder_spec["radius"], cylinder_spec["depth"]),
        "Cylinder",
        "shape-cylinder",
        plaster,
        smooth=True,
    )
    place(cylinder, {"location": cylinder_spec["location"]})

    cone_spec = SECONDARY["shape-cone"]
    cone = link(
        scene, mesh_cone("Cone", cone_spec["radius"], cone_spec["depth"]), "Cone", "shape-cone", plaster, smooth=True
    )
    place(cone, {"location": cone_spec["location"]})

    drape = link(
        scene,
        mesh_drape("Drape", DRAPE["x"], DRAPE["flat"], DRAPE["radius"], DRAPE["amp"]),
        "Drape",
        "drape",
        fabric,
        smooth=True,
    )
    drape.location = (0.0, 0.0, 0.0)

    backdrop = link(
        scene,
        mesh_backdrop(
            "Backdrop",
            BACKDROP_HALF_WIDTH,
            BACKDROP_SIDE_X,
            BACKDROP_Y,
            BACKDROP_FRONT_Y,
            BACKDROP_HEIGHT,
        ),
        "Backdrop",
        "backdrop",
        backdrop_material,
    )
    backdrop.location = (0.0, 0.0, 0.0)

    add_camera(
        scene,
        "camera-main",
        "Camera",
        STILL_CAMERA,
        location=STILL_CAMERA["location"],
        target=STILL_CAMERA["target"],
    )

    scene.name = "Still life"
    scene.render.resolution_x = 1200
    scene.render.resolution_y = 900
    return "still-life"


def stamp(scene, template_id):
    classroom_view.stamp(scene)
    scene[TEMPLATE_ID_ATTR] = template_id
    scene[TEMPLATE_VERSION_ATTR] = 1


def stamp_guard(scene, guard_key):
    """把单元边界写进场景：扩展打开副本时照它上锁，不靠外部再传一份配置。"""
    spec = GUARD_SPECS[guard_key]
    scene[UNIT_ATTR] = spec["unit"]
    scene[GUARD_ATTR] = json.dumps(spec, ensure_ascii=False, sort_keys=True)


def build_units(out_dir):
    """四份练习副本，一次生成。

    明暗副本用六件套（与 P0-28 的三关、既有对照图逐位一致）；走进画室副本用整组
    十件静物；构图两关共用同一组六件套，各存一份、各自带本关的起始机位与镜头，
    学生换关时看到的就是这一关的起点。四份都写 `sketch_template_id=light`／`v1`，
    扩展才认得出这是课堂文档；边界写在各自的 `sketch_guard` 里。
    """
    os.makedirs(out_dir, exist_ok=True)
    plans = (
        ("unit-studio", "studio", build_still_life),
        (
            "unit-composition-how-big",
            "composition-01-how-big",
            lambda scene: build_composition(scene, COMPOSITION_LEVELS["composition-01-how-big"]),
        ),
        (
            "unit-composition-where",
            "composition-02-where",
            lambda scene: build_composition(scene, COMPOSITION_LEVELS["composition-02-where"]),
        ),
        ("unit-light", "light", build_light),
    )
    record = []
    for name, guard_key, builder in plans:
        scene = reset_scene()
        builder(scene)
        stamp(scene, "light")
        stamp_guard(scene, guard_key)
        document = report(scene, name)
        path = os.path.join(out_dir, "%s.blend" % name)
        bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(path), compress=False)
        record.append(
            {
                "file": os.path.basename(path),
                "unit": GUARD_SPECS[guard_key]["unit"],
                "level": GUARD_SPECS[guard_key].get("level"),
                "guard": GUARD_SPECS[guard_key],
                "objects": sorted(document["objects"]),
                "poses": document["objects"],
                "lights": document["lights"],
                "cameras": document["cameras"],
                "resolution": document["resolution"],
                "camera": document["cameras"].get("camera-main"),
            }
        )
    return record


# ---------------------------------------------------------------- 报告


def report(scene, variant):
    """导出可对账的姿态表。键用协议 id，值与固件同口径（世界变换 + 灯参数 + 镜头）。"""
    # 刚改过的 location/rotation 不会自己进 matrix_world，读之前推一次依赖图。
    bpy.context.view_layer.update()
    objects = {}
    lights = {}
    cameras = {}
    for obj in scene.objects:
        role = obj.get(ROLE_ATTR)
        if not isinstance(role, str):
            continue
        location, rotation, scale = obj.matrix_world.decompose()
        objects[role] = {
            "object": obj.name,
            "location": [round(float(v), 6) for v in location],
            "rotationQuaternion": [
                round(float(rotation.w), 6),
                round(float(rotation.x), 6),
                round(float(rotation.y), 6),
                round(float(rotation.z), 6),
            ],
            "scale": [round(float(v), 6) for v in scale],
        }
        if obj.type == "LIGHT":
            lights[role] = {"energy": round(float(obj.data.energy), 6), "size": round(float(obj.data.size), 6)}
        if obj.type == "CAMERA":
            cameras[role] = {"lens": round(float(obj.data.lens), 6), "sensorWidth": float(obj.data.sensor_width)}
    return {
        "variant": variant,
        "templateId": scene.get(TEMPLATE_ID_ATTR),
        "templateVersion": scene.get(TEMPLATE_VERSION_ATTR),
        "scene": scene.name,
        "resolution": [scene.render.resolution_x, scene.render.resolution_y],
        "objects": objects,
        "lights": lights,
        "cameras": cameras,
    }


def assert_frozen(document):
    """light 副本必须与 P0-28 固件一致，差一点就当场失败，别等 verify.mjs 才发现。"""
    problems = []
    for role, expect in FROZEN.items():
        actual = document["objects"].get(role)
        if actual is None:
            problems.append("%s 缺失" % role)
            continue
        for key, value in zip(("location", "rotationQuaternion", "scale"), ("location", "quaternion", "scale")):
            if key == "scale" and "scale" not in expect:
                continue
            current = actual[key]
            target = list(expect[value])
            if key == "rotationQuaternion":
                # 四元数允许整体取反（同一旋转）
                if max(abs(a - b) for a, b in zip(current, target)) > 1e-4 and max(
                    abs(a + b) for a, b in zip(current, target)
                ) > 1e-4:
                    problems.append("%s.%s %s ≠ %s" % (role, key, current, target))
                continue
            if max(abs(a - b) for a, b in zip(current, target)) > 1e-4:
                problems.append("%s.%s %s ≠ %s" % (role, key, current, target))
    if problems:
        raise SystemExit("冻结姿态不符：\n  " + "\n  ".join(problems))


def main():
    options = args()
    if options["variant"] == "units":
        if not options["out-dir"]:
            raise SystemExit("--variant units 需要 --out-dir")
        record = build_units(options["out-dir"])
        if options["report"]:
            os.makedirs(os.path.dirname(os.path.abspath(options["report"])), exist_ok=True)
            with open(options["report"], "w", encoding="utf-8") as handle:
                json.dump({"variant": "units", "units": record}, handle, ensure_ascii=False, indent=1)
        print("BUILD_JSON_BEGIN")
        print(json.dumps({"variant": "units", "units": [item["unit"] for item in record]}))
        print("BUILD_JSON_END")
        return

    scene = reset_scene()
    if options["variant"] == "light":
        template_id = build_light(scene)
    elif options["variant"] == "composition":
        template_id = build_composition(scene, COMPOSITION_LEVELS["composition-01-how-big"])
    else:
        template_id = build_still_life(scene)
    stamp(scene, template_id)

    document = report(scene, options["variant"])
    if options["variant"] == "light":
        assert_frozen(document)

    if options["report"]:
        os.makedirs(os.path.dirname(os.path.abspath(options["report"])), exist_ok=True)
        with open(options["report"], "w", encoding="utf-8") as handle:
            json.dump(document, handle, ensure_ascii=False, indent=1)

    if options["blend"]:
        os.makedirs(os.path.dirname(os.path.abspath(options["blend"])), exist_ok=True)
        bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(options["blend"]), compress=False)

    print("BUILD_JSON_BEGIN")
    print(json.dumps({"variant": options["variant"], "objects": sorted(document["objects"])}, ensure_ascii=False))
    print("BUILD_JSON_END")


if __name__ == "__main__":
    main()
