"""The active classroom guide, shared by the viewport HUD and the N panel."""

from contextlib import contextmanager
from functools import lru_cache
import os
from pathlib import Path
import re

import blf
import bpy

from .classroom_view import redraw
from .overlay_draw import draw_batch, uniform_color
from . import roles

CHARCOAL = (.10, .10, .10, .94)
EDGE = (.48, .48, .48, .9)
TITLE = (1, 1, 1, 1)
BODY = (.87, .87, .87, 1)
GOLD = (1, .78, .42, 1)
MINT = (.56, .94, .74, 1)
GRAPHITE = (.70, .70, .70, 1)
FOOTER = "按 N，在「课堂」折叠或隐藏此小窗"
_TOKENS = re.compile(r"[A-Za-z0-9_./°=%-]+(?:\s*\+\s*[A-Za-z0-9_]+)*|\s+|.")
_OPEN = "「『（【《〈〔［"
_CLOSE = "，。！？、：；」』）】》〉〕］"

_guide = None
_mode = "expanded"
_suppressed = False
_handler = None
_font = None
_font_path = None


def wrap_text(text, width, measure):
    """Wrap CJK between glyphs, preserving shortcuts and pairing punctuation when possible."""
    tokens = []
    for token in _TOKENS.findall(text.strip()):
        if tokens and (token in _CLOSE or tokens[-1][-1] in _OPEN):
            tokens[-1] += token
        else:
            tokens.append(token)
    lines, line = [], ""
    for token in tokens:
        if measure((line + token).rstrip()) <= width:
            line += token
            continue
        if line.strip():
            lines.append(line.rstrip())
        line = ""
        for char in token.lstrip():
            if line and measure(line + char) > width:
                lines.append(line)
                line = ""
            line += char
    if line.strip():
        lines.append(line.rstrip())
    return lines


def _title(guide):
    if guide["totalSteps"] == 1:
        return guide["unitTitle"]
    return f'{guide["unitTitle"]} · 第 {guide["stepNumber"]}/{guide["totalSteps"]} 步'


def _one_line(text, limit, measure):
    if measure(text) <= limit:
        return text
    while text and measure(text + "…") > limit:
        text = text[:-1]
    return text.rstrip() + "…"


