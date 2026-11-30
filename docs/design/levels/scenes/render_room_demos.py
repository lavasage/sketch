"""用当前画室的默认 EEVEE 渲染，替换网页上的旧灰棚示范图。

打开的是已经建好的 studio-room*.blend，不改材质节点，只摆示范要用的物体和机位。
"""

import math
import sys
from pathlib import Path

import bpy
from mathutils import Vector

ARGS = sys.argv[sys.argv.index("--") + 1 :]
parsed = {}
index = 0
while index < len(ARGS):
    parsed[ARGS[index].lstrip("-")] = ARGS[index + 1]
    index += 2
BLENDS = Path(parsed["blends"]).resolve()
OUT = Path(parsed["out"]).resolve()
OUT.mkdir(parents=True, exist_ok=True)


def setup(scene):
    scene.render.resolution_x = 1200
    scene.render.resolution_y = 900
    scene.render.resolution_percentage = 100
    scene.render.engine = "BLENDER_EEVEE_NEXT"
    scene.render.film_transparent = False
    scene.render.use_freestyle = False
    scene.render.use_stamp_filename = False
    scene.render.image_settings.file_format = "JPEG"
    scene.render.image_settings.quality = 92
    scene.render.image_settings.color_mode = "RGB"
    try:
        scene.eevee.taa_render_samples = 32
    except Exception:
        pass


def render_to(scene, path):
    scene.render.filepath = str(path)
    bpy.ops.render.render(write_still=True)
    print("WROTE", path)


def load(name):
    bpy.ops.wm.open_mainfile(filepath=str(BLENDS / name))
    scene = bpy.context.scene
    setup(scene)
    return scene


def by_role(role):
    for obj in bpy.context.scene.objects:
        if obj.get("sketch_role") == role:
            return obj
    return None


def plaster(name):
    material = bpy.data.materials.new(name)
    material.use_nodes = True
    node = next(item for item in material.node_tree.nodes if item.type == "BSDF_PRINCIPLED")
    node.inputs["Base Color"].default_value = (0.78, 0.76, 0.72, 1)
    node.inputs["Roughness"].default_value = 0.62
    return material


def orbit(camera, target, azimuth):
    offset = camera.location - Vector(target)
    flat = Vector((offset.x, offset.y, 0))
    radius = flat.length or 1.0
    height = offset.z
    base = math.atan2(flat.x, flat.y)
    angle = base + math.radians(azimuth)
    camera.location = Vector(target) + Vector((math.sin(angle) * radius, math.cos(angle) * radius, height))
    camera.rotation_mode = "XYZ"
    direction = Vector(target) - camera.location
    camera.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler("XYZ")


def views():
    scene = load("studio-room-walk-around.blend")
    camera = scene.camera
    shapes = [obj for obj in scene.objects if str(obj.get("sketch_role") or "").startswith("shape-")]
    if not shapes or camera is None:
        raise SystemExit("环绕画室缺少静物或相机")
    center = sum((obj.matrix_world.translation for obj in shapes), Vector()) / len(shapes)
    center.z = sum(obj.matrix_world.translation.z for obj in shapes) / len(shapes)
    home = camera.location.copy()
    home_rot = camera.rotation_euler.copy()
    camera.rotation_mode = "XYZ"
    shots = (("oblique", None), ("front", 0), ("side", 70))
    for name, azimuth in shots:
        if azimuth is None:
            camera.location = home
            camera.rotation_euler = home_rot
        else:
            orbit(camera, center, azimuth)
        render_to(scene, OUT / f"studio-view-{name}.jpg")


