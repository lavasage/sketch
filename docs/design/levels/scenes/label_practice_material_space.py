"""Assemble annotated practice plates from render_practice_material_space.py.

python label_practice_material_space.py <render-folder> --font <CJK-font-file>
"""
import argparse
import json
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont, ImageOps

from practice_caption import MARKS, captioned, mark

ROOT = Path(__file__).resolve().parents[4]
OUTPUT = ROOT / "apps/web/public/blender-lessons/levels/practice"
SIZE = (960, 720)
PAPER, INK = "#eeeeee", "#262626"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("renders", type=Path)
    parser.add_argument("--font", type=Path, required=True)
    parser.add_argument("--units", nargs="+", default=["06", "07", "08"])
    args = parser.parse_args()
    font = ImageFont.truetype(str(args.font), 34)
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

    if "06" in args.units:
        compare("06-1", ("before", "after"), ("原色 0.76", "调深 0.30"), (206, 0, 754, 624))
        compare("06-2", ("before", "after"), ("糙度 0.15", "糙度 0.75"), (206, 0, 754, 624))
        compare("06-3", ("before", "after"), ("金属度 0", "金属度 1"), (206, 0, 754, 624))
        for name, caption in (("06-4", "玻璃杯 · 对照杯内外的背景明暗"), ("06-5", "陶罐、金属球与玻璃杯")):
            save(name, captioned(load(name), (caption,), font))

    if "08" in args.units:
        for step, caption in enumerate(("摆放静物 · 确定主次", "取景留白 · 组织空间",
                                        "布光与材质 · 比较明暗", "结业习作 · 午后的静物"), 1):
            name = f"08-{step}"
            save(name, captioned(load(name), (caption,), font))
    if "07" not in args.units:
        return
    compare("07-3", ("front", "middle"), ("F/2.8 · 对焦书", "F/2.8 · 对焦罐"), (213, 149, 610, 560))
    for name in ("07-1", "07-2", "07-2-apart"):
        save(name, load(name))

    plate = load("07-4")
    draw = ImageDraw.Draw(plate)
    marks = json.loads((args.renders / "07-4-marks.json").read_text(encoding="utf-8"))
    shapes = MARKS[:3]
    for position, shape in zip(marks, shapes, strict=True):
        mark(draw, position, shape)
    save("07-4", captioned(plate, ("前景 · 书", "中景 · 罐", "后景 · 瓶"), font,
                           marks=shapes))

    # Preserve the actual 16:9 camera output inside the 4:3 plate.
    save("07-5", captioned(load("07-5"), ("横幅成图 · 16:9",), font))


if __name__ == "__main__":
    main()
