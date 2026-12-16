"""Annotate the exact frozen frame from a read_scene receipt, never the live scene."""
import uuid

import blf
import bpy
import gpu
from gpu_extras.presets import draw_texture_2d

from . import runner, guide_hud
from .overlay_draw import uniform_color


def image_box(width, height, size):
    scale = min(max(1, width - 200) / size[0], max(1, height - 180) / size[1])
    w, h = size[0] * scale, size[1] * scale
    return (width - w) / 2, (height - h) / 2, w, h


def mark_at(box, x, y, label):
    left, bottom, w, h = box
    u, v = (x - left) / w, 1 - (y - bottom) / h
    if not (0 <= u <= 1 and 0 <= v <= 1):
        return None
    if label == "投影":
        return dict(label=label, kind="rect", at=[max(0, min(.98, n - .01)) for n in (u, v)], size=[.02, .02])
    return dict(label=label, kind="point", at=[u, v])


class SKETCH_OT_mark_frame(bpy.types.Operator):
    bl_idname = "sketch.mark_frame"
    bl_label = "在图上标记"
    bl_options = {"INTERNAL"}

    def invoke(self, context, event):
        worker = runner._current
        state = worker.practice
        self.frame = state.get("frame")
        if not self.frame or worker.mark_image[0] != self.frame:
            self.report({"WARNING"}, "请重新拍摄再标记")
            return {"CANCELLED"}
        self.labels = state["menu"][state["index"]]["labels"]
        self.marks = []
        self.area = context.area
        self.region = next(region for region in self.area.regions if region.type == "WINDOW")
        try:
            self.image = bpy.data.images.load(worker.mark_image[1], check_existing=False)
            self.texture = gpu.texture.from_image(self.image)
        except (RuntimeError, ValueError):
            if getattr(self, "image", None) is not None:
                bpy.data.images.remove(self.image)
            self.report({"WARNING"}, "画面已失效，请重新拍摄")
            return {"CANCELLED"}
        self.handle = bpy.types.SpaceView3D.draw_handler_add(self.paint, (), "WINDOW", "POST_PIXEL")
        context.window_manager.modal_handler_add(self)
        self.area.tag_redraw()
        return {"RUNNING_MODAL"}

    def box(self):
        return image_box(self.region.width, self.region.height, self.image.size)

    def paint(self):
        if bpy.context.region != self.region:
            return
        x, y, w, h = self.box()
        with uniform_color("NONE") as shader:
            guide_hud._rectangle(shader, (0, 0, self.region.width, self.region.height), (.025, .025, .025, 1))
        draw_texture_2d(self.texture, (x, y), w, h)
        font = guide_hud._font_id()
        blf.size(font, 21)
        blf.enable(font, blf.SHADOW)
        blf.shadow(font, 5, 0, 0, 0, 1)
        blf.color(font, 1, 1, 1, 1)
        prompt = "回车检查" if len(self.marks) == len(self.labels) else "点击" + self.labels[len(self.marks)]
        blf.position(font, x, y + h + 12, 0)
        blf.draw(font, prompt + "     退格撤销     Esc 退出")
        for label, px, py in self.marks:
            blf.position(font, x + w * px - 6, y + h * py - 6, 0)
            blf.draw(font, "● " + label)
        blf.disable(font, blf.SHADOW)

    def cancel(self, context):
        bpy.types.SpaceView3D.draw_handler_remove(self.handle, "WINDOW")
        self.texture = None
        bpy.data.images.remove(self.image)
        self.area.tag_redraw()

    def modal(self, context, event):
        worker = runner._current
        if worker.practice.get("frame") != self.frame or event.type in {"ESC", "RIGHTMOUSE"}:
            self.cancel(context)
            return {"CANCELLED"}
        if event.value != "PRESS":
            return {"RUNNING_MODAL"}
        count = len(self.marks)
        x, y, w, h = self.box()
        if event.type == "BACK_SPACE" and count:
            self.marks.pop()
        elif event.type == "LEFTMOUSE" and count < len(self.labels):
            u, v = (event.mouse_x - self.region.x - x) / w, (event.mouse_y - self.region.y - y) / h
            if 0 <= u <= 1 and 0 <= v <= 1:
                self.marks.append((self.labels[count], u, v))
        elif event.type in {"RET", "NUMPAD_ENTER"} and count == len(self.labels):
            marks = [mark_at((0, 0, 1, 1), u, v, label) for label, u, v in self.marks]
            if worker.practice_request(dict(id=str(uuid.uuid4()), kind="mark", index=worker.practice["index"],
                                            frame=self.frame, marks=marks)):
                self.cancel(context)
                return {"FINISHED"}
        self.area.tag_redraw()
        return {"RUNNING_MODAL"}
