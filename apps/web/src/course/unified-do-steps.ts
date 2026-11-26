/**
 * REQ-012：全课程八个开放单元的统一分步实练步骤表。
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
    title: "点选一件静物并核对名称",
    brief: "在视口左键点选任意一件静物，在大纲视图核对它的名称。",
    walkthrough: [
      { before: "在视口里用", kbd: ["鼠标左键"], after: "点一下台面上的任意一件静物（方体、球体、圆柱或圆锥）。" },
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
    brief: "只转相机方向，把静物放到画框居中、上下留白匀称的位置。",
    walkthrough: [
      { before: "在右上角大纲视图点选「主相机」，按小键盘", kbd: ["0"], after: "进入相机画框。" },
      { before: "鼠标移回视口，按", kbd: ["N"], after: "在「条目 → 变换」把旋转设为 X=75.5°、Y=0°、Z=2.4°，看静物是否居中。" },
      { before: "按 R 再按 Z 微调左右，按 R 再按 X 微调上下。主体偏上就把相机朝上转一点。四边都留空后检查。" },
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
      { before: "选中方盒，按", kbd: ["N"], after: "打开右侧栏「条目 → 变换」。找到「旋转」的 Z 值，偏斜时直接填 0°。" },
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
      { before: "用相同菜单加「圆锥体」作灯罩（尺寸 0.16/0.16/0.10，位置 X=0、Y=-0.12、Z=0.25）。让灯罩套住灯杆顶端 3 厘米。" },
      { before: "在视口先点灯杆，按住", kbd: ["Shift"], after: "逐个点击灯罩、底座。最后点底座，让它成为活动物体。" },
      { before: "按", kbd: ["Ctrl + P"], after: "选「物体（保持变换）」。试移底座确认三件一起动，按 Esc 归位再检查。" },
    ],
    diagram: "lamp",
    thumbTag: "完整台灯",
    scored: true,
  },
  "structure-02-jar:structure-02-jar": {
    title: "在台面右侧做陶罐",
    brief: "在台面右侧空位摆圆柱，环切缩放做出鼓肚与收口，最后平滑着色。",
    walkthrough: [
      { before: "添加圆柱体，在 N 侧栏填尺寸 0.15/0.15/0.20，位置 X=0.24、Y=-0.04、Z=0.10；按 Ctrl+A 选「缩放」。" },
      { before: "按 Tab 进编辑模式、主键盘 2 选边。鼠标悬在侧面竖边，按", kbd: ["Ctrl + R"], after: "滚轮调到三圈，左键确认、右键保留等距。" },
      { before: "Alt+左键点中段横边选整圈，按 S 输入 1.15；再选顶部口沿整圈，按 S 输入 0.65。每次按 Enter 确认。" },
      { before: "主键盘 3 选面，点顶面，按 I 输入 0.01 内插、E 输入 -0.02 压入口内。Tab 回物体模式，右键选「平滑着色」后检查。" },
    ],
    diagram: "jar",
    thumbTag: "陶罐示范",
    scored: true,
  },
  "structure-03-book:structure-03-book": {
    title: "在台面左侧做一本书",
    brief: "在台面左侧空位摆出书的长宽厚，应用缩放后给书脊长边加小倒角。",
    walkthrough: [
      { before: "按", kbd: ["Shift + A"], after: "加「网格 → 立方体」，N 侧栏尺寸填 X=0.16、Y=0.22、Z=0.03，位置放到台面左侧 X=-0.24、Y=0.04、Z=0.015；按 Ctrl+A 选「缩放」应用尺寸。" },
      { before: "按", kbd: ["Tab"], after: "进编辑模式，先按 Alt+A 取消全选，再按主键盘 2 选边。照右图点顶面靠前、沿 Y 轴的长边。" },
      { before: "按", kbd: ["Ctrl + B"], after: "轻轻拖动（或直接输入 0.006）并滚轮加 2 段倒角，左键确认，按 Tab 回物体模式后点检查。" },
    ],
    diagram: "book",
    thumbTag: "书脊示范",
    scored: true,
  },
  "structure-04-bull:structure-04-bull": {
    title: "用基本体概括参考花瓶",
    brief: "对照台面上的「参考花瓶」，在同位置用 1～3 个基本体概括出它的外框体块。",
    walkthrough: [
      { before: "在右上角大纲找到「参考花瓶」（位置 X=0.26、Y=0.14、Z=0.10，尺寸 0.14×0.14×0.20），按", kbd: ["Shift + A"], after: "新加 1～3 个基本体（如圆柱或立方体）。" },
      { before: "用 N 侧栏对齐位置和尺寸。点大纲「参考花瓶」的眼睛图标，藏起参考物核对你的轮廓。再点一次即可恢复对照。" },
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
      { before: "若方体的顶面、两侧或桌面投影看不全，先转动 3D 视口，再点「重新读取画面」。" },
      { before: "在新图上用", kbd: ["鼠标左键"], after: "依次点三块方体面的内部（亮面、灰面、暗面）和台面的投影。点错可撤销。" },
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
    brief: "用一盏略偏蓝的面光模拟侧上方窗光。",
    walkthrough: [
      { before: "选中「主光」后按", kbd: ["N"], after: "在「条目 → 变换」填位置 X=-0.55、Y=-0.45、Z=0.45，旋转 X=62°、Y=0°、Z=-24°。" },
      { before: "点右下角绿色灯泡「数据」，选「面光」，功率填 40 瓦。点「颜色」色块，选 RGB，填 R=0.90、G=0.95、B=1.00。" },
      { before: "在视口观察静物侧上方是否受光，再点「检查这一步」。" },
    ],
    diagram: "light-preset",
    thumbTag: "窗光示范",
    scored: true,
  },
  "light-07-contrast:light-07-contrast": {
    title: "调主辅光对比",
    brief: "这一步独立开练，主光预设 40 瓦。把辅光调到 15～25 瓦，观察暗部层次。",
    walkthrough: [
      { before: "用", kbd: ["鼠标左键"], after: "在大纲点选「辅光」，点右下角属性栏绿色灯泡图标「数据」。" },
      { before: "先试 5 瓦看暗面，再把「功率」改到 15～25 瓦（例如 20 瓦）。看暗部细节回来多少，再点检查。" },
    ],
    diagram: "light-contrast",
    thumbTag: "对比示范",
    scored: true,
  },

  // ---------- 06 材质 ----------
  "material-01-value:material-01-value": {
    title: "把底色调深（固有色）",
    brief: "前三步各从独立预设开始，每次只改一项。本步用浅色陶罐观察固有色。",
    walkthrough: [
      { before: "在视口或大纲用", kbd: ["鼠标左键"], after: "选中「陶罐」，点右下角属性栏红色棋盘球图标「材质」。" },
      { before: "点「基础色」色块，选 HSV 模式，明度 V（线性 RGB 最大分量）填 0.30。对照原来浅色的罐子再检查。" },
    ],
    diagram: "value",
    thumbTag: "深浅示范",
    scored: true,
  },
  "material-02-roughness:material-02-roughness": {
    title: "调粗糙度看高光",
    brief: "这一步从光滑陶罐开始，固定颜色和金属度，只对比粗糙度。",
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
    brief: "这一步从非金属陶罐开始，固定颜色和粗糙度，只对比金属度。",
    walkthrough: [
      { before: "用", kbd: ["鼠标左键"], after: "选中「陶罐」，点右下角属性栏红色棋盘球图标「材质 → 表面」。" },
      { before: "先看金属度 0 的亮斑，再把「金属度」调到 1，比较同一处反光，再点「检查这一步」。" },
    ],
    diagram: "metal",
    thumbTag: "金属示范",
    scored: true,
  },
  "material-04-glass:material-04-glass": {
    title: "提高玻璃杯的透射",
    brief: "用有杯口和壁厚的「玻璃杯」观察透射和折射。",
    walkthrough: [
      { before: "在视口或大纲用", kbd: ["鼠标左键"], after: "选中「玻璃杯」，点右下角红色棋盘球「材质 → 表面 → 透射」。" },
      { before: "把「权重」从 0 调到 1。按 Z 选「渲染」，看杯口厚度以及杯内透出的背景，再点检查。" },
    ],
    diagram: "glass",
    thumbTag: "玻璃示范",
    scored: true,
  },
  "material-05-assign:material-05-assign": {
    title: "给三件静物分别配材质",
    brief: "分别做出陶罐的哑光、金属球的反光和玻璃杯的透光。",
    walkthrough: [
      { before: "选「陶罐」，在材质属性确认粗糙度 0.70、金属度 0、透射权重 0。" },
      { before: "选「金属球」，点红色棋盘球「材质」里的", kbd: ["新建"], after: "按钮。填金属度 1、粗糙度 0.25、透射权重 0。" },
      { before: "另选「玻璃杯」，在它的材质填金属度 0、粗糙度 0.10，在「透射」里填权重 1。看三种质感后检查。" },
    ],
    diagram: "assign",
    thumbTag: "配材质示范",
    scored: true,
  },

  // ---------- 07 空间 ----------
  "space-01-layers:space-01-layers": {
    title: "摆出前、中、后三层",
    brief: "把初始并排的三件静物拉开前后距离：前景方体靠前、中景球体居中、后景圆柱靠后。",
    walkthrough: [
      { before: "在视口或大纲选中「前景方体」，按", kbd: ["N"], after: "把「位置 Y」改为 -0.22（移向相机）；确认「中景球体」保持在 Y=0。" },
      { before: "再选中「后景圆柱」，在 N 侧栏把「位置 Y」改为 0.22（推向后方）；三层由近到远排好后点「检查这一步」。" },
    ],
    diagram: "layer-front",
    thumbTag: "三层空间",
    scored: true,
  },
  "space-02-overlap:space-02-overlap": {
    title: "调前景与中景的遮挡",
    brief: "横移「前景方体」，看它怎样截断中景球体的圆轮廓，再把两件分开。",
    walkthrough: [
      { before: "按小键盘", kbd: ["0"], after: "进相机视角，选中「前景方体」。用 N 侧栏把它的 X 改为 0，沿球体轮廓看哪里被截断。" },
      { before: "把方体的 X 改到 -0.22 左右，留出空隙，两件都入画后点检查。" },
    ],
    diagram: "overlap",
    thumbTag: "遮挡示范",
    scored: true,
  },
  "space-03-depth-of-field:space-03-depth-of-field": {
    title: "开启景深对焦中景",
    brief: "进相机视角，同一光圈下比较对焦前景和中景时哪里清楚。",
    walkthrough: [
      { before: "鼠标移进视口，先按小键盘", kbd: ["0"], after: "进入相机视角（或选「视图 → 相机 → 活动相机」）。按 Z 选「渲染」看近实远虚。" },
      { before: "点大纲「主相机」和绿色相机「数据」。勾选「景深」，光圈 F 值填 2.8，聚焦物体先选「前景方体」。" },
      { before: "保持 F 值，改选「中景球体」，对比哪条边变清楚。保留中景对焦再检查。" },
    ],
    diagram: "dof",
    thumbTag: "景深示范",
    scored: true,
  },
  "space-04-mark-layers:space-04-mark-layers": {
    title: "在画面上标出三层",
    brief: "先确保右侧已有实机画面，再用鼠标左键依次点出前景、中景和后景。",
    walkthrough: [
      { before: "在视口按小键盘 0 看三个层次。若有物体出框，缩小相机焦距，再点「重新读取画面」。" },
      { before: "用", kbd: ["鼠标左键"], after: "在新图上依次点前景方体、中景球体、后景圆柱的可见部分。点完再检查。" },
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
    brief: "让三件静物完整入画，四周留白。渲染一张 PNG，并保存 Blender 工程。",
    walkthrough: [
      { before: "点右下角打印机图标「输出 → 格式」。横幅填 X=1920、Y=1080，竖幅填 X=1080、Y=1920。" },
      { before: "摆好取景后按", kbd: ["Ctrl + Alt + 小键盘 0"], after: "对齐主相机。确认三件静物都离画框边缘有空隙，再点检查。" },
      { before: "按", kbd: ["F12"], after: "渲染。在弹出窗口左上角选「图像 → 另存为」，文件格式选 PNG，选一个记得住的文件夹保存。" },
      { before: "回到 Blender 主窗口，按 Ctrl+Shift+S，把 .blend 工程也另存到同一文件夹。" },
    ],
    diagram: "finish",
    thumbTag: "成图示范",
    scored: true,
  },
  "creation-01:theme": {
    title: "给这组静物取个题目",
    brief: "先选想让人感到的主题，再观察倾斜或悬浮怎样改变轮廓。",
    walkthrough: [
      { before: "在下方选一个主题，或选「自定义」给作品起名。看看这个词让你想到怎样的姿态。" },
      { before: "在 Blender 点一件静物，依次按", kbd: ["R", "Y", "15", "回车"], after: "让它倾斜 15°。也可用 G、Z、0.04、回车把它抬高一点。用 Ctrl+Z 比较原来的轮廓。" },
    ],
    diagram: "box-rotate", thumbTag: "倾斜观察", scored: true,
  },
  "creation-01:compose": {
    title: "摆三件静物，留出画边",
    brief: "把前、中、后三件静物摆开，使它们的轮廓都留在相机框内。",
    walkthrough: [
      { before: "在大纲选「前景静物」，鼠标移进视口，按", kbd: ["G", "Y", "−0.12", "回车"], after: "向前移 12 厘米。选「后景静物」，用 G、Y、0.12、回车向后移。沿 X 微调，使三件轮廓错开。" },
      { before: "鼠标移进视口，按小键盘 0（或「视图 → 相机 → 活动相机」）。看主角的轮廓有没有被挡死，至少留出约一指宽的四边。" },
      { before: "如有出框，在大纲选「取景相机」，点绿色相机图标，把焦距逐渐调小。输出属性可选横幅 960×540 或竖幅 540×960。" },
    ],
    diagram: "layer-front", thumbTag: "取景留白", scored: true,
  },
  "creation-01:contrast": {
    title: "让光线和表面有对比",
    brief: "调一强一弱的两盏灯，给两件静物做出宽软和细亮的高光。",
    walkthrough: [
      { before: "在大纲分别选「主光」「辅光」。在绿色灯泡图标的「功率」里分别填 60 W 和 30 W。按", kbd: ["Z"], after: "选「渲染」，看暗面是否仍有层次。" },
      { before: "选「前景静物」，打开红色棋盘球「材质属性 → 表面」，把粗糙度设为 0.20。选「中景静物」，把它的粗糙度设为 0.75。" },
      { before: "保持相机不动，互换两件的粗糙度，再比较主角的亮斑。留下更合题意的一版，点检查。" },
    ],
    diagram: "roughness", thumbTag: "两种表面", scored: true,
  },
  "creation-01:submit": {
    title: "为作品落款",
    brief: "写一句你的调整依据，将成图和能继续编辑的创作文件一起交进画册。",
    walkthrough: [
      { before: "想先看成图时，在 Blender 按", kbd: ["F12"], after: "渲染预览，按 F11 返回。看主角是否突出，确认三件静物都在画内。" },
      { before: "用一句话记下改了什么、画面怎样变化。点「渲染并提交作品」，等待成图和创作文件保存。随后在「我的画册」里查看并下载。" },
    ],
    diagram: "finish", thumbTag: "结业成图", scored: true,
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

/** 八个开放单元。 */
export const openDoUnits: readonly UnitId[] = [
  "studio",
  "composition",
  "perspective",
  "structure",
  "light",
  "material",
  "space",
  "creation",
];
