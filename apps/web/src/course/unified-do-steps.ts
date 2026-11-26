/**
 * REQ-012：全课程七个开放单元的统一分步实练步骤表。
 *
 * 每个单元只保留一张「做」页；页内的 Step 1..N 全部从现有练习规划派生：
 * - 有 `plan.steps` 的练习按配置里的 stepId 逐步展开；
 * - 没有分步配置的练习以 `lessonId` 作为唯一步骤。
 * 文案面向零基础学生：只讲看得见的动作、按哪个键、画面会怎样变。
 */
import { plansForUnit, type ExercisePlan } from "../exercises/plan";
import type { UnitId } from "../exercises/contracts";

/** 每步参考小图的画法。全部为内联 SVG，任何一步都有清晰示范。 */
export type DoDiagram =
  | "studio-front"
  | "studio-oblique"
  | "studio-side"
  | "identify"
  | "ortho-front"
  | "ortho-side"
  | "ortho-top"
  | "place"
  | "focal"
  | "camera"
  | "box-add"
  | "box-size"
  | "box-rotate"
  | "box-angle"
  | "box-corner"
  | "box-pitch"
  | "ortho-compare"
  | "lamp"
  | "jar"
  | "book"
  | "primitives"
  | "light-move"
  | "light-planes"
  | "light-kind"
  | "light-preset"
  | "light-contrast"
  | "value"
  | "roughness"
  | "metal"
  | "glass"
  | "assign"
  | "layer-front"
  | "layer-middle"
  | "layer-back"
  | "overlap"
  | "dof"
  | "mark-layers"
  | "finish";

/** 一行零基础操作：说明文字 + 需要按的键（渲染成 <kbd> 快捷键胶囊）。 */
export type DoWalkthrough = {
  before: string;
  kbd?: readonly string[];
  after?: string;
};

export type DoStep = {
  unit: UnitId;
  lessonId: string;
  stepId: string;
  title: string;
  brief: string;
  walkthrough: readonly DoWalkthrough[];
  diagram: DoDiagram;
  thumbTag: string;
  /** 这一步是否进入判分；说明类步骤只做操作引导。 */
  scored: boolean;
  /** 画面标注步（光影三大面或空间三层）：需要在实机画面上依次点击标出。 */
  annotate?: boolean;
  /** 本步需要标出的标签列表（默认亮面/灰面/暗面/投影）。 */
  annotateLabels?: ReadonlyArray<{ label: string; kind: "point" | "rect" }>;
};

type Copy = Omit<DoStep, "unit" | "lessonId" | "stepId">;

