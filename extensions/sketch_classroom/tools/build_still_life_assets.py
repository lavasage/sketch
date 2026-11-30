"""生成十二件自建课堂素材，无外部模型或纹理。"""

import argparse
import math
import sys
from pathlib import Path

import bpy

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from sketch_classroom.still_life import ASSETS, ASSET_ATTR
from sketch_classroom.lathe_mesh import GLASS_PROFILE, lathe_geometry


def material(name, gray, roughness, metallic=0, transmission=0):
    value = bpy.data.materials.new(name)
    value.diffuse_color = (gray, gray, gray, 1)
    value.use_raytrace_refraction = transmission > 0
    value.roughness = roughness
    value.metallic = metallic
    value.use_nodes = True
    shader = next(node for node in value.node_tree.nodes if node.type == "BSDF_PRINCIPLED")
    shader.inputs["Base Color"].default_value = (gray, gray, gray, 1)
    shader.inputs["Roughness"].default_value = roughness
    shader.inputs["Metallic"].default_value = metallic
    shader.inputs["Transmission Weight"].default_value = transmission
    return value


class Geometry:
    def __init__(self):
        self.vertices = []
        self.faces = []
        self.groups = []

    def add(self, vertices, faces, slot, smooth=False):
        offset = len(self.vertices)
        self.vertices.extend(vertices)
        self.faces.extend(tuple(index + offset for index in face) for face in faces)
        self.groups.extend((slot, smooth[index] if isinstance(smooth, list) else smooth)
                           for index in range(len(faces)))

    def lathe(self, rings, slot=0, count=48):
        vertices, faces, smooth = lathe_geometry(rings, count)
        self.add(vertices, faces, slot, smooth)

    def box(self, size, center, slot):
        points = [tuple(origin + sign * length / 2 for origin, sign, length in zip(center, signs, size))
                  for signs in ((-1, -1, -1), (1, -1, -1), (1, 1, -1), (-1, 1, -1),
                                (-1, -1, 1), (1, -1, 1), (1, 1, 1), (-1, 1, 1))]
        self.add(points, [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4),
                          (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)], slot)

    def cloth(self, deep):
        vertices, faces = [], []
        nx, ny = 42, 40
        for row in range(ny + 1):
            v = row / ny
            for col in range(nx + 1):
                u = col / nx
                drop = max(0, (0.30 - v) / 0.30) ** 1.5
                fold = math.sin(u * math.pi * (12 if deep else 7) + 2.4 * v)
                z = -(0.36 if deep else 0.11) * drop + 0.019 * fold * (0.24 + drop)
                vertices.append(((u - 0.5) * 1.16, (v - 0.5) * 0.95 + 0.025 * fold * drop, z))
        for row in range(ny):
            for col in range(nx):
                index = row * (nx + 1) + col
                faces.append((index, index + 1, index + nx + 2, index + nx + 1))
        self.add(vertices, faces, 0, True)