def composition():
    scene = load("studio-room-composition.blend")
    sys.path.insert(0, str(Path(__file__).resolve().parents[4] / "extensions"))
    from sketch_classroom import roles, student_objects
    student_objects.ensure_requested_subjects(scene, roles.COMPOSITION_SIZE)
    roles.activate_composition_lesson(roles.COMPOSITION_SIZE)
    camera = scene.camera
    for name, lens in (("small", 42), ("fit", 75), ("full", 98)):
        camera.data.lens = lens
        render_to(scene, OUT / f"composition-{name}.jpg")
    roles.activate_composition_lesson(roles.COMPOSITION_POSITION)
    camera.rotation_mode = "XYZ"
    camera.rotation_euler = tuple(math.radians(angle) for angle in (75.5, 0, 2.4))
    render_to(scene, OUT / "composition-position.jpg")


def shadow():
    scene = load("studio-room-shadow-tile.blend")
    key = by_role("key-light")
    if key is None:
        raise SystemExit("影子进格缺少主光")
    render_to(scene, OUT / "light-01-shadow-tile-start.jpg")
    key.location = (-0.45, 0.495, 0.735)
    render_to(scene, OUT / "light-01-shadow-tile-solved.jpg")


def lighting_studies():
    sys.path.insert(0, str(Path(__file__).resolve().parents[4] / "extensions"))
    from sketch_classroom import lighting

    for lesson in ("light-04-three-planes", "light-04-kinds", "light-06-real-source"):
        scene = load("studio-room-shadow-tile.blend")
        lighting.prepare(scene, lesson)
        key = by_role("key-light")
        if lesson == "light-04-kinds":
            render_to(scene, OUT / "light-hard-shadow.jpg")
            key.data.type = "AREA"
            key.data.size = 0.35
            render_to(scene, OUT / "light-soft-shadow.jpg")
        elif lesson == "light-06-real-source":
            key.location = (-0.55, -0.45, 0.45)
            key.rotation_mode = "XYZ"
            key.rotation_euler = (math.radians(62), 0, math.radians(-24))
            key.data.color = (0.9, 0.95, 1)
            render_to(scene, OUT / "light-window.jpg")
        else:
            key.location = (0.45, -0.45, 0.55)
            render_to(scene, OUT / "light-three-planes.jpg")


def _subject(material):
    bpy.ops.mesh.primitive_cube_add(size=0.24, location=(-0.3, 0.105, 0.12))
    cube = bpy.context.active_object
    cube.data.materials.append(material)
    bpy.ops.mesh.primitive_uv_sphere_add(radius=0.15, location=(0.083, 0.023, 0.15))
    sphere = bpy.context.active_object
    sphere.data.materials.append(material)
    for polygon in sphere.data.polygons:
        polygon.use_smooth = True


def _lights(key_location, key_energy, fill_location, fill_energy):
    key = by_role("key-light")
    fill = by_role("fill-light")
    if key is None or fill is None:
        raise SystemExit("画室缺少主光或辅光")
    key.location = key_location
    fill.location = fill_location
    key.data.energy = key_energy
    fill.data.energy = fill_energy


def light_levels():
    """光影第 2、3 关的起止图。坐标按新画室（台面附近 1 米内），不用旧灰棚的数米灯位。"""
    scene = load("studio-room-light.blend")
    _subject(plaster("示范石膏"))
    shots = (
        ("light-02-rembrandt-key-start.jpg", (0.0, -1.15, 0.95), 40, (0.55, -0.85, 0.7), 36),
        ("light-02-rembrandt-key-solved.jpg", (-1.05, -0.35, 1.35), 80, (0.7, -0.9, 0.5), 8),
        ("light-03-ask-the-agent-start.jpg", (0.0, -1.4, 0.55), 55, (0.3, -0.4, 0.35), 1),
        ("light-03-ask-the-agent-solved.jpg", (0.7, 0.15, 1.05), 48, (-0.45, -1.1, 0.5), 8),
    )
    for name, key_location, key_energy, fill_location, fill_energy in shots:
        _lights(key_location, key_energy, fill_location, fill_energy)
        render_to(scene, OUT / name)


if __name__ == "__main__":
    only = parsed.get("only")
    if only == "composition":
        composition()
    elif only == "lights":
        light_levels()
    elif only == "lighting-studies":
        lighting_studies()
    else:
        views()
        composition()
        shadow()
        lighting_studies()