const COPY: Record<string, Copy> = {
  // ---------- 01 走进画室 ----------
  "studio-02-identify:select": {
    title: "点选每件静物",
    brief: "按名字点中方体、球体、圆柱和圆锥。",
    walkthrough: [
      { before: "在视口里用", kbd: ["鼠标左键"], after: "点一下台面上的任意一件静物。" },
      { before: "看右上角大纲视图，确认高亮的名字和点选的是同一件，再点「检查这一步」。" },
    ],
    diagram: "identify",
    thumbTag: "点选示范",
    scored: true,
  },
  "studio-02-identify:front": {
    title: "切到前视图",
    brief: "从正前方看，记住谁挡在谁前面。",
    walkthrough: [
      { before: "把鼠标移进 3D 视口，按小键盘", kbd: ["1"], after: "（或在菜单选「视图 → 视点 → 前视图」）。" },
      { before: "确认视口左上角显示「前正交」，记住前后遮挡关系后点「检查这一步」。" },
    ],
    diagram: "ortho-front",
    thumbTag: "正前示范",
    scored: true,
  },
  "studio-02-identify:side": {
    title: "切到侧视图并关闭右墙",
    brief: "切到右视图后隐藏挡住视线的「右墙」，再观察前后轮廓。",
    walkthrough: [
      { before: "按小键盘", kbd: ["3"], after: "切到右视图；此时右侧墙壁会挡住静物台。" },
      { before: "在右上角大纲视图找到「右墙」，点它右侧的", kbd: ["眼睛图标"], after: "隐藏墙壁（也可点选右墙后按 H），看清静物后再点「检查这一步」。" },
    ],
    diagram: "ortho-side",
    thumbTag: "关墙看侧视",
    scored: true,
  },
  "studio-02-identify:top": {
    title: "切到顶视图",
    brief: "从上往下看，确认台面上的位置关系。",
    walkthrough: [
      { before: "按小键盘", kbd: ["7"], after: "切到顶视图。" },
      { before: "看清楚每件静物在台面上的平面排布后，点「检查这一步」。" },
    ],
    diagram: "ortho-top",
    thumbTag: "顶视示范",
    scored: true,
  },

  // ---------- 02 构图 ----------
  "composition-00-place:composition-00-place": {
    title: "摆好一组静物",
    brief: "把立方体和球体按坐标摆上台面，中间留出空隙。",
    walkthrough: [
      { before: "物体模式按", kbd: ["Shift + A"], after: "选「网格 → 立方体」；按 N 打开右侧栏，尺寸填 0.25/0.25/0.25，位置填 X=-0.16、Y=0、Z=0.125。" },
      { before: "再按", kbd: ["Shift + A"], after: "选「网格 → 经纬球」，右侧栏尺寸填 0.2/0.2/0.2，位置填 X=0.09、Y=-0.06、Z=0.1 后点检查。" },
    ],
    diagram: "place",
    thumbTag: "摆盘示范",
    scored: true,
  },
  "composition-01-how-big:composition-01-how-big": {
    title: "调主体大小",
    brief: "只改相机焦距，让静物占满约四成画面且四周留白。",
    walkthrough: [
      { before: "在右上角大纲视图点选「主相机」，按小键盘", kbd: ["0"], after: "进相机视角。" },
      { before: "点右下角属性栏绿色相机图标「数据」，把「镜头 → 焦距」调到 70～85 毫米（如 75 毫米）再点检查。" },
    ],
    diagram: "focal",
    thumbTag: "大小示范",
    scored: true,
  },
  "composition-02-where:composition-02-where": {
    title: "调整主体位置",
    brief: "只转相机方向，把主体放进合适的位置。",
    walkthrough: [
      { before: "在右上角大纲视图点选「主相机」，按小键盘", kbd: ["0"], after: "看画框。" },
      { before: "按", kbd: ["R"], after: "再按 Z 左右微转相机（或在 N 侧栏改「旋转 Z」），让主体位置舒适后点检查。" },
    ],
    diagram: "camera",
    thumbTag: "位置示范",
    scored: true,
  },

  // ---------- 03 透视 ----------
  "perspective-00-box:add": {
    title: "新建立方体",
    brief: "添加立方体并改成长方盒的尺寸。",
    walkthrough: [
      { before: "物体模式按", kbd: ["Shift + A"], after: "选「网格 → 立方体」。" },
      { before: "按", kbd: ["N"], after: "打开右侧栏「条目」，在「尺寸」（不要改缩放）填 X=0.24、Y=0.16、Z=0.14。" },
    ],
    diagram: "box-add",
    thumbTag: "尺寸示范",
    scored: true,
  },
  "perspective-00-box:size": {
    title: "把方盒放稳在台面",
    brief: "改位置，让盒底紧贴静物台。",
    walkthrough: [
      { before: "保持选中立方体，在", kbd: ["N"], after: "侧栏顶部找到「位置」。" },
      { before: "依次填 X=0、Y=0、Z=0.07（高度 0.14 的一半，刚好贴实台面），再点检查。" },
    ],
    diagram: "box-size",
    thumbTag: "贴台示范",
    scored: true,
  },
  "perspective-01-face:perspective-01-face": {
    title: "确认一点透视正对相机",
    brief: "确认方盒正面与相机平行（旋转 Z 为 0°），观察纵深边向中心消失点收拢。",
    walkthrough: [
      { before: "选中方盒，按", kbd: ["N"], after: "核对右侧栏「旋转 Z」为 0°（正对相机，夹角小于 5°）；若偏斜按 R 再按 Z 转正。" },
      { before: "观察视口里的水平视平线与中心消失点，确认所有纵深边向同一点收拢后点「检查这一步」。" },
    ],
    diagram: "box-angle",
    thumbTag: "一点透视",
    scored: true,
  },
  "perspective-02-corner:perspective-02-corner": {
    title: "转到两点透视",
    brief: "把方盒转约 45°，看见相邻两个面分别向左右消失点收敛。",
    walkthrough: [
      { before: "选中立方体，按", kbd: ["N"], after: "在右侧栏「旋转 Z」填入 35°～55°（如 45°）。" },
      { before: "也可按", kbd: ["R"], after: "再按 Z 转动，看到左右两个侧面与两组透视收敛线后点「检查这一步」。" },
    ],
    diagram: "box-corner",
    thumbTag: "转角示范",
    scored: true,
  },
  "perspective-03-pitch:perspective-03-pitch": {
    title: "抬高或压低视线",
    brief: "让主相机俯拍或仰拍超过 15°，观察竖直棱边收拢。",
    walkthrough: [
      { before: "先在右上角大纲视图点选「主相机」，再把鼠标移回 3D 视口按", kbd: ["N"], after: "打开右侧栏「条目 → 变换」。" },
      { before: "把「旋转 X」改为 65°（安全俯拍范围 30°～74° 或仰拍 106°～150°），也可按", kbd: ["R"], after: "再按 X 转动后点检查。" },
    ],
    diagram: "box-pitch",
    thumbTag: "俯仰示范",
    scored: true,
  },
  "perspective-04-ortho:perspective-04-ortho": {
    title: "切到正交视图对照",
    brief: "把 3D 视口切到正交模式，观察平行边不再向消失点收拢。",
    walkthrough: [
      { before: "看 3D 视口左上角：若已是「用户正交」可直接检查；若是「用户透视」，鼠标移入视口按小键盘", kbd: ["5"], after: "（或顶部「视图 → 透视/正交」）。" },
      { before: "确认左上角显示「用户正交」后，点击右下角「检查这一步」。" },
    ],
    diagram: "ortho-compare",
    thumbTag: "正交对照",
    scored: true,
  },

  // ---------- 04 结构 ----------
  "structure-01-lamp-frame:structure-01-lamp-frame": {
    title: "搭出完整台灯",
    brief: "依次做出底座、灯杆与圆锥灯罩，同轴叠放并设为父子级。",
    walkthrough: [
      { before: "按", kbd: ["Shift + A"], after: "加立方体作底座（N 侧栏尺寸 0.14/0.14/0.03，位置 X=0、Y=-0.12、Z=0.015）；再加圆柱作灯杆（尺寸 0.03/0.03/0.20，位置 X=0、Y=-0.12、Z=0.13）。" },
      { before: "再按", kbd: ["Shift + A"], after: "加「网格 → 圆锥体」作灯罩（尺寸 0.16/0.16/0.10，位置 X=0、Y=-0.12、Z=0.25）；最后先选灯罩和灯杆、按住 Shift 加选底座，按", },
      { before: "", kbd: ["Ctrl + P"], after: "选「物体」设为父子级后点检查。" },
    ],
    diagram: "lamp",
    thumbTag: "完整台灯",
    scored: true,
  },
  "structure-02-jar:structure-02-jar": {
    title: "在台面右侧做陶罐",
    brief: "在台面右侧空位摆圆柱，环切缩放做出鼓肚与收口，最后平滑着色。",
    walkthrough: [
      { before: "按", kbd: ["Shift + A"], after: "加「网格 → 圆柱体」，N 侧栏尺寸 0.18/0.18/0.20，位置放到台面右侧 X=0.24、Y=-0.04、Z=0.10（避开台灯）。" },
      { before: "按", kbd: ["Tab"], after: "进编辑模式，按 Ctrl+R 在罐身加 3~4 圈环切；按 Alt+左键选中中段环边按 S 拉鼓罐肚，选中顶部环边按 S 收窄罐口。" },
      { before: "按", kbd: ["Tab"], after: "回到物体模式，在视口右键选「平滑着色」后点检查。" },
    ],
    diagram: "jar",
    thumbTag: "陶罐示范",
    scored: true,
  },
  "structure-03-book:structure-03-book": {
    title: "在台面左侧做一本书",
    brief: "在台面左侧空位摆出书的长宽厚，再给书脊长边加小倒角。",
    walkthrough: [
      { before: "按", kbd: ["Shift + A"], after: "加「网格 → 立方体」，N 侧栏尺寸填 X=0.16、Y=0.22、Z=0.03，位置放到台面左侧 X=-0.24、Y=0.04、Z=0.015。" },
      { before: "按", kbd: ["Tab"], after: "进编辑模式再按数字键 2 切到「边选择」，选中书脊一侧的长边，按", },
      { before: "", kbd: ["Ctrl + B"], after: "轻轻拖出小倒角（滚轮加 2~3 段）左键确认，按 Tab 回物体模式后点检查。" },
    ],
    diagram: "book",
    thumbTag: "书脊示范",
    scored: true,
  },
  "structure-04-bull:structure-04-bull": {
    title: "用基本体概括静物",
    brief: "对照台上参考静物，在同位置用 1～3 个基本体概括出它的外框体块。",
    walkthrough: [
      { before: "先看台面上的参考静物位置，按", kbd: ["Shift + A"], after: "在「网格」中选 1～3 个基本体（立方体、圆柱、球体或圆锥）。" },
      { before: "用 N 侧栏「位置」和「尺寸」（或按 G 移动、S 缩放）让基本体贴合参考静物的外框轮廓后点检查。" },
    ],
    diagram: "primitives",
    thumbTag: "概括示范",
    scored: true,
  },

  // ---------- 05 光影 ----------
  "light-01-shadow-tile:light-01-shadow-tile": {
    title: "移动主光看投影",
    brief: "让方体的投影从脚边伸向画面前方。",
    walkthrough: [
      { before: "选中主光，按", kbd: ["G"], after: "再按 X 或 Y，移动主光。" },
      { before: "看台面红格与黄线，确认投影落点和长度。" },
    ],
    diagram: "light-move",
    thumbTag: "投影示范",
    scored: true,
  },
  "light-04-three-planes:move-light": {
    title: "把主光移到侧面",
    brief: "把主光移到方体侧上方，让亮面、灰面、暗面分明。",
    walkthrough: [
      { before: "在右上角大纲视图点选「主光」，鼠标移回视口按", kbd: ["N"], after: "把「位置」改为 X=0.45、Y=-0.45、Z=0.55（离初始位 >0.25 米）。" },
      { before: "也可按", kbd: ["G"], after: "移到侧上方，确认方体明暗分明后点「检查这一步」取图。" },
    ],
    diagram: "light-planes",
    thumbTag: "受光示范",
    scored: true,
  },
  "light-04-three-planes:mark-planes": {
    title: "在画面上标出四处",
    brief: "依次点出亮面、灰面、暗面和投影。",
    walkthrough: [
      { before: "在右侧实机画面上用", kbd: ["鼠标左键"], after: "先点「亮面」，再点「灰面」。" },
      { before: "继续点「暗面」和「投影」；点错可以撤销上一点。" },
    ],
    diagram: "light-planes",
    thumbTag: "三大面与投影",
    scored: true,
    annotate: true,
  },
  "light-04-kinds:light-04-kinds": {
    title: "对比点光和面光",
    brief: "先换点光看硬投影，再切回面光看软投影。",
    walkthrough: [
      { before: "用", kbd: ["鼠标左键"], after: "在大纲点选「主光」，点右下角属性栏绿色灯泡图标「数据」。" },
      { before: "先切「点光」观察硬投影，再切回「面光」（能量 > 1 瓦）感受软阴影后点检查。" },
    ],
    diagram: "light-kind",
    thumbTag: "灯型示范",
    scored: true,
  },
  "light-06-real-source:light-06-real-source": {
    title: "模拟真实光源",
    brief: "用面光模拟侧上方窗光，在右侧栏填好位置坐标、能量和色温。",
    walkthrough: [
      { before: "在右上角大纲点选「主光」，把鼠标移回视口按", kbd: ["N"], after: "在「位置」依次填 X=-0.55、Y=-0.45、Z=0.45（形成侧上方窗光角度）。" },
      { before: "点右下角绿色灯泡「数据」，灯型选「面光」、功率设为 40 瓦、颜色微调冷白（偏一点浅蓝）后点「检查这一步」。" },
    ],
    diagram: "light-preset",
    thumbTag: "窗光示范",
    scored: true,
  },
  "light-07-contrast:light-07-contrast": {
    title: "调主辅光对比",
    brief: "保持主光，把辅光调到主光的三分之一到一半看暗部层次。",
    walkthrough: [
      { before: "用", kbd: ["鼠标左键"], after: "在大纲点选「辅光」，点右下角属性栏绿色灯泡图标「数据」。" },
      { before: "把「能量」调到 15～25 瓦（使主辅光比在 1～3 之间），看暗部柔和反光后点检查。" },
    ],
    diagram: "light-contrast",
    thumbTag: "对比示范",
    scored: true,
  },

  // ---------- 06 材质 ----------
  "material-01-value:material-01-value": {
    title: "把底色调深（固有色）",
    brief: "场景已自动摆好「陶罐」，在材质属性里把基础色调深（明度 0.35 以下）。",
    walkthrough: [
      { before: "在视口或大纲用", kbd: ["鼠标左键"], after: "选中「陶罐」，点右下角属性栏红色棋盘球图标「材质」。" },
      { before: "点开「基础色」色块，把右侧明度滑块（V）拉低到 0.30 以下（深灰或深褐）后点「检查这一步」。" },
    ],
    diagram: "value",
    thumbTag: "深浅示范",
    scored: true,
  },
  "material-02-roughness:material-02-roughness": {
    title: "调粗糙度看高光",
    brief: "保持选中「陶罐」，先试 0.15 看小高光，最终调到 0.75（哑光）提交。",
    walkthrough: [
      { before: "用", kbd: ["鼠标左键"], after: "选中「陶罐」，点右下角属性栏红色棋盘球图标「材质 → 表面」。" },
      { before: "先试 0.15 观察锐利高光，再把「粗糙度」设为 0.75（须 ≥ 0.60）看漫反射哑光后点检查。" },
    ],
    diagram: "roughness",
    thumbTag: "粗糙示范",
    scored: true,
  },
  "material-03-metal:material-03-metal": {
    title: "调高金属度",
    brief: "在「陶罐」材质里拉高金属度，观察表面如何映出周围明暗。",
    walkthrough: [
      { before: "用", kbd: ["鼠标左键"], after: "选中「陶罐」，点右下角属性栏红色棋盘球图标「材质 → 表面」。" },
      { before: "把「金属度」从 0 拖到 0.9～1.0（同时可把粗糙度调回 0.25 观察反光），再点「检查这一步」。" },
    ],
    diagram: "metal",
    thumbTag: "金属示范",
    scored: true,
  },
  "material-04-glass:material-04-glass": {
    title: "提高玻璃杯的透射",
    brief: "场景已自动摆好「玻璃杯」，拉高透射权重让杯身透出背景。",
    walkthrough: [
      { before: "在视口或大纲用", kbd: ["鼠标左键"], after: "选中「玻璃杯」，点右下角红色棋盘球「材质 → 表面 → 透射」。" },
      { before: "把「透射权重」从 0 拖到 0.9～1.0（至少 0.5），看到背景透出后点「检查这一步」。" },
    ],
    diagram: "glass",
    thumbTag: "玻璃示范",
    scored: true,
  },
  "material-05-assign:material-05-assign": {
    title: "给三件静物分别配材质",
    brief: "台面有「陶罐」「金属球」「玻璃杯」，为缺少材质的两件新建原理化材质并区分质感。",
    walkthrough: [
      { before: "在右上角大纲依次点选「金属球」和「玻璃杯」，点右下角红色棋盘球「材质」里的", kbd: ["新建"], after: "按钮。" },
      { before: "分别调出不同质感（金属球拉高金属度、玻璃杯拉高透射权重），三件都有材质后点「检查这一步」。" },
    ],
    diagram: "assign",
    thumbTag: "配材质示范",
    scored: true,
  },

  // ---------- 07 空间 ----------
  "space-01-layers:front": {
    title: "把前景方体移向相机",
    brief: "场景已摆好三件静物，先把「前景方体」移到离相机最近的位置。",
    walkthrough: [
      { before: "在视口或大纲选中「前景方体」，按", kbd: ["N"], after: "在右侧栏「位置」把 Y 改为 -0.22（也可按 G 再按 Y 往相机方向移近）。" },
      { before: "确认它完整落在台面前方后，可继续调中景和后景，或直接点检查。" },
    ],
    diagram: "layer-front",
    thumbTag: "前景示范",
    scored: true,
  },
  "space-01-layers:middle": {
    title: "确认中景球体位置",
    brief: "让「中景球体」位于前景之后、后景之前，并留出清晰轮廓。",
    walkthrough: [
      { before: "选中「中景球体」，按", kbd: ["N"], after: "确认位置在 X=0、Y=0（位于前景方体后方）。" },
      { before: "如需错开轮廓可按", kbd: ["G"], after: "再按 X 微微横移，再继续摆后景。" },
    ],
    diagram: "layer-middle",
    thumbTag: "中景示范",
    scored: true,
  },
  "space-01-layers:back": {
    title: "把后景圆柱推到最后",
    brief: "把「后景圆柱」推到离相机最远的位置，形成前、中、后三层。",
    walkthrough: [
      { before: "选中「后景圆柱」，按", kbd: ["N"], after: "在右侧栏「位置」把 Y 改为 0.22（也可按 G 再按 Y 推到台面后方）。" },
      { before: "确认三件静物由近到远依次是前景方体、中景球体、后景圆柱，点「检查这一步」。" },
    ],
    diagram: "layer-back",
    thumbTag: "后景示范",
    scored: true,
  },
  "space-02-overlap:space-02-overlap": {
    title: "调前景与中景的遮挡",
    brief: "横移「前景方体」，先让前景与中景清晰分开（不遮挡）后提交。",
    walkthrough: [
      { before: "按小键盘", kbd: ["0"], after: "进相机视角，选中「前景方体」按 G 再按 X 左右横移，观察分开与遮挡的差别。" },
      { before: "最终停在前景与中景清晰分开的位置（如 N 侧栏 X=-0.20），点「检查这一步」。" },
    ],
    diagram: "overlap",
    thumbTag: "遮挡示范",
    scored: true,
  },
  "space-03-depth-of-field:space-03-depth-of-field": {
    title: "开启景深对焦中景",
    brief: "打开主相机景深、聚焦「中景球体」并把光圈 F 值调到 2.8。",
    walkthrough: [
      { before: "用", kbd: ["鼠标左键"], after: "在右上角大纲视图点选「主相机」，点右下角属性栏绿色相机图标「数据」。" },
      { before: "勾选「景深」，在「聚焦物体」吸管或下拉框里选中「中景球体」，把「光圈 F 值」设为 2.8（1.2～8 之间）后点检查。" },
    ],
    diagram: "dof",
    thumbTag: "景深示范",
    scored: true,
  },
  "space-04-mark-layers:space-04-mark-layers": {
    title: "在画面上标出三层",
    brief: "先确保右侧已有实机画面，再用鼠标左键依次点出前景、中景和后景。",
    walkthrough: [
      { before: "若右侧还没有实机图，先点右下角「重新读取画面」；然后用", kbd: ["鼠标左键"], after: "直接在右侧画面上依次点击「前景」「中景」「后景」。" },
      { before: "三处标完且三件静物仍由近到远排列时，点「检查这一步」完成本步。" },
    ],
    diagram: "mark-layers",
    thumbTag: "标出三层",
    scored: true,
    annotate: true,
    annotateLabels: [
      { label: "前景", kind: "point" },
      { label: "中景", kind: "point" },
      { label: "后景", kind: "point" },
    ],
  },
  "space-05-finish:space-05-finish": {
    title: "定画幅并对齐相机交成图",
    brief: "把输出分辨率设为 1920×1080（16:9 横幅），再把主相机对齐当前视角。",
    walkthrough: [
      { before: "点右下角属性栏打印机图标「输出 → 格式」，确认分辨率为 X=1920、Y=1080（16:9 横幅）。" },
      { before: "旋转视口找好最终构图角度，按", kbd: ["Ctrl + Alt + 小键盘 0"], after: "对齐主相机后点「检查这一步」（按 F12 可自行渲染保存成图）。" },
    ],
    diagram: "finish",
    thumbTag: "成图示范",
    scored: true,
  },
};

