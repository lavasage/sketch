/**
 * REQ-012：全课程八个开放单元的统一分步实练步骤表。
 *
 * 每个单元只保留一张「做」页；页内的 Step 1..N 全部从现有练习规划派生：
 * - 有 `plan.stepIds` 的练习按配置里的 stepId 逐步展开；
 * - 没有分步配置的练习以 `lessonId` 作为唯一步骤。
 * 文案面向零基础学生：只讲看得见的动作、按哪个键、画面会怎样变。
 */
import { plansForUnit } from "../exercises/plan";
import type { UnitId } from "../exercises/contracts";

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
  thumbnail: string;
  demoCaption?: string;
  apartThumbnail?: string;
  thumbTag: string;
  /** 这一步是否进入判分；说明类步骤只做操作引导。 */
  scored: boolean;
  /** 画面标注步（光影三大面或空间三层）：需要在实机画面上依次点击标出。 */
  annotate?: boolean;
  /** 本步需要标出的标签列表（默认亮面/灰面/暗面/投影）。 */
  annotateLabels?: ReadonlyArray<{ label: string; kind: "point" | "rect" }>;
};

type Copy = Omit<DoStep, "unit" | "lessonId" | "stepId">;

export const creationPoseKeys = {
  lift: ["G", "Z", "0.04", "回车"],
  tilt: ["R", "Y", "15", "回车"],
} as const;

