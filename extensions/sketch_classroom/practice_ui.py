"""Native classroom actions. Nothing here changes Blender's keymap or transforms."""
import uuid
import bpy
from . import classroom_view, runner
from .practice_marks import SKETCH_OT_mark_frame


def current():
    return runner._current


def send(kind, index, **fields):
    return current().practice_request(dict(kind=kind, index=index, id=str(uuid.uuid4()), **fields))


def active(state):
    index = state.get("index", -1)
    menu = state.get("menu", [])
    return menu[index] if 0 <= index < len(menu) else {}


class SKETCH_OT_practice(bpy.types.Operator):
    bl_idname = "sketch.practice"
    bl_label = "课堂练习"
    bl_options = {"INTERNAL"}
    kind: bpy.props.StringProperty()
    index: bpy.props.IntProperty()
    choice: bpy.props.IntProperty()
    theme: bpy.props.StringProperty(name="作品主题", maxlen=120)
    title: bpy.props.StringProperty(name="作品名", maxlen=120)
    reflection: bpy.props.StringProperty(name="我的自评", maxlen=600)

    def invoke(self, context, event):
        state = current().practice
        if self.kind == "check" and active(state).get("form") == "submit":
            return context.window_manager.invoke_props_dialog(self, width=400)
        return self.execute(context)

    def draw(self, context):
        self.layout.prop(self, "theme")
        self.layout.prop(self, "title")
        self.layout.prop(self, "reflection")

    def execute(self, context):
        state = current().practice
        fields = {"choice": self.choice}
        if self.kind == "check":
            if self.index != state.get("index"):
                return {"CANCELLED"}
            if active(state).get("form") == "submit":
                if not self.theme.strip() or not self.title.strip() or not self.reflection.strip():
                    self.report({"WARNING"}, "请填写主题、作品名和自评")
                    return {"CANCELLED"}
                fields["creation"] = dict(theme=self.theme, title=self.title, reflection=self.reflection)
        if not send(self.kind, self.index, **fields):
            self.report({"WARNING"}, "请等待当前操作完成或重新连接课堂")
            return {"CANCELLED"}
        return {"FINISHED"}


class SKETCH_OT_preview(bpy.types.Operator):
    bl_idname = "sketch.preview"
    bl_label = "切换轻量预览"
    bl_description = "仅改变课堂视口显示。观察光影、材质和景深时请切回渲染预览"

    def execute(self, context):
        classroom_view.lightweight = not classroom_view.lightweight
        if current().exercise_path and runner.roles.same_path(bpy.data.filepath, current().exercise_path):
            classroom_view.show_rendered(context.scene)
        return {"FINISHED"}


def button(layout, title, kind, index, icon="NONE", choice=0, *, primary=False):
    layout.operator_context = "INVOKE_DEFAULT"
    op = layout.operator("sketch.practice", text=title, icon=icon, depress=primary)
    op.kind, op.index, op.choice = kind, index, choice


chapters = {}


class SKETCH_MT_choices(bpy.types.Menu):
    bl_idname = "SKETCH_MT_choices"
    bl_label = "选择画面"

    def draw(self, context):
        state = current().practice
        for i, label in enumerate(active(state).get("choices", [])):
            icon = "RADIOBUT_ON" if state["choice"] == i else "RADIOBUT_OFF"
            button(self.layout, label, "choose", state["index"], icon, i)


class SKETCH_MT_lessons(bpy.types.Menu):
    bl_idname = "SKETCH_MT_lessons"
    bl_label = "选择练习"

    def draw(self, context):
        state = current().practice
        if not state.get("free"):
            draw_steps(self.layout, state, (active(state) or state["menu"][0])["unitTitle"])
            return
        titles = list(dict.fromkeys(card["unitTitle"] for card in state["menu"]))
        for i, title in enumerate(titles):
            if i < len(CHAPTERS):
                chapters[i] = title
                self.layout.menu(CHAPTERS[i].bl_idname, text=title)


def can_open(state, index):
    available = state.get("available", [])
    return 0 <= index < len(available) and available[index]


