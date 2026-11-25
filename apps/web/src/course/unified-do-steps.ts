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
  /** 光影「三大面」的标注步：需要在实机画面上点出四处。 */
  annotate?: boolean;
};

type Copy = Omit<DoStep, "unit" | "lessonId" | "stepId">;

const COPY: Record<string, Copy> = {
  // ---------- 01 走进画室 ----------
  "studio-01-walk-around:studio-01-walk-around": {
    title: "绕静物走一圈",
    brief: "换三个位置看静物，找出前后关系最清楚的一张。",
    walkthrough: [
      { before: "切到 Blender 窗口，确认整组静物都在画面中央。" },
      { before: "按住", kbd: ["鼠标中键"], after: "向右拖动，绕静物走到斜侧面。" },
      { before: "画面偏出时用", kbd: ["Shift + 鼠标中键"], after: "平移回中间，滚轮调远近。" },
    ],
    diagram: "studio-front",
    thumbTag: "三个观察位",
    scored: true,
  },
  "studio-02-identify:select": {
    title: "点选每件静物",
    brief: "按名字点中方体、球体、圆柱和圆锥。",
    walkthrough: [
      { before: "在视口里用", kbd: ["鼠标左键"], after: "点一下要认识的物体。" },
      { before: "看右上角大纲，确认高亮的和点选的是同一件。" },
    ],
    diagram: "identify",
    thumbTag: "点选示范",
    scored: true,
  },
  "studio-02-identify:front": {
    title: "切到前视图",
    brief: "从正前方看，记住谁挡在谁前面。",
    walkthrough: [
      { before: "按小键盘", kbd: ["1"], after: "切到前视图。" },
      { before: "比较各件物体的前后遮挡，找出最前面的一件。" },
    ],
    diagram: "ortho-front",
    thumbTag: "正前示范",
    scored: true,
  },
  "studio-02-identify:side": {
    title: "切到侧视图",
    brief: "从右侧看，比较前后两件的轮廓。",
    walkthrough: [
      { before: "按小键盘", kbd: ["3"], after: "切到右视图。" },
      { before: "比较哪一件更靠前，轮廓有没有被挡住。" },
    ],
    diagram: "ortho-side",
    thumbTag: "右侧示范",
    scored: true,
  },
  "studio-02-identify:top": {
    title: "切到顶视图",
    brief: "从上往下看，确认台面上的位置关系。",
    walkthrough: [
      { before: "按小键盘", kbd: ["7"], after: "切到顶视图。" },
      { before: "看三件物体在台面上各占什么位置。" },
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
  "perspective-01-face:align-face": {
    title: "把方盒正面转正",
    brief: "旋转方盒，让正面正对相机。",
    walkthrough: [
      { before: "在视口或大纲视图选中立方体，按", kbd: ["N"], after: "打开右侧栏「条目 → 旋转」。" },
      { before: "把「旋转 Z」改为 0°（或按 R 再按 Z 转到正面与画框平行），再点「检查这一步」。" },
    ],
    diagram: "box-rotate",
    thumbTag: "转正示范",
    scored: true,
  },
  "perspective-01-face:check-face": {
    title: "检查正面夹角",
    brief: "看正面与相机的夹角是否小于 5°。",
    walkthrough: [
      { before: "按", kbd: ["N"], after: "核对立方体「旋转 Z」在 -3° 到 5° 之间，正面平行画框且纵深边向心点收拢。" },
      { before: "点击右下角「检查这一步」；若提示偏斜，按", kbd: ["R"], after: "再按 Z 微调后再查。" },
    ],
    diagram: "box-angle",
    thumbTag: "夹角示范",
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
    title: "搭出台灯骨架",
    brief: "方体做底座、圆柱做灯杆，对齐中心并设为父子级。",
    walkthrough: [
      { before: "按", kbd: ["Shift + A"], after: "加立方体，N 侧栏尺寸 0.14/0.14/0.03、位置 0/-0.12/0.015；再加圆柱，尺寸 0.03/0.03/0.20、位置 0/-0.12/0.13。" },
      { before: "先选圆柱再按住 Shift 加选底座，按", kbd: ["Ctrl + P"], after: "选「物体」设为父子级后点检查。" },
    ],
    diagram: "lamp",
    thumbTag: "台灯示范",
    scored: true,
  },
  "structure-02-jar:structure-02-jar": {
    title: "做出陶罐的形",
    brief: "罐肚鼓起，口沿收窄，罐口向内。",
    walkthrough: [
      { before: "用圆柱起形，按", kbd: ["S"], after: "把中部放大成罐肚。" },
      { before: "口沿按", kbd: ["S"], after: "收窄，再向内压出罐口。" },
      { before: "按住", kbd: ["Shift + 鼠标中键"], after: "转到侧面检查轮廓。" },
    ],
    diagram: "jar",
    thumbTag: "陶罐示范",
    scored: true,
  },
  "structure-03-book:structure-03-book": {
    title: "做一本书",
    brief: "先做长宽厚，再给书脊加一点倒角。",
    walkthrough: [
      { before: "添加立方体，按", kbd: ["S"], after: "压成长方体。" },
      { before: "按", kbd: ["Ctrl + B"], after: "在书脊一侧拉出小倒角。" },
    ],
    diagram: "book",
    thumbTag: "书脊示范",
    scored: true,
  },
  "structure-04-bull:structure-04-bull": {
    title: "用基本体概括静物",
    brief: "选一件静物，用一到三个基本体搭出外形。",
    walkthrough: [
      { before: "按", kbd: ["Shift + A"], after: "添加基本体，按 S 缩放到贴合静物。" },
      { before: "最多用三个基本体，保留最明显的轮廓。" },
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
    brief: "用面光模拟侧上方窗光，调好位置、能量和色温。",
    walkthrough: [
      { before: "在大纲点选「主光」，按", kbd: ["G"], after: "移到侧上方（仰角约 30°）。" },
      { before: "点右下角绿色灯泡「数据」，选「面光」、能量设 40 瓦、颜色微冷白后点检查。" },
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
    title: "把底色调整深浅",
    brief: "在材质属性里把陶罐基础色调深（明度 0.35 以下）。",
    walkthrough: [
      { before: "在视口用", kbd: ["鼠标左键"], after: "选中陶罐，点右下角属性栏红色棋盘球图标「材质」。" },
      { before: "点开「基础色」色块，把右侧明度滑块拖到 0.35 以下（深灰或深褐）后点检查。" },
    ],
    diagram: "value",
    thumbTag: "深浅示范",
    scored: true,
  },
  "material-02-roughness:material-02-roughness": {
    title: "调粗糙度看高光",
    brief: "先试 0.15 看小高光，最终调到 0.75（哑光）提交。",
    walkthrough: [
      { before: "用", kbd: ["鼠标左键"], after: "选中陶罐，点右下角属性栏红色棋盘球图标「材质 → 表面」。" },
      { before: "可先试 0.15 观察锐利高光，最终请把「粗糙度」设为 0.75（须 ≥ 0.60）后再点检查。" },
    ],
    diagram: "roughness",
    thumbTag: "粗糙示范",
    scored: true,
  },
  "material-03-metal:material-03-metal": {
    title: "调高金属度",
    brief: "在材质属性里拉高金属度，看表面映出周围明暗。",
    walkthrough: [
      { before: "用", kbd: ["鼠标左键"], after: "选中静物，点右下角属性栏红色棋盘球图标「材质 → 表面」。" },
      { before: "把「金属度」从 0 拖到 0.9～1.0，观察反射变化后点「检查这一步」。" },
    ],
    diagram: "metal",
    thumbTag: "金属示范",
    scored: true,
  },
  "material-04-glass:material-04-glass": {
    title: "提高杯子的透射",
    brief: "在材质属性里拉高透射权重，看杯身透出背景。",
    walkthrough: [
      { before: "用", kbd: ["鼠标左键"], after: "选中杯子，点右下角属性栏红色棋盘球图标「材质 → 表面 → 透射」。" },
      { before: "把「权重」从 0 拖到 0.9～1.0，看到背景透出后点「检查这一步」。" },
    ],
    diagram: "glass",
    thumbTag: "玻璃示范",
    scored: true,
  },
  "material-05-assign:material-05-assign": {
    title: "给三件静物配材质",
    brief: "分别为静物配置石膏、陶、金属或玻璃质感。",
    walkthrough: [
      { before: "用", kbd: ["鼠标左键"], after: "逐个选中静物，点右下角属性栏红色棋盘球图标「材质」。" },
      { before: "分别调整基础色、粗糙度、金属度或透射以区分三种质感，完成后点检查。" },
    ],
    diagram: "assign",
    thumbTag: "配材质示范",
    scored: true,
  },

  // ---------- 07 空间 ----------
  "space-01-layers:front": {
    title: "摆前景方体",
    brief: "把方体放到离相机最近的位置。",
    walkthrough: [
      { before: "选中方体，按", kbd: ["G"], after: "再按 Y，往相机方向移近。" },
      { before: "确认它完整落在画框内。" },
    ],
    diagram: "layer-front",
    thumbTag: "前景示范",
    scored: true,
  },
  "space-01-layers:middle": {
    title: "摆中景球体",
    brief: "球体放在方体后面，轮廓要能认出。",
    walkthrough: [
      { before: "选中球体，按", kbd: ["G"], after: "再按 Y，向中景移动。" },
      { before: "再按 G 再按 X，左右错开一点位置。" },
    ],
    diagram: "layer-middle",
    thumbTag: "中景示范",
    scored: true,
  },
  "space-01-layers:back": {
    title: "摆后景圆柱",
    brief: "圆柱离相机最远，落在中景之后。",
    walkthrough: [
      { before: "按", kbd: ["Shift + A"], after: "添加圆柱，按 N 改尺寸。" },
      { before: "按", kbd: ["G"], after: "再按 Y，推到后景。" },
    ],
    diagram: "layer-back",
    thumbTag: "后景示范",
    scored: true,
  },
  "space-02-overlap:space-02-overlap": {
    title: "调前景与中景的遮挡",
    brief: "横移前景方体，先让前景与中景清晰分开（不遮挡）后提交。",
    walkthrough: [
      { before: "选中前景方体，按", kbd: ["G"], after: "再按 X 左右横移，观察分开与遮挡的区别。" },
      { before: "最终停在前景与中景完全分开（无遮挡）的位置，再点「检查这一步」。" },
    ],
    diagram: "overlap",
    thumbTag: "遮挡示范",
    scored: true,
  },
  "space-03-depth-of-field:space-03-depth-of-field": {
    title: "做出近实远虚",
    brief: "打开相机景深、对焦中景并把光圈调到 1.2～8。",
    walkthrough: [
      { before: "用", kbd: ["鼠标左键"], after: "在右上角大纲视图点选「主相机」，点右下角属性栏绿色相机图标「数据」。" },
      { before: "勾选「景深」，「聚焦物体」吸管选中景球体，「光圈 F 值」设为 2.8（1.2～8 之间）后点检查。" },
    ],
    diagram: "dof",
    thumbTag: "景深示范",
    scored: true,
  },
  "space-04-mark-layers:space-04-mark-layers": {
    title: "标出前中后三层",
    brief: "保持三件静物由近到远排列，在画面中确认前后层次。",
    walkthrough: [
      { before: "按小键盘", kbd: ["0"], after: "确认前景方体、中景球体、后景圆柱在台面上仍按由近到远排列。" },
      { before: "点击右下角「检查这一步」核对层次并留存画面。" },
    ],
    diagram: "mark-layers",
    thumbTag: "分层示范",
    scored: true,
  },
  "space-05-finish:space-05-finish": {
    title: "交一张成图",
    brief: "把输出分辨率设为 1920×1080（16:9），再把主相机对齐当前视角。",
    walkthrough: [
      { before: "点右下角属性栏打印机图标「输出 → 格式」，把分辨率改为 X=1920、Y=1080（16:9 横幅）。" },
      { before: "转到满意角度按", kbd: ["Ctrl + Alt + 小键盘 0"], after: "对齐主相机后点检查（需要出图可再按 F12）。" },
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
