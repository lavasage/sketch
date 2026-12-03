"""Compose a separate caption strip beneath a finished 3D practice frame."""

from math import pi, sin, cos

from PIL import Image, ImageDraw

PAPER, INK = "#eeeeee", "#262626"
MARKS = ("circle", "diamond", "square", "triangle")


def mark(draw, position, shape, radius=10):
    x, y = position
    if shape == "circle":
        draw.circle(position, radius, fill=INK, outline="white", width=2)
        return

    count, start = {"diamond": (4, 0), "square": (4, pi / 4),
                    "triangle": (3, 0)}[shape]
    for size, fill in ((radius, "white"), (radius - 3, INK)):
        draw.polygon([
            (x + size * sin(start + i * 2 * pi / count),
             y - size * cos(start + i * 2 * pi / count))
            for i in range(count)
        ], fill=fill)


def captioned(frame, captions, font, *, height=80, note=None, marks=()):
    # Text is drawn on its own image, then pasted below the frame at a whole-pixel boundary.
    strip = Image.new("RGB", (frame.width, height), PAPER)
    draw = ImageDraw.Draw(strip)
    y = height // 2 if note is None else height // 4 + 1
    for index, text in enumerate(captions):
        x = round((index + .5) * strip.width / len(captions))
        if marks:
            width = draw.textlength(text, font=font)
            mark(draw, (round(x - width / 2 - 13), y), marks[index])
            x += 10
        draw.text((x, y), text, fill=INK, font=font, anchor="mm")
    if note is not None:
        draw.text((strip.width // 2, 3 * height // 4), note, fill=INK,
                  font=font, anchor="mm")

    plate = Image.new("RGB", (frame.width, frame.height + strip.height))
    plate.paste(frame)
    plate.paste(strip, (0, frame.height))
    return plate