def draw_steps(layout, state, title):
    for i, entry in enumerate(state["menu"]):
        if entry["unitTitle"] == title:
            row = layout.row()
            row.enabled = can_open(state, i)
            button(row, entry["title"], "open", i, "RADIOBUT_ON" if i == state["index"] else "NONE")


def chapter(number):
    name = "SKETCH_MT_chapter_" + str(number)
    def draw(self, context):
        draw_steps(self.layout, current().practice, chapters.get(number))
    return type(name, (bpy.types.Menu,), dict(bl_idname=name, bl_label="练习", draw=draw, __module__=__name__))


CHAPTERS = tuple(chapter(i) for i in range(8))
CLASSES = (SKETCH_OT_practice, SKETCH_OT_preview, SKETCH_OT_mark_frame, *CHAPTERS, SKETCH_MT_lessons, SKETCH_MT_choices)


def check_label(card, state):
    if state.get("recordPoint"):
        return "记录点光"
    if card.get("labels"):
        return "重新拍摄" if state.get("frame") else "开始标注"
    return "收入画册" if card["form"] == "submit" else "检查这一步"


def primary_action(state):
    card = active(state)
    if not card or state.get("busy") or state.get("message") == "作品已存入画册":
        return ""
    if state.get("frame"):
        return "在图上标记"
    if state.get("returnUnit"):
        return "返回画室"
    if state.get("message") == "已通过":
        return "下一步" if can_open(state, state["index"] + 1) else ""
    return check_label(card, state)


def controls(layout, worker, compact=False):
    state = worker.practice
    if not state.get("menu") or worker.superseded:
        return
    if not worker.online:
        layout.label(text="正在重连课堂", icon="TIME")
        return
    if compact:
        layout.separator(factor=.6)
    row = layout.row() if compact else layout.column(align=True)
    primary = primary_action(state)
    if worker.practice_action or state["busy"]:
        row.label(text=state["message"] if state["busy"] else "正在同步…", icon="TIME")
        return
    card = active(state)
    index = state["index"]
    if not compact or not card:
        row.menu("SKETCH_MT_lessons", icon="BOOKMARKS")
    if card:
        if compact and classroom_view.lightweight:
            row.operator("sketch.preview", text="恢复渲染", icon="SHADING_RENDERED")
        choices = card["choices"]
        if choices:
            menu = row.row(align=True)
            if compact:
                menu.ui_units_x = max(map(len, choices)) + 2
            menu.menu("SKETCH_MT_choices", text=choices[state["choice"]])
        if state.get("frame"):
            row.operator_context = "INVOKE_DEFAULT"
            row.operator("sketch.mark_frame", text="在图上标记", icon="GREASEPENCIL", depress=True)
        if not compact or not state.get("frame"):
            label = check_label(card, state)
            button(row, label, "check", index, "IMAGE_DATA" if card["form"] or state.get("recordPoint") else "CHECKMARK", primary=primary == label)
        if not compact and can_open(state, index - 1):
            button(row, "上一步", "open", index - 1, "TRIA_LEFT")
        if unit := state.get("returnUnit"):
            link = row.operator("wm.url_open", text="返回画室", icon="HOME", depress=True)
            link.url = worker.base_url.rstrip("/") + "/#/unit/" + unit + "/gain"
        elif index + 1 < len(state["menu"]) and (state.get("free") or
                card["unitTitle"] == state["menu"][index + 1]["unitTitle"]):
            forward = row.row()
            forward.enabled = bool(state.get("canAdvance")) and can_open(state, index + 1)
            button(forward, "下一步", "open", index + 1, "FORWARD", primary=primary == "下一步")
    if not compact:
        row.operator("sketch.preview", text="恢复渲染预览" if classroom_view.lightweight else "轻量预览",
                     icon="SHADING_RENDERED" if classroom_view.lightweight else "SHADING_SOLID")
    if state["message"] and (compact or not card):
        result = state["message"]
        row.label(text=result if len(result) <= 12 or not compact else ("未通过" if result.startswith("未通过") else "查看课堂提示"), icon="INFO")
