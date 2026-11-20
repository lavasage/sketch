"""按现有石膏几何体示范图的黑白灰口径，批量渲染画室素材。"""

import argparse
import sys
from pathlib import Path

import bpy


VARIANTS = (
    "studio-room-walk-around",
    "studio-room",
    "studio-room-composition-sample",
    "studio-room-light",
)


def render_room(source, target):
    bpy.ops.wm.open_mainfile(filepath=str(source))
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE_NEXT"
    scene.render.film_transparent = False
    scene.render.use_freestyle = False
    scene.eevee.taa_render_samples = 48
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"
    scene.render.filepath = str(target)
    bpy.ops.render.render(write_still=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--blend-dir", type=Path, required=True)
    parser.add_argument("--out-dir", type=Path, required=True)
    options = parser.parse_args(sys.argv[sys.argv.index("--") + 1:])
    options.out_dir.mkdir(parents=True, exist_ok=True)
    for name in VARIANTS:
        render_room(options.blend_dir.resolve() / (name + ".blend"),
                    options.out_dir.resolve() / (name + ".png"))