def hud_layout(guide, width, height, sidebar, scale, measure, collapsed=False, top_overlap=0):
    """Lay out complete tips, with a counted notice when the viewport runs out of room."""
    # The axis gizmo and its navigation buttons occupy the rightmost strip.
    right = width - sidebar - round(64 * scale)
    # Overlapping Blender headers also occupy pixels inside the WINDOW region.
    margin = max(top_overlap, min(round(48 * scale), height // 6))
    top = height - margin
    pad = round(14 * scale)
    preferred_width = round(420 * scale)
    card_width = min(preferred_width, right - pad)
    if card_width < round(190 * scale):
        pad = round(6 * scale)
        right = width - sidebar - pad
        card_width = min(preferred_width, right - pad)
    inner = card_width - 2 * pad
    if inner <= 0:
        return None
    x = right - card_width
    meta_size, title_size, body_size = (round(size * scale) for size in (13, 18, 14))
    meta = _title(guide)
    feedback = guide.get("feedback", "")
    action = guide.get("action", "")
    ink = MINT if feedback in {"已通过", "作品已存入画册"} else GOLD
    if feedback == "已通过" and guide.get("title") == "对比点光和面光":
        feedback = "已通过 · 回到课程页，并排比较两张图的影子边缘。"
    if feedback.startswith("点光已记录"):
        ink = MINT
    if action == "返回画室":
        feedback = "本单元练习已完成"
        ink = MINT
    if collapsed:
        compact_height = round(36 * scale)
        if top < compact_height:
            return None
        compact = _one_line(feedback or f'{meta}  {guide["title"]}', inner, lambda value: measure(meta_size, value))
        return (x, top - compact_height, card_width, compact_height), [
            (x + pad, top - round(23 * scale), meta_size, compact, ink if feedback else TITLE),
        ]

    def wrap(value, size, limit=inner):
        return wrap_text(value, limit, lambda line: measure(size, line))

    def height_for(rows):
        return sum(round(line_height * scale) for _, _, _, line_height in rows)

    header = [(meta_size, _one_line(meta, inner, lambda value: measure(meta_size, value)), GRAPHITE, 25)]
    header.extend((title_size, line, TITLE, 24) for line in wrap(guide["title"], title_size))
    if style := guide.get("styleLabel"):
        header.append((meta_size, _one_line(style, inner, lambda value: measure(meta_size, value)), GRAPHITE, 21))

    if feedback:
        header.extend((body_size, line, ink, 22) for line in wrap(feedback, body_size))

    bottom_pad = round(12 * scale)
    max_height = top - height * .28 - bottom_pad
    indent = max(measure(body_size, prefix) for prefix in ("•  ", "    "))
    tips = []
    instructions = guide["tips"]
    if action == "返回画室":
        instructions = instructions[-2:] if guide["unitTitle"] == "07 空间" else []
    notes = []
    note_size = round(12 * scale)
    for tip in instructions:
        if tip.startswith("* "):
            notes.extend((note_size, line, GRAPHITE, 16) for line in wrap(tip, note_size))
            continue
        lines = wrap(tip, body_size, inner - indent)
        tips.append([
            (body_size, ("•  " if i == 0 else "    ") + line, BODY, 22 if i == len(lines) - 1 else 18)
            for i, line in enumerate(lines)
        ])

    def notice(omitted, short=False):
        message = (f"还有 {omitted} 条必做，按 N 查看" if short else
                   f"还有 {omitted} 条必做项，请按 N 在右侧『课堂』查看全部")
        return [(meta_size, line, TITLE, 18) for line in wrap(message, meta_size)]

    rows = header + [row for tip in tips for row in tip]
    # Long instructions can extend down while leaving room below for the scene.
    extended_height = top - max(round(96 * scale), height * .12) - bottom_pad
    if inner - indent >= body_size and height_for(rows) <= max(max_height, extended_height):
        cue = f"↖  视口顶栏「{action}」" if action else FOOTER
        footer = [(meta_size, line, GOLD if action else GRAPHITE, 18) for line in wrap(cue, meta_size)]
        limit = max(max_height, extended_height)
        if height_for(rows + notes + footer) <= limit:
            rows += notes
        if height_for(rows + footer) <= (limit if notes else max_height):
            rows += footer
    else:
        # Reserve room for the notice before showing any complete operation.
        for shown in range(len(tips) - 1, -1, -1):
            rows = header + [row for tip in tips[:shown] for row in tip] + notice(len(tips) - shown)
            if inner - indent >= body_size and height_for(rows) <= max_height:
                break
        else:
            # An unusually small viewport may only have room for the notice itself.
            bottom_pad = round(4 * scale)
            for short in (False, True):
                rows = notice(len(tips), short)
                if height_for(rows) + bottom_pad <= top and all(
                    measure(size, line) <= inner for size, line, _, _ in rows
                ):
                    break
            else:
                return None

    y = top
    positioned = []
    for size, line, color, line_height in rows:
        y -= round(line_height * scale)
        positioned.append((x + pad, y, size, line, color))
    bottom = y - bottom_pad
    return (x, bottom, card_width, top - bottom), positioned


def _font_id():
    global _font, _font_path
    if _font is None:
        windows = Path(os.environ.get("WINDIR", "C:/Windows")) / "Fonts"
        bundled = Path(bpy.utils.system_resource("DATAFILES")) / "fonts" / "Noto Sans CJK Regular.woff2"
        for path in (windows / "msyh.ttc", windows / "simhei.ttf", windows / "simsun.ttc",
                     bundled):
            if path.is_file() and (font := blf.load(str(path))) >= 0:
                _font, _font_path = font, str(path)
                break
        else:
            _font = 0
    return _font


def refresh_font():
    """Blender reloads its font IDs when a new .blend or UI configuration opens."""
    global _font, _font_path
    if _font_path is not None:
        blf.unload(_font_path)
    _font = _font_path = None
    _layout.cache_clear()


def _measure(size, line):
    font = _font_id()
    blf.size(font, size)
    return blf.dimensions(font, line)[0]


def _check_font():
    # 严禁在 OpenGL/Vulkan 绘制回调里调用 blf.unload()，仅在未初始化时加载或安全回退字体 0。
    global _font
    try:
        if _font is None:
            _font_id()
    except Exception:
        _font = 0


_feedback = _action = ""


def suppressed():
    return _suppressed


def set_feedback(message, practice=None):
    global _feedback, _action
    action = ""
    if practice:
        from .practice_ui import primary_action
        action = primary_action(practice)
    if (message, action) != (_feedback, _action):
        _feedback, _action = message, action
        _layout.cache_clear()
        redraw()


def set_guide(guide):
    global _guide
    if guide != _guide:
        _guide = guide
        _layout.cache_clear()
        redraw()


def toggle(collapse):
    global _mode
    target = "collapsed" if collapse else "hidden"
    _mode = "expanded" if _mode == target else target
    redraw()


def _rectangle(shader, box, color):
    x, y, w, h = box
    shader.bind()
    draw_batch(shader, color, "TRI_FAN", ((x, y), (x+w, y), (x+w, y+h), (x, y+h)))


@lru_cache(maxsize=12)
def _layout(width, height, sidebar, scale, collapsed, top_overlap):
    guide = {**_guide, "feedback": _feedback, "action": _action}
    return hud_layout(guide, width, height, sidebar, scale, _measure, collapsed, top_overlap)


def _draw():
    try:
        context = bpy.context
        if _suppressed or not _guide or _mode == "hidden" or not roles.template_identity():
            return
        region = getattr(context, "region", None)
        area = getattr(context, "area", None)
        space = getattr(context, "space_data", None)
        if region is None or area is None or space is None:
            return
        sidebar = next((item for item in area.regions if item.type == "UI"), None)
        overlap = max(0, region.x + region.width - sidebar.x) if (
            sidebar and sidebar.width > 1 and getattr(space, "show_region_ui", False)
        ) else 0
        _check_font()
        region_top = region.y + region.height
        top_overlap = max((region_top - bar.y for bar in area.regions
                           if bar.type in {"HEADER", "TOOL_HEADER"} and bar.height > 1
                           and bar.y >= region.y + region.height / 2
                           and bar.y < region_top), default=0)
        layout = _layout(region.width, region.height, overlap, context.preferences.system.ui_scale,
                         _mode == "collapsed", top_overlap)
        if layout is None:
            return
        (x, y, w, h), rows = layout
        with uniform_color() as shader:
            _rectangle(shader, (x, y, w, h), CHARCOAL)
            for border in ((x, y, w, 1), (x, y+h-1, w, 1), (x, y+1, 1, h-2),
                           (x+w-1, y+1, 1, h-2)):
                _rectangle(shader, border, EDGE)
            # Small registration mark above the chapter line.
            _rectangle(shader, (x+4, y+h-5, 14, 1), GRAPHITE)
            _rectangle(shader, (x+4, y+h-11, 1, 6), GRAPHITE)
            font = _font_id()
            for tx, ty, size, line, color in rows:
                blf.size(font, size)
                blf.color(font, *color)
                blf.position(font, tx, ty, 0)
                blf.draw(font, line)
    except Exception:
        pass


def draw_panel(layout, context):
    if _suppressed:
        return
    card = layout.box()
    card.label(text="本步指导", icon="BOOKMARKS")
    if not _guide:
        card.label(text="连接后在「课堂 / 选择练习」开始。")
        return
    _check_font()
    scale = context.preferences.system.ui_scale
    size = round(13 * scale)
    available = max(30, context.region.width - round(45 * scale))
    for text in (_feedback, _title(_guide), _guide["title"], _guide.get("styleLabel"), _guide["brief"],
                 *(tip if tip.startswith("* ") else f"{index}  {tip}" for index, tip in enumerate(_guide["tips"], 1)),
                 f'本步示范 · {_guide["demoCaption"]}' if _guide.get("demoCaption") else None):
        if text:
            column = card.column(align=True)
            for line in wrap_text(text, available, lambda value: _measure(size, value)):
                column.label(text=line, translate=False)
    buttons = card.column(align=True)
    if _mode != "hidden":
        buttons.operator("sketch.toggle_guide", text="展开视口小窗" if _mode == "collapsed"
                         else "折叠视口小窗").collapse = True
    buttons.operator("sketch.toggle_guide", text="显示视口小窗" if _mode == "hidden"
                     else "隐藏视口小窗").collapse = False


@contextmanager
def without_guide(area):
    """Both screenshot operators redraw offscreen; suppress both guide surfaces during that draw."""
    global _suppressed
    if not _guide:
        yield
        return
    previous = _suppressed
    _suppressed = True
    area.tag_redraw()
    try:
        yield
    finally:
        _suppressed = previous
        area.tag_redraw()


def register():
    global _handler
    if not bpy.app.background:
        _handler = bpy.types.SpaceView3D.draw_handler_add(_draw, (), "WINDOW", "POST_PIXEL")


def above_scene_overlays():
    if _handler is not None:
        bpy.types.SpaceView3D.draw_handler_remove(_handler, "WINDOW")
        register()


def unregister():
    global _handler, _mode
    if _handler is not None:
        bpy.types.SpaceView3D.draw_handler_remove(_handler, "WINDOW")
        _handler = None
    refresh_font()
    _mode = "expanded"
    set_guide(None)
    set_feedback("")