function fallbackCopy(plan: ExercisePlan, stepTitle: string, stepKeys: string): Copy {
  const keys = stepKeys
    .split(/[；;、]/u)
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 3);
  return {
    title: stepTitle || plan.title,
    brief: "照着上方操作在 Blender 里完成这一步。",
    walkthrough: [
      { before: stepKeys || `在 Blender 里完成「${plan.title}」这一步。` },
      ...(keys.length ? [{ before: "需要时按", kbd: keys }] : []),
    ],
    diagram: "box-add",
    thumbTag: "操作示范",
    scored: true,
  };
}

/**
 * 一个单元的全部步骤。顺序严格跟着练习规划的先后，不另写顺序表。
 * 步骤标题、说明与快捷键都经过零基础改写；没有改写的步骤只在规划缺失时兜底。
 */
export function unifiedDoSteps(unitId: string): DoStep[] {
  const plans = plansForUnit(unitId as UnitId).filter((plan) => plan.status === "live");
  const steps: DoStep[] = [];
  for (const plan of plans) {
    if (plan.steps?.length) {
      for (const entry of plan.steps) {
        const copy =
          COPY[`${plan.lessonId}:${entry.id}`] ?? fallbackCopy(plan, entry.title, entry.keys);
        steps.push({
          unit: plan.unit,
          lessonId: plan.lessonId,
          stepId: entry.id,
          ...copy,
        });
      }
      continue;
    }
    const copy = COPY[`${plan.lessonId}:${plan.lessonId}`] ?? fallbackCopy(plan, plan.title, "");
    steps.push({
      unit: plan.unit,
      lessonId: plan.lessonId,
      stepId: plan.lessonId,
      ...copy,
    });
  }
  return steps;
}

/** 七个开放单元。 */
export const openDoUnits: readonly UnitId[] = [
  "studio",
  "composition",
  "perspective",
  "structure",
  "light",
  "material",
  "space",
];
