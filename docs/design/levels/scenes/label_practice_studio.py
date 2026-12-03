"""Apply teaching marks to Blender renders. Usage: python label_practice_studio.py <raw-dir> <output-dir>.

Requires Pillow and a CJK font (set SKETCH_LABEL_FONT if Microsoft YaHei is unavailable).
"""
import json
import math
import os
import sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont, ImageOps

from practice_caption import captioned

raw, output = map(Path, sys.argv[1:])
output.mkdir(parents=True, exist_ok=True)
font = ImageFont.truetype(os.environ.get(
    "SKETCH_LABEL_FONT", "msyhbd.ttc"), 38)
red, blue = "#ad4438", "#316884"
captions = {
    "01-1": "点选球体",
    "02-2": "均衡取景 · 75 mm",
    "03-1": "尺寸 24 × 16 × 14 cm",
    "03-2": "盒底贴台 · Z = 0.07 m",
    "03-3": "两条线交于同一消失点",
    "03-4": "转角 45°",
    "03-5": "俯拍 · 竖棱向下收拢",
    "03-6": "用户正交 · 对边平行",
}


def intersection(a, b, c, d):
    ax, ay = a
    bx, by = b
    cx, cy = c
    dx, dy = d
    divisor = (bx-ax)*(dy-cy) - (by-ay)*(dx-cx)
    k = ((cx-ax)*(dy-cy) - (cy-ay)*(dx-cx)) / divisor
    return (ax + k*(bx-ax), ay + k*(by-ay))


def line(draw, a, b, color, dash=False):
    dx, dy = b[0]-a[0], b[1]-a[1]
    length = math.hypot(dx, dy)
    if not dash:
        draw.line((a, b), fill=color, width=5)
        return
    for offset in range(0, math.ceil(length), 16):
        p, q = offset/length, min(1, (offset+10)/length)
        draw.line((a[0]+p*dx, a[1]+p*dy, a[0]+q*dx,
                  a[1]+q*dy), fill=color, width=4)


def arrow(draw, a, b, color):
    line(draw, a, b, color)
    angle = math.atan2(b[1]-a[1], b[0]-a[0])
    for turn in (-.55, .55):
        tip = (b[0]-16*math.cos(angle+turn), b[1]-16*math.sin(angle+turn))
        line(draw, tip, b, color)


def guides(draw, p, key):
    def vanish(top_a, top_b, bottom_a, bottom_b, color):
        a, b, c, d = (p[name] for name in (top_a, top_b, bottom_a, bottom_b))
        vp = intersection(a, b, c, d)
        assert 0 < vp[0] < 960 and 0 < vp[1] < 720
        for start, end in ((a, b), (c, d)):
            assert math.dist(start, vp) > math.dist(end, vp)
            line(draw, start, end, color)
            line(draw, end, vp, color, True)
        draw.circle(vp, 8, fill=color, outline="white", width=2)
        return vp

    if key == "03-3":
        vp = vanish("lft", "lbt", "rft", "rbt", blue)
        assert abs(vp[0]-480) < 1 and vp[1] < p["lbt"][1]
    elif key == "03-4":
        left = vanish("lft", "lbt", "lfg", "lbg", red)
        right = vanish("lft", "rft", "lfg", "rfg", blue)
        assert left[0] < p["lbt"][0] < p["rft"][0] < right[0]
    elif key == "03-5":
        vp = intersection(p["lbt"], p["lbg"], p["rft"], p["rfg"])
        assert vp[1] > 720
        for top, bottom in (("lbt", "lbg"), ("rft", "rfg")):
            a, b = p[top], p[bottom]
            assert b[1] > a[1] and math.dist(b, vp) < math.dist(a, vp)
            scale = (646 - b[1]) / (b[1] - a[1])
            end = (b[0]+(b[0]-a[0])*scale, 646)
            line(draw, a, b, blue)
            arrow(draw, b, end, blue)
    elif key == "03-6":
        a, b, c, d = (p[name] for name in ("lft", "rft", "lfg", "rfg"))
        assert abs((b[0]-a[0])*(d[1]-c[1])-(b[1]-a[1])*(d[0]-c[0])) < 1
        for start, end in ((a, b), (c, d)):
            line(draw, start, end, blue)


for unit, count in (("01", 4), ("02", 3), ("03", 6)):
    for step in range(1, count+1):
        key = f"{unit}-{step}"
        with Image.open(raw / f"{key}.png") as source:
            image = ImageOps.grayscale(source).convert("RGB")
        p = json.loads((raw / f"{key}.json").read_text(encoding="utf-8"))
        draw = ImageDraw.Draw(image)
        if key == "01-1":
            hull = [tuple(v) for v in p["hull"]]
            draw.line(hull+[hull[0]], fill=blue, width=6, joint="curve")
            point = max(hull, key=lambda v: v[0]-v[1])
            arrow(draw, (725, 151), point, blue)
        elif key == "03-2":
            arrow(draw, (653, 633), p["rfg"], blue)
        else:
            guides(draw, p, key)
        if key in captions:
            image = captioned(image, (captions[key],), font)
        image.save(output / f"{key}.jpg", quality=88,
                   optimize=True, subsampling=0)
