"""Assemble annotated practice plates from render_practice_material_space.py.

python label_practice_material_space.py <render-folder> --font <CJK-font-file>
"""
import argparse
import json
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont, ImageOps

ROOT = Path(__file__).resolve().parents[4]
OUTPUT = ROOT / "apps/web/public/blender-lessons/levels/practice"
SIZE = (960, 720)
PAPER, INK = "#eeeeee", "#262626"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("renders", type=Path)
    parser.add_argument("--font", type=Path, required=True)
    args = parser.parse_args()
    font = ImageFont.truetype(str(args.font), 34)
    marker_font = ImageFont.truetype(str(args.font), 25)
    OUTPUT.mkdir(parents=True, exist_ok=True)

    def load(name):
        with Image.open(args.renders / (name + ".png")) as image:
            return image.convert("L").convert("RGB")

    def save(name, image):
        image.save(OUTPUT / (name + ".jpg"), quality=91, optimize=True, subsampling=0)

    def compare(name, states, captions, crop_box):
        image = Image.new("RGB", SIZE, PAPER)
        draw = ImageDraw.Draw(image)
        for index, (state, caption) in enumerate(zip(states, captions)):
            panel = load(name + "-" + state)
            panel = panel.crop(crop_box)
            x = index * 482
            # Use identical coordinates for both states so the subject stays registered.
            fitted = ImageOps.contain(panel, (478, 620), Image.Resampling.LANCZOS)
            image.paste(fitted, (x + (478 - fitted.width) // 2, (620 - fitted.height) // 2))
            draw.text((x + 239, 662), caption, fill=INK, font=font, anchor="mm")
        draw.line((480, 30, 480, 690), fill="#ababab", width=2)
        save(name, image)

    compare("06-1", ("before", "after"), ("原色 0.76", "调深 0.30"), (206, 0, 754, 624))
    compare("06-2", ("before", "after"), ("糙度 0.15", "糙度 0.75"), (206, 0, 754, 624))
    compare("06-3", ("before", "after"), ("金属度 0", "金属度 1"), (206, 0, 754, 624))
    compare("07-3", ("front", "middle"), ("F/2.8 · 对焦书", "F/2.8 · 对焦罐"), (213, 149, 610, 560))
    # Two horizontal strips preserve all three silhouettes through the pose/material change.
    for name, captions in (
        ("08-1", (("原始姿态",), ("抬高 4 cm", "侧倾 15°"))),
        ("08-3", (("苹果糙度 0.20", "陶罐糙度 0.75"), ("苹果糙度 0.75", "陶罐糙度 0.20"))),
    ):
        plate = Image.new("RGB", SIZE, PAPER)
        draw = ImageDraw.Draw(plate)
        for row, (state, lines) in enumerate(zip(("before", "after"), captions)):
            photo = load(name + "-" + state).crop((30, 56, 930, 512))
            photo = photo.resize((708, 358), Image.Resampling.LANCZOS)
            top = 362 * row
            plate.paste(photo, (0, top))
            center = top + 179
            for line_no, line in enumerate(lines):
                y = center + (line_no - (len(lines) - 1) / 2) * 53
                draw.text((832, y), line, fill=INK, font=font, anchor="mm")
        save(name, plate)

    for name in ("06-4", "06-5", "07-1", "07-2", "07-2-apart"):
        save(name, load(name))

    plate = load("07-4")
    draw = ImageDraw.Draw(plate)
    marks = json.loads((args.renders / "07-4-marks.json").read_text(encoding="utf-8"))
    labels = (("1 前景", 155, 420), ("2 中景", 438, 168), ("3 后景", 740, 150))
    for (x, y), (label, tx, ty) in zip(marks, labels):
        line = [(tx, ty), (x, y)]
        draw.line(line, fill="white", width=5)
        draw.line(line, fill="#87423c", width=2)
        draw.ellipse((x - 8, y - 8, x + 8, y + 8), fill="#9c423a", outline="white", width=3)
        draw.rounded_rectangle((tx - 49, ty - 19, tx + 49, ty + 19), radius=6, fill=INK)
        draw.text((tx, ty), label, fill="white", font=marker_font, anchor="mm")
    save("07-4", plate)

    # Preserve the actual 16:9 camera output inside the 4:3 plate.
    for name in ("07-5", "08-2", "08-4"):
        plate = Image.new("RGB", SIZE, PAPER)
        photo = load(name)
        top = (plate.height - photo.height) // 2
        plate.paste(photo, (0, top))
        legend = {"07-5": "横幅成图  ·  16:9", "08-2": "取景留白  ·  16:9", "08-4": "结业习作  ·  静物"}[name]
        ImageDraw.Draw(plate).text((480, 674), legend, fill=INK, font=font, anchor="mm")
        if name == "08-2":
            draw = ImageDraw.Draw(plate)
            for x, dx in ((29, 1), (930, -1)):
                for y, dy in ((top + 18, 1), (top + photo.height - 18, -1)):
                    draw.line(((x + dx * 28, y), (x, y), (x, y + dy * 28)), fill="white", width=4)
        save(name, plate)


if __name__ == "__main__":
    main()