const COPY: Record<string, Copy> = {
  // ---------- 01 走进画室 ----------
  "studio-02-identify:select": {
    title: "点选一件静物并核对名称",
    brief: "在视口左键点选任意一件静物，在大纲视图核对它的名称。",
    walkthrough: [
      { before: "在视口里用", kbd: ["鼠标左键"], after: "点一下台面上的任意一件静物（方体、球体、圆柱或圆锥）。" },
      { before: "看右上角大纲视图，确认高亮的名字和点选的是同一件，再点「检查这一步」。" },
    ],
    thumbnail: "01-1.jpg",
    demoCaption: "点选球体",
    thumbTag: "点选示范",
    scored: true,
  },
  "studio-02-identify:front": {
    title: "切到前视图",
    brief: "正面找到球的最高点，从顶点沿右侧的圆弧看下去。",
    walkthrough: [
      { before: "把鼠标移回三维视口，按小键盘", kbd: ["1"], after: "切到前视。没有小键盘可点视口坐标轴的 −Y 端。" },
      { before: "从球顶沿右侧圆弧往下看，再看球与方体之间有没有空隙。记住这段轮廓，点「检查这一步」。" },
    ],
    thumbnail: "01-2.jpg",
    thumbTag: "正前示范",
    scored: true,
  },
  "studio-02-identify:side": {
    title: "切到侧视图并关闭右墙",
    brief: "从右侧再找球的上半圈，看看它与方体的边在哪里相遇。",
    walkthrough: [
      { before: "把鼠标移回三维视口，按小键盘", kbd: ["3"], after: "切到右视（也可点视口坐标轴的 X 正端）。右墙会挡住台面。" },
      { before: "在右上角大纲视图找到「右墙」，点它右侧的", kbd: ["眼睛图标"], after: "隐藏墙与画板。找到露出的球体，从球顶沿右侧圆弧往下看，和正面的方体边缘比一比，再检查。" },
    ],
    thumbnail: "01-3.jpg",
    thumbTag: "关墙看侧视",
    scored: true,
  },
  "studio-02-identify:top": {
    title: "切到顶视图",
    brief: "从上往下看，确认台面上的位置关系。",
    walkthrough: [
      { before: "把鼠标移回三维视口，按小键盘", kbd: ["7"], after: "切到顶视（也可点视口坐标轴的 Z 正端）。" },
      { before: "看清楚每件静物在台面上的平面排布后，点「检查这一步」。" },
    ],
    thumbnail: "01-4.jpg",
    thumbTag: "顶视示范",
    scored: true,
  },

  // ---------- 02 构图 ----------
  "composition-00-place:composition-00-place": {
    title: "摆好一组静物",
    brief: "在木沿内摆出一方一圆，从正面能看见两者之间的一道空隙。",
    walkthrough: [
      { before: "物体模式按", kbd: ["Shift + A"], after: "选「网格 → 立方体」；按 N 打开右侧栏，尺寸填 0.25/0.25/0.25，位置填 X=-0.16、Y=0、Z=0.125。" },
      { before: "再按", kbd: ["Shift + A"], after: "选「网格 → 经纬球」，右侧栏尺寸填 0.2/0.2/0.2，位置填 X=0.09、Y=-0.06、Z=0.1 后点检查。" },
    ],
    thumbnail: "02-1.jpg",
    thumbTag: "摆盘示范",
    scored: true,
  },
  "composition-01-how-big:composition-01-how-big": {
    title: "调主体大小",
    brief: "只改相机焦距，让静物占满约四成画面且四周留白。",
    walkthrough: [
      { before: "大纲点选「主相机」，把鼠标移回中间的三维视口。若未见相机画框，按小键盘", kbd: ["0"], after: "进相机视角。" },
      { before: "点右下角绿色相机图标「数据」，把「镜头 → 焦距」填为 75 毫米。方盒和石膏球要完整入框，合占画面约四成，四边都留白，再点检查。" },
    ],
    thumbnail: "02-2.jpg",
    demoCaption: "均衡取景 · 75 mm",
    thumbTag: "大小示范",
    scored: true,
  },
  "composition-02-where:composition-02-where": {
    title: "调整主体位置",
    brief: "只转相机方向，把静物放到画框居中、上下留白匀称的位置。",
    walkthrough: [
      { before: "大纲点选「主相机」，把鼠标移回中间的三维视口。若未见相机画框，按小键盘", kbd: ["0"], after: "进入相机画框。" },
      { before: "鼠标移回视口，按", kbd: ["N"], after: "在「条目 → 变换」把旋转设为 X=75.5°、Y=0°、Z=2.4°，看静物是否居中。" },
      { before: "看方盒左缘与球体右缘离画框的距离，两边大致相等；盒顶与球底也留出相近的空白，再点检查。" },
    ],
    thumbnail: "02-3.jpg",
    thumbTag: "位置示范",
    scored: true,
  },

  // ---------- 03 透视 ----------
  "perspective-00-box:add": {
    title: "新建立方体",
    brief: "添加立方体并改成长方盒的尺寸。",
    walkthrough: [
      { before: "若承接了自己的构图，点选原来的方体。空台面则在物体模式按", kbd: ["Shift + A"], after: "选「网格 → 立方体」。" },
      { before: "按", kbd: ["N"], after: "打开右侧栏「条目」，在「尺寸」（不要改缩放）填 X=0.24、Y=0.16、Z=0.14。" },
    ],
    thumbnail: "03-1.jpg",
    demoCaption: "尺寸 24 × 16 × 14 cm",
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
    thumbnail: "03-2.jpg",
    demoCaption: "盒底贴台 · Z = 0.07 m",
    thumbTag: "贴台示范",
    scored: true,
  },
  "perspective-01-face:perspective-01-face": {
    title: "确认一点透视正对相机",
    brief: "确认方盒正面与相机平行（旋转 Z 为 0°），观察纵深边向视平线上的消失点收拢。",
    walkthrough: [
      { before: "选中方盒，按", kbd: ["N"], after: "打开右侧栏「条目 → 变换」。找到「旋转」的 Z 值，偏斜时直接填 0°。" },
      { before: "沿屋顶左右两条退深棱从前向后看，想象把它们延长，找出视平线上共同的消失点。确认正对模型后点「检查这一步」。" },
    ],
    thumbnail: "03-3.jpg",
    demoCaption: "两条线交于同一消失点",
    thumbTag: "一点透视",
    scored: true,
  },
  "perspective-02-corner:perspective-02-corner": {
    title: "转到两点透视",
    brief: "把方盒转约 45°，看见相邻两个面分别向左右消失点收敛。",
    walkthrough: [
      { before: "选中立方体，按", kbd: ["N"], after: "在右侧栏「旋转 Z」填入 35°～55°（如 45°）。" },
      { before: "看离你最近的竖棱：它把两个立面分开。沿两侧窗带各追一次，左面收向左、右面收向右，再点「检查这一步」。" },
    ],
    thumbnail: "03-4.jpg",
    demoCaption: "转角 45°",
    thumbTag: "转角示范",
    scored: true,
  },
  "perspective-03-pitch:perspective-03-pitch": {
    title: "抬高或压低视线",
    brief: "让主相机俯拍或仰拍超过 15°，观察竖直棱边收拢。",
    walkthrough: [
      { before: "先在右上角大纲视图点选「主相机」，再把鼠标移回 3D 视口按", kbd: ["N"], after: "打开右侧栏「条目 → 变换」。" },
      { before: "把「旋转 X」填为 65°。若还在用户视角，鼠标移到视口按小键盘", kbd: ["0"], after: "进入相机画框。沿窗带间的一根竖棱向下追，看棱线如何收拢，再点检查。" },
    ],
    thumbnail: "03-5.jpg",
    demoCaption: "俯拍 · 竖棱向下收拢",
    thumbTag: "俯仰示范",
    scored: true,
  },
  "perspective-04-ortho:perspective-04-ortho": {
    title: "切到正交视图对照",
    brief: "把 3D 视口切到正交模式，观察平行边不再向消失点收拢。",
    walkthrough: [
      { before: "鼠标移回三维视口，看左上角。若显示「摄像机透视」，先按小键盘 0 退出相机画框。若显示「用户透视」，按小键盘", kbd: ["5"], after: "切换视图。" },
      { before: "确认左上角显示「用户正交」后，点击右下角「检查这一步」。" },
    ],
    thumbnail: "03-6.jpg",
    demoCaption: "用户正交 · 对边平行",
    thumbTag: "正交对照",
    scored: true,
  },

  // ---------- 04 结构 ----------
  "structure-01-lamp-frame:structure-01-lamp-frame": {
    title: "搭出完整台灯",
    brief: "搭好底座、灯杆和灯罩。点本步小图看剖面，杆顶伸进灯罩 3 厘米。",
    walkthrough: [
      { before: "鼠标移回三维视口，按", kbd: ["Shift + A"], after: "选网格中的立方体作底座。按 N 展开侧栏，尺寸填 0.14/0.14/0.03，位置填 0/-0.12/0.015（三栏依次为 X/Y/Z）。" },
      { before: "移回视口，同法加柱体作灯杆：尺寸 0.03/0.03/0.20，位置 0/-0.12/0.13。再加锥体作灯罩：尺寸 0.16/0.16/0.10，位置 0/-0.12/0.25。" },
      { before: "在视口先点灯杆，按住", kbd: ["Shift"], after: "加选灯罩、底座。最后点底座，让它成为活动物体。" },
      { before: "按", kbd: ["Ctrl + P"], after: "选「物体 (保持变换)」。按 G 移动底座，确认三件一起动，按 Esc 归位后检查。" },
    ],
    thumbnail: "04-1.jpg",
    demoCaption: "灯杆从下方伸进灯罩 3 厘米",
    thumbTag: "套接剖面",
    scored: true,
  },
  "structure-02-jar:structure-02-jar": {
    title: "在台面右侧做陶罐",
    brief: "机检罐形、尺寸和平滑着色。点本步小图自查罐口的厚边与凹入。",
    walkthrough: [
      { before: "鼠标移回三维视口，Shift+A 加网格中的柱体。N 侧栏尺寸填 0.15/0.15/0.20，位置填 0.24/-0.04/0.10。移回视口按 Ctrl+A 选「缩放」。" },
      { before: "Tab 进编辑模式，主键盘 2 选边。鼠标停在竖边，按", kbd: ["Ctrl + R"], after: "向上滚两格到三圈，左键确认、右键保留等距。" },
      { before: "Alt+左键点中段横边选整圈，按 S 输入 1.15、回车。按主键盘 3 选面，从斜上方点顶面，按 S 输入 0.65、回车。" },
      { before: "保持顶面选中，I 输入 0.01、回车留口沿；E 输入 -0.02、回车压低内底。Tab 回物体模式，右键选「平滑着色」后检查。" },
    ],
    thumbnail: "04-2.jpg",
    demoCaption: "罐口向内压低，留出一圈厚边",
    thumbTag: "收口与厚边",
    scored: true,
  },
  "structure-03-book:structure-03-book": {
    title: "在台面左侧做一本书",
    brief: "机检三轴尺寸与有无倒角。点本步小图，自查沿 Y 的书脊上是否出现一道窄亮边。",
    walkthrough: [
      { before: "鼠标移回三维视口，按", kbd: ["Shift + A"], after: "加「网格 → 立方体」。N 侧栏尺寸填 0.16/0.22/0.03，位置填 -0.24/0.04/0.015。移回视口按 Ctrl+A 选「缩放」。" },
      { before: "按", kbd: ["Tab"], after: "进编辑模式，按主键盘 2 选边、Alt+A 取消全选。从上往下看，点顶面左侧沿 Y 的长边（连接前后两端），只让这一条变橙。" },
      { before: "按", kbd: ["Ctrl + B"], after: "后输入 0.006、回车，长边上应多出一道窄面。按 Tab 回物体模式后检查。" },
    ],
    thumbnail: "04-3.jpg",
    demoCaption: "书脊倒角 · 沿 Y 方向留一道窄亮边",
    thumbTag: "书脊窄亮边",
    scored: true,
  },
  "structure-04-bull:structure-04-bull": {
    title: "用基本体概括参考花瓶",
    brief: "在台面右侧的对照位，用球概括瓶腹、用柱概括瓶颈。机检 1～3 个基本体及整体外框。",
    walkthrough: [
      { before: "在右上角大纲视图点「参考花瓶」旁的眼睛藏起它。鼠标移回三维视口，按", kbd: ["Shift + A"], after: "在「网格」里选「经纬球」做瓶身。" },
      { before: "按 N，展开「条目 → 变换」。球的尺寸 X/Y/Z 填 0.14/0.14/0.15，位置填 0.44/0.14/0.075，让球腹贴台。" },
      { before: "移回视口，Shift+A 加柱体。尺寸填 0.062/0.062/0.06，位置填 0.44/0.14/0.17。" },
      { before: "恢复「参考花瓶」旁的眼睛。回视口按小键盘 1（或点视口坐标轴的 −Y 端）切到前视。比较左侧球柱与右侧花瓶，再检查。" },
    ],
    thumbnail: "04-4.jpg",
    demoCaption: "左侧用球和柱概括右侧花瓶",
    thumbTag: "瓶身与瓶颈",
    scored: true,
  },

  // ---------- 05 光影 ----------
  "light-01-shadow-tile:light-01-shadow-tile": {
    title: "移动主光看投影",
    brief: "让影子盖住红格，影尖停在黄线附近。",
    walkthrough: [
      { before: "选中主光，按", kbd: ["G"], after: "再按 X 或 Y，移动主光。" },
      { before: "看方体脚边的影子。沿 Y 轴把灯移到方体后方，再微调，直到影子盖住红格、影尖靠近黄线。" },
    ],
    thumbnail: "05-1.jpg",
    demoCaption: "方体投影盖住红格，影尖靠近黄线",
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
    thumbnail: "05-2.jpg",
    demoCaption: "看顶面与两侧的三个明度",
    thumbTag: "受光示范",
    scored: true,
  },
  "light-04-three-planes:mark-planes": {
    title: "在画面上标出四处",
    brief: "依次点出亮面、灰面、暗面和投影。",
    walkthrough: [
      { before: "跳到本步时，选「主光」按 N，位置填 X=0.45、Y=-0.45、Z=0.55。看到顶面、两侧和桌面投影后点「重新读取画面」。" },
      { before: "在新图上用", kbd: ["鼠标左键"], after: "依次点三块方体面的内部（亮面、灰面、暗面）和台面的投影。点错可撤销。" },
    ],
    thumbnail: "05-3.jpg",
    demoCaption: "图例：● 亮面 · ◆ 灰面 · □ 暗面 · △ 投影（按图例从左到右依次标注）",
    thumbTag: "三大面与投影",
    scored: true,
    annotate: true,
  },
  "light-04-kinds:light-04-kinds": {
    title: "对比点光和面光",
    brief: "保持机位和灯位，看同一条影边从硬变软。两次检查分别记录点光和面光。",
    walkthrough: [
      { before: "若看不到相机框，按", kbd: ["小键盘 0"], after: "进入相机视角。在大纲选「主光」→ 绿色灯泡「数据」→「点光」，半径填 0.005 米、功率 40 瓦。看到清晰影边后点「检查这一步」。" },
      { before: "留在这道题，将主光切为「面光」，尺寸填 0.35 米。看同一条影边变宽、变软，再点「检查这一步」。" },
    ],
    thumbnail: "05-4.jpg",
    demoCaption: "点光 · 硬影 / 面光 · 软影（同一机位与灯位，观察投影边缘）",
    thumbTag: "灯型示范",
    scored: true,
  },
  "light-06-real-source:light-06-real-source": {
    title: "模拟真实光源",
    brief: "用一盏略偏蓝的面光模拟侧上方窗光。",
    walkthrough: [
      { before: "选中「主光」后按", kbd: ["N"], after: "在「条目 → 变换」填位置 X=-0.55、Y=-0.45、Z=0.45，旋转 X=62°、Y=0°、Z=-24°。" },
      { before: "点右下角绿色灯泡「数据」，选「面光」，功率填 40 瓦。点「颜色」色块，选 RGB，填 R=0.90、G=0.95、B=1.00。" },
      { before: "若未见相机画框，按小键盘 0。看方体朝窗的一侧受光、背窗的一侧变暗，点检查留图。" },
    ],
    thumbnail: "05-5.jpg",
    demoCaption: "侧窗面光 40 W · 比较迎窗面与背窗面",
    thumbTag: "窗光示范",
    scored: true,
  },
  "light-07-contrast:light-07-contrast": {
    title: "调主辅光对比",
    brief: "这一步独立开练，主光预设 40 瓦。把辅光调到 15～25 瓦，观察暗部层次。",
    walkthrough: [
      { before: "用", kbd: ["鼠标左键"], after: "在大纲点选「辅光」，点右下角属性栏绿色灯泡图标「数据」。" },
      { before: "若未见相机画框，按小键盘 0。先试 5 瓦看暗面，再把「功率」改到 15～25 瓦（例如 20 瓦）。看暗部反光回来多少，再点检查。" },
    ],
    thumbnail: "05-6.jpg",
    demoCaption: "主光固定 40 W，比较辅光 5 W / 20 W 时的暗面层次",
    thumbTag: "对比示范",
    scored: true,
  },

  // ---------- 06 材质 ----------
  "material-01-value:material-01-value": {
    title: "把底色调深（固有色）",
    brief: "前三步用同一机位和灯光。这一步让浅色陶罐变深，比较罐身和背后的灰纸。",
    walkthrough: [
      { before: "在视口或大纲用", kbd: ["鼠标左键"], after: "选中「陶罐」，点右下角属性栏红色棋盘球图标「材质」。" },
      { before: "点「基础色」色块，选 HSV 模式，明度 V（线性 RGB 最大分量）填 0.30。对照原来浅色的罐子再检查。" },
    ],
    thumbnail: "06-1.jpg",
    demoCaption: "原色 0.76 / 调深 0.30",
    thumbTag: "深浅示范",
    scored: true,
  },
  "material-02-roughness:material-02-roughness": {
    title: "调糙度看高光",
    brief: "这一步从光滑陶罐开始，固定颜色和金属度，只对比糙度（表面粗糙程度）。",
    walkthrough: [
      { before: "用", kbd: ["鼠标左键"], after: "选中「陶罐」，点右下角属性栏红色棋盘球图标「材质 → 表面」。" },
      { before: "先看罐肩上清晰的小亮斑，再把「糙度」从 0.15 改为 0.75。亮斑散开、边缘变淡后点检查。" },
    ],
    thumbnail: "06-2.jpg",
    demoCaption: "糙度 0.15 / 糙度 0.75",
    thumbTag: "粗糙示范",
    scored: true,
  },
  "material-03-metal:material-03-metal": {
    title: "调高金属度",
    brief: "这一步从非金属陶罐开始，固定颜色和糙度，只对比金属度。",
    walkthrough: [
      { before: "用", kbd: ["鼠标左键"], after: "选中「陶罐」，点右下角属性栏红色棋盘球图标「材质 → 表面」。" },
      { before: "先看罐肩的亮斑，再把「金属度」从 0 改为 1，看罐肩和罐腹交界处映出的明暗带，然后检查。" },
    ],
    thumbnail: "06-3.jpg",
    demoCaption: "金属度 0 / 金属度 1",
    thumbTag: "金属示范",
    scored: true,
  },
  "material-04-glass:material-04-glass": {
    title: "提高玻璃杯的透射",
    brief: "盯住杯后灰纸的斜边，看看它经过厚杯壁时向哪边偏。",
    walkthrough: [
      { before: "在视口或大纲用", kbd: ["鼠标左键"], after: "选中「玻璃杯」，点右下角红色棋盘球「材质 → 表面 → 透射」。" },
      { before: "把「权重」从 0 调到 1。按 Z 选「渲染」，沿杯外的纸边往杯里看，找到折弯错开的地方，再检查。" },
    ],
    thumbnail: "06-4.jpg",
    thumbTag: "玻璃示范",
    scored: true,
  },
  "material-05-assign:material-05-assign": {
    title: "给三件静物分别配材质",
    brief: "分别做出陶罐的哑光、金属球的反光和玻璃杯的透光。",
    walkthrough: [
      { before: "选「陶罐」，在材质属性设糙度 0.70、金属度 0、透射权重 0。" },
      { before: "选「金属球」，点红色棋盘球「材质」里的", kbd: ["新建"], after: "按钮。填金属度 1、糙度 0.25、透射权重 0。" },
      { before: "另选「玻璃杯」，在它的材质填金属度 0、糙度 0.10，在「透射」里填权重 1。看三种质感后检查。" },
    ],
    thumbnail: "06-5.jpg",
    thumbTag: "配材质示范",
    scored: true,
  },

  // ---------- 07 空间 ----------
  "space-01-layers:space-01-layers": {
    title: "摆出前、中、后三层",
    brief: "默认是前景书、中景陶罐、后景花瓶。旧作沿用你的物体；在大纲视图按本页列出的名称选择。",
    walkthrough: [
      { before: "在大纲视图选前景，把鼠标移回三维视口，按", kbd: ["N"], after: "展开「条目 → 变换」，把「位置」Y 改为 -0.22 m。选中景，把位置 Y 设为 0。" },
      { before: "选后景，位置 Y 设为 0.22 m。把鼠标移回三维视口，按小键盘 0 看取景，再点「检查这一步」。" },
    ],
    thumbnail: "07-1.jpg",
    thumbTag: "三层空间",
    scored: true,
  },
  "space-02-overlap:space-02-overlap": {
    title: "调前景与中景的遮挡",
    brief: "选择「分开」或「轻挡中景」。在「我要保留的画面」选择摆法，沿书脊看罐腹被遮住多少。",
    walkthrough: [
      { before: "把鼠标移回三维视口，按小键盘", kbd: ["0"], after: "进摄像机视角。选前景，鼠标移回三维视口，按 N，看「条目 → 变换 → 位置」X。" },
      { before: "分开可填 X=-0.22 m；轻挡可填 -0.07 m。用自己的静物时微调 X，让前景只挡中景下部一角，保留完整上沿。确认下拉框所选摆法，再检查。" },
    ],
    thumbnail: "07-2.jpg",
    apartThumbnail: "07-2-apart.jpg",
    thumbTag: "遮挡示范",
    scored: true,
  },
  "space-03-depth-of-field:space-03-depth-of-field": {
    title: "开启景深对焦中景",
    brief: "同一光圈下，比较前景书脊与中景罐口哪条边清楚。旧作可比较方体棱与球轮廓。",
    walkthrough: [
      { before: "把鼠标移回三维视口，先按小键盘", kbd: ["0"], after: "进入摄像机视角（已在框内可略过）。按 Z，选择「渲染」。" },
      { before: "在大纲点「主相机」，点绿色摄像机图标。勾选并展开「景深」，将「光圈」数值设为 2.8。" },
      { before: "点「聚焦到物体」旁的吸管，再点大纲里的前景。看书脊后，用吸管换成中景，观察罐口，保留中景再检查。" },
    ],
    thumbnail: "07-3.jpg",
    demoCaption: "F/2.8 · 对焦书 / 对焦罐",
    thumbTag: "景深示范",
    scored: true,
  },
  "space-04-mark-layers:space-04-mark-layers": {
    title: "在画面上标出三层",
    brief: "先确保右侧已有实机画面，再用鼠标左键依次点出前景、中景和后景。",
    walkthrough: [
      { before: "把鼠标移回三维视口，按小键盘 0 进入摄像机框。若已在框内，直接点「重新读取画面」。" },
      { before: "用", kbd: ["鼠标左键"], after: "在新图上依次点可见的书封、罐腹、瓶肩。旧作点对应前、中、后景物体内部，避开桌面和后墙，再检查。" },
    ],
    thumbnail: "07-4.jpg",
    demoCaption: "图例：● 前景·书 · ◆ 中景·罐 · △ 后景·瓶",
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
      { before: "点打印机图标「输出属性 → 格式」。横幅填 X=1920、Y=1080，竖幅填 X=1080、Y=1920。" },
      { before: "摆好取景，回视口按", kbd: ["Ctrl + Alt + 小键盘 0"], after: "对齐主相机。三件静物四边各留至少 3% 空隙，再点检查。" },
      { before: "回 Blender 视口按", kbd: ["F12"], after: "渲染。在渲染窗口选「图像 → 另存为」，格式选 PNG 并保存。" },
      { before: "回主窗口，选「文件 → 保存副本」，把 .blend 存到 PNG 所在文件夹，然后回网页进入 08。" },
    ],
    thumbnail: "07-5.jpg",
    demoCaption: "横幅成图 · 16:9",
    thumbTag: "成图示范",
    scored: true,
  },
  "creation-01:theme": {
    title: "给这组静物取个题目",
    brief: "选题后，检查三件静物是否在台面工作区内且启用渲染。抬高、侧倾和还原都是自由试摆。",
    walkthrough: [
      { before: "在下方选主题或自拟题目。保留三件静物即可检查。想比较轮廓，可接着尝试下面两步。" },
      { before: "按本页名称在大纲选中景，把鼠标移回三维视口，按", kbd: creationPoseKeys.lift, after: "抬高 4 厘米，给侧倾留出空间。" },
      { before: "再按", kbd: creationPoseKeys.tilt, after: "绕 Y 轴侧倾 15°，比较轮廓。想保留悬浮姿态可撤回侧倾。若沿用的物体穿桌或出界，用 Ctrl+Z 逐次撤回到台内再检查。" },
    ],
    thumbnail: "08-1.jpg", thumbTag: "姿态对照", scored: true,
    demoCaption: "上：原始姿态。下：抬高 4 cm、侧倾 15°",
  },
  "creation-01:compose": {
    title: "摆三件静物，留出画边",
    brief: "把前、中、后三件静物摆开，使它们的轮廓都留在相机框内。",
    walkthrough: [
      { before: "按本页名称在大纲选前景，把鼠标移回三维视口，按", kbd: ["G", "Y", "−0.12", "回车"], after: "向前移 12 厘米。选后景，把鼠标移回三维视口，按 G、Y、0.12、回车向后移。沿 X 微调，使三件轮廓错开。" },
      { before: "把鼠标移回三维视口，按小键盘 0（或「视图 → 摄像机 → 活动摄像机」）。看主角的轮廓有没有被挡死，至少留出约一指宽的四边。" },
      { before: "如有出框，在大纲选「取景相机」，点绿色相机图标，把焦距逐渐调小。输出属性可选横幅 960×540 或竖幅 540×960。" },
    ],
    thumbnail: "08-2.jpg", thumbTag: "取景留白", scored: true,
    demoCaption: "取景留白 · 16:9",
  },
  "creation-01:contrast": {
    title: "让光线和表面有对比",
    brief: "调一强一弱的两盏灯，给两件静物做出宽软和细亮的高光。",
    walkthrough: [
      { before: "在大纲分别选「主光」「辅光」。在绿色灯泡图标的「功率」里分别填 60 W 和 30 W。把鼠标移回三维视口，按", kbd: ["Z"], after: "选「渲染」，看暗面是否仍有层次。" },
      { before: "按本页名称在大纲选前景，打开红色棋盘球「材质属性 → 表面」，把糙度设为 0.20。再选中景，把它的糙度设为 0.75。" },
      { before: "若未见相机框，按小键盘 0。互换糙度，看哪件的亮斑变宽。保留喜欢的一版，点检查。要对照，可在互换前后各写一句观察、各检查一次。" },
    ],
    thumbnail: "08-3.jpg", thumbTag: "两种表面", scored: true,
    demoCaption: "上：苹果糙度 0.20、陶罐糙度 0.75。下：苹果 0.75、陶罐 0.20",
  },
  "creation-01:submit": {
    title: "为作品落款",
    brief: "写一句你的调整依据，将成图和能继续编辑的创作文件一起交进画册。",
    walkthrough: [
      { before: "想先看成图时，把鼠标移回三维视口，按", kbd: ["F12"], after: "渲染预览，按 F11 返回。看主角是否突出，确认三件静物都在画内。" },
      { before: "用一句话记下改了什么、画面怎样变化。点「渲染并提交作品」，等待成图和创作文件保存。随后在「我的画册」里查看并下载。" },
    ],
    thumbnail: "08-4.jpg", thumbTag: "结业成图", scored: true,
    demoCaption: "结业习作 · 静物",
  },
};

/** 按练习顺序取出操作卡。课程回归逐项检查清单与文案是否配齐。 */
export function unifiedDoSteps(unitId: string): DoStep[] {
  return plansForUnit(unitId).flatMap((plan) => {
    const stepIds = plan.stepIds ?? [plan.lessonId];
    return stepIds.map((stepId) => {
      const key = `${plan.lessonId}:${stepId}`;
      const copy = COPY[key];
      if (!copy) throw new Error(`缺少正式练习操作卡 ${key}`);
      return { unit: plan.unit, lessonId: plan.lessonId, stepId, ...copy };
    });
  });
}