def build(asset, target):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    plaster = material("课堂石膏", .59, 0.68)
    geometry = Geometry()
    paints = []
    if asset == "asset-vase":
        geometry.lathe([
            (0, 0), (0, .049), (.002, .052), (.009, .053), (.025, .064),
            (.06, .076), (.095, .080), (.126, .075), (.16, .060),
            (.194, .037), (.21, .032), (.232, .031), (.243, .032),
            (.246, .0345), (.2485, .035), (.25, .034), (.25, .029),
            (.248, .028), (.237, .026), (.21, .025), (.03, .014), (.025, 0),
        ], count=80)
        paints = [material("石墨灰亮釉", .15, .17)]
    elif asset == "asset-pottery-jar":
        geometry.lathe([
            (0, 0), (0, .066), (.002, .068), (.009, .069), (.035, .082),
            (.075, .100), (.11, .104), (.14, .100), (.154, .0955),
            (.156, .0952), (.1575, .0943), (.159, .0940), (.161, .0937),
            (.163, .0927), (.165, .0922), (.17, .091), (.188, .081),
            (.202, .069), (.208, .066), (.212, .067), (.215, .071),
            (.217, .072), (.219, .0715), (.22, .070), (.22, .064),
            (.219, .062), (.217, .061), (.208, .060), (.197, .061),
            (.181, .076), (.155, .086), (.105, .095), (.035, .073), (.023, 0),
        ], count=80)
        paints = [material("浅灰素陶", .62, .47)]
    elif asset == "asset-wine-bottle":
        geometry.lathe([(0, 0), (0, .037), (.018, .041), (.19, .041),
                        (.223, .026), (.245, .014), (.295, .014), (.300, .016),
                        (.302, .011), (.285, .010), (.021, .032), (.02, 0)])
        paints = [material("深色瓶玻璃", .075, .17, transmission=.66)]
    elif asset == "asset-glass":
        geometry.lathe(GLASS_PROFILE)
        paints = [material("清玻璃", .94, .11, transmission=.99)]
    elif asset == "asset-bowl":
        geometry.lathe([(0, 0), (0, .046), (.013, .052), (.036, .079), (.077, .107),
                        (.08, .108), (.08, .102), (.041, .079), (.016, .044), (.014, 0)])
        paints = [material("白瓷", .77, .30)]
    elif asset in ("asset-apple", "asset-pear"):
        apple = asset == "asset-apple"
        rings = [(0, 0), (.006, .029), (.026, .045), (.056, .040), (.070, .028), (.074, 0)] if apple else [
            (0, 0), (.005, .028), (.035, .039), (.065, .031), (.083, .020), (.105, .014), (.11, 0)]
        geometry.lathe(rings, count=32)
        h = rings[-1][0]
        geometry.lathe([(h-.005, 0), (h-.005, .0021), (h+.016, .0017), (h+.016, 0)], 1, 12)
        paints = [material("果皮", .32 if apple else .55, .47),
                  material("果蒂", .065, .8)]
    elif asset == "asset-book":
        geometry.box((.151, .223, .028), (.002, 0, .018), 0)
        geometry.box((.160, .232, .004), (0, 0, .002), 1)
        # Depressed hinge separates the spine strip and front board inside the original cover outline.
        geometry.box((.007, .232, .032), (-.0765, 0, .020), 1)
        geometry.box((.0018, .232, .0027), (-.0721, 0, .03335), 1)
        geometry.box((.1512, .232, .004), (.0044, 0, .034), 1)
        paints = [material("浅灰纸页切口", .79, .87), material("炭黑布面书封", .043, .81)]
    elif asset == "asset-candlestick":
        geometry.lathe([(0, 0), (0, .045), (.01, .045), (.02, .028), (.076, .012),
                        (.091, .023), (.099, .024), (.102, .015), (.098, 0)])
        geometry.lathe([(.10, 0), (.10, .013), (.222, .013), (.226, 0)], 1)
        geometry.lathe([(.225, 0), (.225, .0012), (.232, .0012), (.232, 0)], 2, 12)
        paints = [material("磨砂金属", .34, .28, metallic=.89),
                  material("蜡", .81, .49), material("烛芯", .028, .9)]
    elif asset == "asset-wooden-box":
        geometry.box((.26, .18, .012), (0, 0, .006), 0)
        for sign in (-1, 1):
            geometry.box((.26, .012, .113), (0, sign*.084, .0685), 0)
            geometry.box((.012, .156, .113), (sign*.124, 0, .0685), 0)
        paints = [material("木材", .31, .74)]
    else:
        geometry.cloth(asset == "asset-cloth-drop")
        paints = [material("棉布", .23, .90)]

    z_min = min(z for _, _, z in geometry.vertices)
    mesh = bpy.data.meshes.new(ASSETS[asset])
    mesh.from_pydata([(x, y, z - z_min) for x, y, z in geometry.vertices], [], geometry.faces)
    mesh.update()
    for _ in paints:
        mesh.materials.append(plaster)
    for polygon, (slot, smooth) in zip(mesh.polygons, geometry.groups):
        polygon.material_index = slot
        polygon.use_smooth = smooth
    obj = bpy.data.objects.new("SketchAsset", mesh)
    bpy.context.scene.collection.objects.link(obj)
    if asset == "asset-book":
        bevel = obj.modifiers.new("封皮滚边", "BEVEL")
        bevel.width = 0.00065
        bevel.segments = 3
        bevel.harden_normals = True
    obj[ASSET_ATTR] = asset
    obj["sketch_asset_license"] = "CC0-1.0"
    obj["sketch_plaster"] = plaster
    obj["sketch_real_materials"] = {str(index): item for index, item in enumerate(paints)}
    # Distribute the scene and its mesh/material dependencies without the workstation's UI state.
    bpy.data.libraries.write(str(target), {bpy.context.scene}, compress=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out-dir", type=Path, required=True)
    parser.add_argument("--asset", choices=ASSETS, help="只重建指定的课堂素材")
    options = parser.parse_args(sys.argv[sys.argv.index("--") + 1:])
    options.out_dir.mkdir(parents=True, exist_ok=True)
    for asset in (options.asset,) if options.asset else ASSETS:
        build(asset, options.out_dir.resolve() / (asset + ".blend"))
