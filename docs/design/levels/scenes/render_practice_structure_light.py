"""Render unit 04/05 plates with Blender -b -P this_file -- <temporary directory>.
Then run python this_file <same directory> to letter and encode the classroom JPEGs.
"""
import json
import math
import os
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ASSETS = HERE.parents[3] / "apps/web/public/blender-lessons"
WIDTH, HEIGHT = 840, 546


def render_plates(work):
    import bpy
    from mathutils import Vector
    work.mkdir(parents=True, exist_ok=True)
    sys.path.insert(0, str(HERE))
    import render_structure_details as structure
    from sketch_classroom import lighting

    def load(unit):
        bpy.ops.wm.open_mainfile(filepath=str(ASSETS / f"studio-room-{unit}.blend"))
        return bpy.context.scene

    def shoot(name, width=WIDTH):
        scene = bpy.context.scene
        scene.render.engine = "CYCLES"
        scene.cycles.samples = 32
        scene.cycles.use_denoising = True
        scene.render.resolution_x = width
        scene.render.resolution_y = HEIGHT
        scene.render.resolution_percentage = 100
        scene.render.image_settings.file_format = "PNG"
        scene.render.image_settings.color_mode = "RGB"
        for prop in scene.render.bl_rna.properties:
            if prop.identifier.startswith("use_stamp"):
                setattr(scene.render, prop.identifier, False)
        scene.render.filepath = str(work / f"{name}.png")
        bpy.ops.render.render(write_still=True)

    for i, model in enumerate((structure.lamp, structure.jar, structure.book, structure.vase), 1):
        scene = load("structure")
        clay = structure.principled("石膏浅灰", structure.gray(.60), .55)
        metal = structure.principled("深灰金属", structure.gray(.10), .28, metallic=.72)
        original = set(scene.objects)
        target, offset, scale = model(clay, metal)
        if model == structure.jar:
            target, scale = (0, 0, .095), .415
        if model == structure.vase:
            scale = .425
            # Lesson front view places the sphere/cylinder study left of its reference.
            for obj in set(scene.objects) - original:
                obj.location.x *= -1
        camera = scene.camera
        camera.data.type = "ORTHO"
        camera.data.ortho_scale = scale
        camera.rotation_mode = "XYZ"
        camera.location = Vector(target) + Vector(offset)
        camera.rotation_euler = (-Vector(offset)).to_track_quat("-Z", "Y").to_euler()
        if model in (structure.lamp, structure.book):
            from bpy_extras.object_utils import world_to_camera_view
            scene.render.resolution_x, scene.render.resolution_y = WIDTH, HEIGHT
            bpy.context.view_layer.update()
            coords = ((0, 0, .20), (0, 0, .23)) if i == 1 else ((-.078, -.035, .027),)
            points = [world_to_camera_view(scene, camera, Vector(point)) for point in coords]
            (work / f"04-{i}.json").write_text(json.dumps([(p.x, 1-p.y) for p in points]))
        shoot(f"04-{i}")

    scene = load("shadow-tile")
    key = next(obj for obj in scene.objects if obj.get("sketch_role") == "key-light")
    key.location = (-.45, .495, .735)
    shoot("05-1")

    def prepare(lesson):
        scene = load("shadow-tile")
        lighting.prepare(scene, lesson)
        lights = {o.get("sketch_role"): o for o in scene.objects if o.type == "LIGHT"}
        return scene, lights["key-light"], lights["fill-light"]

    scene, key, fill = prepare("light-04-three-planes")
    key.location = (.45, -.45, .55)
    shoot("05-2")

    write_markers(scene, key, work)
    scene, key, fill = prepare("light-04-kinds")
    shoot("hard", WIDTH // 2)
    key.data.type = "AREA"
    key.data.size = .35
    shoot("soft", WIDTH // 2)

    scene, key, fill = prepare("light-06-real-source")
    key.location = (-.55, -.45, .45)
    key.rotation_mode = "XYZ"
    key.rotation_euler = (math.radians(62), 0, math.radians(-24))
    key.data.color = (.90, .95, 1.)
    scene.camera.data.shift_y += .04  # Keep the rear window frame inside the wider crop.
    shoot("05-5")

    scene, key, fill = prepare("light-07-contrast")
    for name, watts in (("fill-low", 5), ("fill-raised", 20)):
        fill.data.energy = watts
        shoot(name, WIDTH // 2)


def write_markers(scene, key, work):
    """Choose actual interior points from the same camera-ray classification used for scoring."""
    import bpy
    from mathutils import Vector
    from sketch_classroom import annotation_regions as regions

    camera = scene.camera
    frame = camera.data.view_frame(scene=scene)
    left, right = min(p.x for p in frame), max(p.x for p in frame)
    bottom, top = min(p.y for p in frame), max(p.y for p in frame)
    cols, rows = regions.COLUMNS, regions.ROWS

    def ray(col, row):
        local = Vector((left + (right-left)*(col+.5)/cols,
                        top - (top-bottom)*(row+.5)/rows, frame[0].z))
        return camera.matrix_world.translation, camera.matrix_world.to_quaternion() @ local.normalized()

    cube = next(o for o in scene.objects if o.get("sketch_role") == "subject-cube")
    visible = {o for o in scene.objects if o.visible_get() and not o.hide_render}
    tiles = regions.sample_regions(scene, bpy.context.evaluated_depsgraph_get(), ray,
                                   visible, cube, key)["tiles"]
    markers = []
    for target in "1234":
        cells = [(i % cols, i // cols) for i, value in enumerate(tiles) if value == target]
        cx = sum(x for x, _ in cells) / len(cells)
        cy = sum(y for _, y in cells) / len(cells)
        x, y = min(cells, key=lambda cell: (cell[0]-cx)**2 + (cell[1]-cy)**2)
        markers.append(((x+.5)/cols, (y+.5)/rows))
    (work / "markers.json").write_text(json.dumps(markers), encoding="utf-8")


def encode(work):
    from PIL import Image, ImageDraw, ImageFont, ImageOps

    out = ASSETS / "levels/practice"
    out.mkdir(parents=True, exist_ok=True)
    font_name = os.environ.get("SKETCH_LABEL_FONT", "msyhbd.ttc")
    font = ImageFont.truetype(font_name, 29)
    caption_font = ImageFont.truetype(font_name, 39)

    def source(name):
        return Image.open(work / f"{name}.png").convert("RGB")

    def gray(name):
        return ImageOps.grayscale(source(name)).convert("RGB")

    captions = {
        "04-1": "灯杆从下方伸进灯罩 3 厘米",
        "04-2": "罐口向内压低，留出一圈厚边",
        "04-3": "书脊沿 Y 方向留一道窄亮边",
        "04-4": "左侧用球和柱概括右侧花瓶",
        "05-1": "方体投影盖住红格，影尖靠近黄线",
        "05-2": "看顶面与两侧的三个明度",
        "05-3": "依次点亮面、灰面、暗面和投影",
        "05-4": "同一机位与灯位，观察投影边缘",
        "05-5": "迎窗一侧受光，背窗一侧变暗",
        "05-6": "主光固定 40 W，观察辅光抬亮暗面",
    }

    def save(image, name):
        plate = Image.new("RGB", (960, 720), "#242424")
        plate.paste(image.resize((960, 624), Image.Resampling.LANCZOS), (0, 0))
        ImageDraw.Draw(plate).text((480, 671), captions[name], font=caption_font, anchor="mm", fill="white")
        plate.save(out / f"{name}.jpg", quality=90, optimize=True, subsampling=0)

    def label(image, position, caption):
        draw = ImageDraw.Draw(image)
        x, y = position
        box = draw.textbbox((x, y), caption, font=font, anchor="lt")
        draw.rounded_rectangle((box[0]-8, box[1]-6, box[2]+8, box[3]+6),
                               radius=4, fill="#282828")
        draw.text((x,y), caption, font=font, anchor="lt", fill="white")

    for i in range(1, 5):
        plate = gray(f"04-{i}")
        if i in (1, 3):
            draw = ImageDraw.Draw(plate)
            points = json.loads((work / f"04-{i}.json").read_text())
            x, y = round(points[0][0]*WIDTH), round(points[0][1]*HEIGHT)
            if i == 1:
                end = round(points[1][1]*HEIGHT)
                draw.line((x+19,y,x+32,y,x+32,end,x+19,end), fill="#563e29", width=4)
                label(plate, (x+48,(y+end)//2-11), "套接 3 cm")
            else:
                # Two-tone leader remains visible over both the table and the book.
                line = [(x,y), (x+40,y+60), (x+110, HEIGHT-46)]
                draw.line(line, fill="#262626", width=5)
                draw.line(line, fill="white", width=2)
                label(plate, (x+120,HEIGHT-54), "书脊倒角")
        save(plate, f"04-{i}")
    tile = source("05-1")
    # Lift the two existing painted guides under the cast shadow to thumbnail contrast.
    pixels = tile.load()
    for y in range(HEIGHT):
        for x in range(WIDTH):
            r, g, b = pixels[x, y]
            if r > g + 10 and g < b + 5:
                pixels[x, y] = (max(r, 182), g, b)
            elif min(r, g) > b + 10 and r > g:
                pixels[x, y] = (max(r, 214), max(g, 172), b)
    save(tile.crop((130, 108, 730, 498)), "05-1")
    planes = gray("05-2")
    save(planes, "05-2")
    draw = ImageDraw.Draw(planes)
    markers = json.loads((work / "markers.json").read_text(encoding="utf-8"))
    for (x, y), title in zip(markers, "亮灰暗影", strict=True):
        x, y = round(x * WIDTH), round(y * HEIGHT)
        draw.ellipse((x-7,y-7,x+7,y+7), fill="#ebdca8", outline="#171717", width=2)
        label(planes, (x+12,y-13), title)
    save(planes, "05-3")
    save(gray("05-5"), "05-5")
    for card, halves in (("05-4", (("hard","点光 · 硬影"), ("soft","面光 · 软影"))),
                         ("05-6", (("fill-low","辅光 5 W"), ("fill-raised","辅光 20 W")))):
        plate = Image.new("RGB", (WIDTH, HEIGHT))
        for idx, (name, text) in enumerate(halves):
            x = idx * WIDTH // 2
            detail = gray(name).crop((55, 90, 391, 527))
            plate.paste(detail.resize((WIDTH // 2, HEIGHT), Image.Resampling.LANCZOS), (x, 0))
            label(plate, (x+18, 18), text)
        ImageDraw.Draw(plate).line((WIDTH//2,0,WIDTH//2,HEIGHT), fill="#dddddd", width=2)
        save(plate, card)


if __name__ == "__main__":
    if "--" in sys.argv:
        render_plates(Path(sys.argv[sys.argv.index("--")+1]).resolve())
    else:
        encode(Path(sys.argv[1]))
