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

const COPY: Record<string, Copy> = {
  // ---------- 01 走进画室 ----------
  "studio-02-identify:select": {
    title: "点选一件静物并核对名称",
    brief: "点一件静物，找出它在大纲视图里的名字。",
    walkthrough: [
      { before: "在台上找一件静物，用", kbd: ["鼠标左键"], after: "点它。方体、球体、圆柱、圆锥都可以。" },
      { before: "看大纲视图（右上角那一列）。读出亮起的名字，对得上就回网页点「检查这一步」。" },
    ],
    thumbnail: "01-1.jpg",
    demoCaption: "点选球体",
    thumbTag: "点选示范",
    scored: true,
  },
  "studio-02-identify:front": {
    title: "切到前视图",
    brief: "从正面看球，记住球和方体之间的空隙。",
    walkthrough: [
      { before: "鼠标放到显示静物的区域（三维视口），按", kbd: ["小键盘 1"], after: "看正面。没有小键盘，就点视口右上角坐标轴的 −Y 端。" },
      { before: "找到球顶，沿右边的弧线往下看。球和方体之间还能看到背景吗？看清后点检查。" },
    ],
    thumbnail: "01-2.jpg",
    thumbTag: "正前示范",
    scored: true,
  },
  "studio-02-identify:side": {
    title: "切到侧视图并关闭右墙",
    brief: "把挡在眼前的右墙藏起来，从右边再看一次球和方体。",
    walkthrough: [
      { before: "鼠标放在视口，按", kbd: ["小键盘 3"], after: "看右侧。也可以点坐标轴的 X 正端。" },
      { before: "在大纲视图找到「右墙」，点名字右边的小眼睛。墙和画板消失后，从球顶沿右边的弧线看下来。球边和方体边在哪里碰到？看清后检查。" },
    ],
    thumbnail: "01-3.jpg",
    thumbTag: "关墙看侧视",
    scored: true,
  },
  "studio-02-identify:top": {
    title: "切到顶视图",
    brief: "从上往下看，找出台面上最靠前和最靠后的静物。",
    walkthrough: [
      { before: "鼠标放在视口，按", kbd: ["小键盘 7"], after: "看台面正上方。也可以点坐标轴的 Z 正端。" },
      { before: "从画面下方向上看，依次找出每件静物。记住谁在前、谁在后，再点检查。" },
    ],
    thumbnail: "01-4.jpg",
    thumbTag: "顶视示范",
    scored: true,
  },

  // ---------- 02 构图 ----------
  "composition-00-place:composition-00-place": {
    title: "摆好一组静物",
    brief: "在木沿里摆一个方盒和一个球，让它们之间露出一条空隙。",
    walkthrough: [
      { before: "在物体模式下，鼠标放在视口，按", kbd: ["Shift + A"], after: "选「网格 → 立方体」。按 N 打开「条目 → 变换」。" },
      { before: "方盒的「尺寸」X、Y、Z 都填 0.25。「位置」X 填 -0.16、Y 填 0、Z 填 0.125。" },
      { before: "鼠标回到视口，按 Shift + A 选「网格 → 经纬球」。尺寸三栏都填 0.2。位置 X 填 0.09、Y 填 -0.06、Z 填 0.1。看两件都落在台上，再检查。" },
    ],
    thumbnail: "02-1.jpg",
    thumbTag: "摆盘示范",
    scored: true,
  },
  "composition-01-how-big:composition-01-how-big": {
    title: "调主体大小",
    brief: "调整镜头，让方盒和球占画面约四成，四边都留白。",
    walkthrough: [
      { before: "在大纲视图点「主相机」，把鼠标移回三维视口。若未见相机画框，按", kbd: ["小键盘 0"], after: "看相机拍到的画面。" },
      { before: "点右下角的绿色相机图标，在「镜头」里把「焦距」填为 75 毫米。看方盒和球都完整入框，四边有空白，再点检查。" },
    ],
    thumbnail: "02-2.jpg",
    demoCaption: "均衡取景 · 75 mm",
    thumbTag: "大小示范",
    scored: true,
  },
  "composition-02-where:composition-02-where": {
    title: "调整主体位置",
    brief: "把方盒和球当作一组，让这组静物落在画框正中间。",
    walkthrough: [
      { before: "在大纲视图点「主相机」，把鼠标移回三维视口。若未见相机画框，按", kbd: ["小键盘 0"], after: "看取景。" },
      { before: "按 N 打开侧栏，点「条目」，找到「变换」里的「旋转」。X 填 75.5°、Y 填 0°、Z 填 2.4°。" },
      { before: "比较方盒左边和球右边的空白，再比盒顶和球底的空白。左右、上下都差不多宽，就点检查。" },
    ],
    thumbnail: "02-3.jpg",
    thumbTag: "位置示范",
    scored: true,
  },

  // ---------- 03 透视 ----------
  "perspective-01-face:perspective-01-face": {
    title: "把建筑方盒转回一点透视",
    brief: "建筑方盒略微偏斜。把它转正，再看屋顶两条向后延伸的边。",
    walkthrough: [
      { before: "开场已选中「建筑方盒」。鼠标放在视口，按", kbd: ["N"], after: "打开侧栏。没看到「条目」时，先左键点一下建筑方盒。" },
      { before: "在「条目 → 变换」把「旋转」Z 改为 0°，让方盒正对相机。沿屋顶两条往后延伸的边看，它们朝视平线上的同一个消失点收拢。看清后点检查。" },
    ],
    thumbnail: "03-1.jpg",
    demoCaption: "建筑方盒正对相机 · 两条退深棱汇到一点",
    thumbTag: "一点透视",
    scored: true,
  },
  "perspective-02-corner:perspective-02-corner": {
    title: "转到两点透视",
    brief: "转动方盒，让一个墙角朝向你，再看两边的窗户。",
    walkthrough: [
      { before: "左键点「建筑方盒」。鼠标放在视口，侧栏还没打开就按", kbd: ["N"], after: "。在「条目 → 变换」里，把「旋转」Z 填为 45°。" },
      { before: "沿左侧一排窗往远处看，再沿右侧一排窗看。两排窗朝两个不同方向伸远了，再点检查。" },
    ],
    thumbnail: "03-2.jpg",
    demoCaption: "建筑方盒转 45° · 两组水平棱分向左右",
    thumbTag: "转角示范",
    scored: true,
  },
  "perspective-03-pitch:perspective-03-pitch": {
    title: "抬高或压低视线",
    brief: "让相机低头看屋顶，看看墙角的竖边往哪边靠拢。",
    walkthrough: [
      { before: "在大纲视图点「主相机」。鼠标放回视口，侧栏还没打开就按", kbd: ["N"], after: "。在「条目 → 变换」中把「旋转」X 填为 65°。" },
      { before: "如果左上角写着「用户透视」，按小键盘 0 从相机看。沿两条墙角从上往下看，它们越往下越靠近，再点检查。" },
    ],
    thumbnail: "03-3.jpg",
    demoCaption: "俯看建筑方盒 · 两条竖棱向下收拢",
    thumbTag: "俯仰示范",
    scored: true,
  },
  "perspective-04-ortho:perspective-04-ortho": {
    title: "切到正交视图对照",
    brief: "绕方盒看一圈，再比较正交视图里同一面墙的上下边。",
    walkthrough: [
      { before: "鼠标放在视口。左上角若写「摄像机透视」，先按小键盘 0 退出。若写「用户透视」，按", kbd: ["小键盘 5"], after: "，直到看到「用户正交」。" },
      { before: "这一步已藏起右墙。想看回墙面，按 N 打开侧栏，在「课堂」点「显示右墙」。再点「隐藏右墙」，就能从右边看方盒。" },
      { before: "按住鼠标中键拖动，看到方盒的侧面就松手。沿同一面墙的上下两条边看，两边一直平行，再点检查。" },
    ],
    thumbnail: "03-4.jpg",
    demoCaption: "用户正交下的方盒模型 · 同向棱边平行",
    thumbTag: "正交对照",
    scored: true,
  },

  // ---------- 04 结构 ----------
  "structure-01-lamp-frame:structure-01-lamp-frame": {
    title: "搭出完整台灯",
    brief: "用方块、圆柱和圆锥搭台灯。灯杆要伸进灯罩 3 厘米。",
    walkthrough: [
      { before: "在视口按", kbd: ["Shift + A"], after: "选「网格 → 立方体」做底座。按 N 打开「条目 → 变换」。尺寸 X、Y 都填 0.14，Z 填 0.03。位置 X 填 0、Y 填 -0.12、Z 填 0.015。" },
      { before: "同样从「网格」加柱体做灯杆。尺寸 X、Y 都填 0.03，Z 填 0.20。位置 X 填 0、Y 填 -0.12、Z 填 0.13。" },
      { before: "再加锥体做灯罩。尺寸 X、Y 都填 0.16，Z 填 0.10。位置 X 填 0、Y 填 -0.12、Z 填 0.25。看侧面，杆顶应伸进灯罩。" },
      { before: "先点灯杆，按住 Shift 点灯罩，最后点底座。按 Ctrl + P 选「物体 (保持变换)」。只点底座，按 G 试着拖动，看整盏灯一起走。按 Esc 放回原位，再检查。" },
    ],
    thumbnail: "04-1.jpg",
    demoCaption: "灯杆从下方伸进灯罩 3 厘米",
    thumbTag: "套接剖面",
    scored: true,
  },
  "structure-02-jar:structure-02-jar": {
    title: "在台面右侧做陶罐",
    brief: "把柱体中间撑圆，顶部收小，再给罐口留一圈厚边。",
    walkthrough: [
      { before: "在视口按", kbd: ["Shift + A"], after: "选「网格 → 柱体」。按 N 打开「条目 → 变换」。尺寸 X、Y 都填 0.15，Z 填 0.20。位置 X 填 0.24、Y 填 -0.04、Z 填 0.10。鼠标回到视口，按 Ctrl + A 点「缩放」。" },
      { before: "按 Tab 进编辑模式，按主键盘数字 2 切到选边。鼠标指向一条竖边，按 Ctrl + R。滚轮向上两格，看到三圈横线后点左键，再点右键，让三圈等距。" },
      { before: "按住 Alt，左键点中间那圈的横边。按 S，输入 1.15 并回车，罐肚就鼓起来。按主键盘数字 3 切到选面，从斜上方点顶面。按 S，输入 0.65 并回车，让罐口收小。" },
      { before: "保持顶面选中。按 I，输入 0.01 并回车，留出罐口的厚边。按 E，输入 -0.02 并回车，把中间压低。按 Tab 回物体模式，右键点「平滑着色」，再检查。" },
    ],
    thumbnail: "04-2.jpg",
    demoCaption: "罐口向内压低，留出一圈厚边",
    thumbTag: "收口与厚边",
    scored: true,
  },
  "structure-03-book:structure-03-book": {
    title: "在台面左侧做一本书",
    brief: "把方块压成一本书，再把左边的书脊削出一道窄斜边。",
    walkthrough: [
      { before: "在视口按", kbd: ["Shift + A"], after: "选「网格 → 立方体」。按 N 打开「条目 → 变换」。「尺寸」X 填 0.16、Y 填 0.22、Z 填 0.03。「位置」X 填 -0.24、Y 填 0.04、Z 填 0.015。" },
      { before: "鼠标回到视口。按 Ctrl + A 点「缩放」，避免后面倒角变形。按 Tab 进编辑模式，按主键盘数字 2 切到选边，再按 Alt + A 取消全选。" },
      { before: "按住鼠标中键稍微向左上斜着转一点（同时看清书顶面和左侧面）。左键点书顶面左边那条最长棱，只让这一条亮橙色。" },
      { before: "按 Ctrl + B 稍微拉开一点斜边并左键点一下，在左下角刚弹出的「倒角」框里把「宽度」改成 0.006 回车完成。按 Tab 回物体模式，看左边多出一道窄面，再点检查。" },
    ],
    thumbnail: "04-3.jpg",
    demoCaption: "书本左边的书脊上，多出一道窄亮边",
    thumbTag: "书脊窄亮边",
    scored: true,
  },
  "structure-04-bull:structure-04-bull": {
    title: "用基本体概括参考花瓶",
    brief: "用 2～3 个基本体拼出花瓶。试试用球做瓶身、短柱做瓶颈，再和参考花瓶比比外形。",
    walkthrough: [
      { before: "在大纲视图点「参考花瓶」旁的小眼睛，暂时藏起花瓶。鼠标移到视口，按", kbd: ["Shift + A"], after: "选「网格 → 经纬球」。" },
      { before: "按 N 打开「条目 → 变换」。尺寸 X、Y 都填 0.14，Z 填 0.15。位置 X 填 0.44、Y 填 0.14、Z 填 0.075，让瓶身贴台。" },
      { before: "回到视口，同样从「网格」加柱体。尺寸 X、Y 都填 0.062，Z 填 0.06。位置 X 填 0.44、Y 填 0.14、Z 填 0.17，让瓶颈接在球上。" },
      { before: "再点小眼睛显示「参考花瓶」。回到视口按小键盘 1（也可点坐标轴 −Y 端）。从正面比较两只花瓶的宽窄和高低，再点检查。" },
    ],
    thumbnail: "04-4.jpg",
    demoCaption: "左侧用球和柱概括右侧花瓶",
    thumbTag: "瓶身与瓶颈",
    scored: true,
  },

  // ---------- 05 光影 ----------
  "light-01-shadow-tile:light-01-shadow-tile": {
    title: "移动主光看投影",
    brief: "移动灯，让方块的影子盖住红格，影子尖端靠近黄线。",
    walkthrough: [
      { before: "在大纲视图点「主光」。鼠标回到视口，按", kbd: ["G"], after: "再按 Y。移动鼠标，把灯往方块后面挪，左键定住。" },
      { before: "看影子有没有盖住红格。按 G 再按 X 可左右微调。按 G 再按 Z 上下移主光：升高会缩短影子，降低会拉长影子。影尖靠近黄线时，左键定住并检查。" },
    ],
    thumbnail: "05-1.jpg",
    demoCaption: "方体投影盖住红格，影尖靠近黄线",
    thumbTag: "投影示范",
    scored: true,
  },
  "light-04-three-planes:move-light": {
    title: "把主光移到侧面",
    brief: "从侧上方照方块，让三个面一个亮、一个灰、一个暗。",
    walkthrough: [
      { before: "在大纲视图点「主光」。鼠标回到视口，按", kbd: ["N"], after: "打开「条目 → 变换」。在「位置」里，X 填 0.45、Y 填 -0.45、Z 填 0.55。" },
      { before: "保持主光亮着。看看方块顶面和左右两侧，能分出亮、灰、暗三个面时，点「检查这一步」。" },
    ],
    thumbnail: "05-2.jpg",
    demoCaption: "看顶面与两侧的三个明度",
    thumbTag: "受光示范",
    scored: true,
  },
  "light-04-three-planes:mark-planes": {
    title: "在画面上标出四处",
    brief: "在网页的画面上，指出方块的三个面和桌上的影子。",
    walkthrough: [
      { before: "如果直接从这步开始，先在大纲视图选「主光」。回视口按", kbd: ["N"], after: "，在「条目 → 变换」的「位置」里，X 填 0.45、Y 填 -0.45、Z 填 0.55。" },
      { before: "按小键盘 0 看相机画面。回网页点「重新读取画面」，依次点亮面、灰面、暗面和投影。点在色块里面，点错可撤销。" },
    ],
    thumbnail: "05-3.jpg",
    demoCaption: "图例：● 亮面 · ◆ 灰面 · □ 暗面 · △ 投影（按图例从左到右依次标注）",
    thumbTag: "三大面与投影",
    scored: true,
    annotate: true,
  },
  "light-04-kinds:light-04-kinds": {
    title: "对比点光和面光",
    brief: "让相机和灯留在原位。先拍点光的硬影，再拍面光的软影。",
    walkthrough: [
      { before: "鼠标放在视口。如果没看到相机画框，按", kbd: ["小键盘 0"], after: "。在大纲视图点「主光」，点绿色灯泡图标，选「点光」。半径填 0.005 米、功率填 40 瓦。看桌上的影边，再点检查。" },
      { before: "留在本步，把同一盏灯改成「面光」，尺寸填 0.35 米。再看刚才那条影边，边缘变宽、变柔和了，再点一次检查。" },
    ],
    thumbnail: "05-4.jpg",
    demoCaption: "点光 · 硬影 / 面光 · 软影（同一机位与灯位，观察投影边缘）",
    thumbTag: "灯型示范",
    scored: true,
  },
  "light-06-real-source:light-06-real-source": {
    title: "模拟真实光源",
    brief: "从侧上方打来一点偏蓝的窗光，看方块哪一面朝着窗。",
    walkthrough: [
      { before: "在大纲视图点「主光」。回视口按", kbd: ["N"], after: "打开「条目 → 变换」。位置 X 填 -0.55、Y 填 -0.45、Z 填 0.45。旋转 X 填 62°、Y 填 0°、Z 填 -24°。" },
      { before: "点绿色灯泡图标，选「面光」，功率填 40 瓦。点「颜色」色块，选 RGB。R 填 0.90、G 填 0.95、B 填 1.00。" },
      { before: "鼠标放回视口，没看到相机画框就按小键盘 0。找到朝窗的亮面，再看背窗的暗面，点检查。" },
    ],
    thumbnail: "05-5.jpg",
    demoCaption: "侧窗面光 40 W · 比较迎窗面与背窗面",
    thumbTag: "窗光示范",
    scored: true,
  },
  "light-07-contrast:light-07-contrast": {
    title: "调主辅光对比",
    brief: "让主光保持 40 瓦。把辅光从弱调强，看暗面哪里亮了起来。",
    walkthrough: [
      { before: "在大纲视图用", kbd: ["鼠标左键"], after: "点「辅光」，再点右下的绿色灯泡图标，把「功率」填为 5 瓦。" },
      { before: "鼠标回到视口，没看到相机框就按小键盘 0。记住方块暗面的亮度，再把辅光调到 15～25 瓦，可以先填 20 瓦。看暗面亮了多少，再检查。" },
    ],
    thumbnail: "05-6.jpg",
    demoCaption: "主光固定 40 W，比较辅光 5 W / 20 W 时的暗面层次",
    thumbTag: "对比示范",
    scored: true,
  },

  // ---------- 06 材质 ----------
  "material-01-value:material-01-value": {
    title: "把底色调深（固有色）",
    brief: "只改陶罐的底色。看同一盏灯下，浅色罐子怎样变深。",
    walkthrough: [
      { before: "用", kbd: ["鼠标左键"], after: "点「陶罐」。点右下角红色棋盘球图标「材质」，在「表面」里点「基础色」旁的色块。" },
      { before: "在弹出的色盘选 HSV，找到「明度」V，填 0.30。点色盘外关掉它。看罐身比刚才深了多少，再点检查。" },
    ],
    thumbnail: "06-1.jpg",
    demoCaption: "原色 0.76 / 调深 0.30",
    thumbTag: "深浅示范",
    scored: true,
  },
  "material-02-roughness:material-02-roughness": {
    title: "调糙度看高光",
    brief: "把罐子表面从光滑调到粗糙，看罐肩的小亮斑怎样散开。",
    walkthrough: [
      { before: "用", kbd: ["鼠标左键"], after: "点「陶罐」，点右下角红色棋盘球「材质」，展开「表面」。找到「糙度」，先看数值为 0.15 时罐肩的亮斑。" },
      { before: "只把「糙度」填为 0.75。再看原来那块亮斑，边缘变淡、铺得更开了，再点检查。" },
    ],
    thumbnail: "06-2.jpg",
    demoCaption: "糙度 0.15 / 糙度 0.75",
    thumbTag: "粗糙示范",
    scored: true,
  },
  "material-03-metal:material-03-metal": {
    title: "调高金属度",
    brief: "让同一只罐子从陶面变成金属面，看看它映出了哪些明暗。",
    walkthrough: [
      { before: "用", kbd: ["鼠标左键"], after: "点「陶罐」。点右下角红色棋盘球「材质」，展开「表面」，找到「金属度」。先看数值为 0 时罐肩的亮斑。" },
      { before: "把「金属度」填为 1，颜色和糙度保持原样。沿罐肩看到罐肚，留意表面映出的亮带和暗带，再检查。" },
    ],
    thumbnail: "06-3.jpg",
    demoCaption: "金属度 0 / 金属度 1",
    thumbTag: "金属示范",
    scored: true,
  },
  "material-04-glass:material-04-glass": {
    title: "提高玻璃杯的透射",
    brief: "让光穿过杯子，比较隔着杯壁看到的灰色和杯子旁的灰色。",
    walkthrough: [
      { before: "用", kbd: ["鼠标左键"], after: "点「玻璃杯」。点右下角红色棋盘球「材质」，展开「表面」，再展开「透射」。" },
      { before: "把「权重」从 0 改为 1。若没看到透光效果，鼠标回到视口按 Z 选「渲染」。从杯子旁的浅灰背板往杯中看，找到杯壁上变弯的明暗交界，再检查。" },
    ],
    thumbnail: "06-4.jpg",
    demoCaption: "玻璃杯 · 对照杯内外的背景明暗",
    thumbTag: "玻璃示范",
    scored: true,
  },
  "material-05-assign:material-05-assign": {
    title: "给三件静物分别配材质",
    brief: "给陶罐做出哑光，让球面反光，让杯壁透光。",
    walkthrough: [
      { before: "用", kbd: ["鼠标左键"], after: "点「陶罐」，打开红色棋盘球「材质」。材质栏为空时先点「新建」。在「表面」把糙度填 0.70、金属度填 0、透射权重填 0。" },
      { before: "再点「金属球」，材质栏为空时先点「新建」。在「表面」把金属度填 1、糙度填 0.25、透射权重填 0。" },
      { before: "最后点「玻璃杯」，材质栏为空时先点「新建」。把金属度填 0、糙度填 0.10、透射权重填 1。看杯壁透出背板，再检查。" },
    ],
    thumbnail: "06-5.jpg",
    demoCaption: "陶罐、金属球与玻璃杯",
    thumbTag: "配材质示范",
    scored: true,
  },

  // ---------- 07 空间 ----------
  "space-01-layers:space-01-layers": {
    title: "摆出前、中、后三层",
    brief: "把书摆在最前面，罐子放中间，花瓶放最后。",
    walkthrough: [
      { before: "按网页列出的名字，在大纲视图点前景那件。鼠标回到视口，按", kbd: ["N"], after: "打开「条目 → 变换」。在「位置」里把 Y 填为 -0.22 米。" },
      { before: "点中景那件，把位置 Y 填为 0。再点后景那件，Y 填为 0.22 米。回视口，若看不到相机框就按小键盘 0。看三件静物从近到远排开，再检查。" },
    ],
    thumbnail: "07-1.jpg",
    thumbTag: "三层空间",
    scored: true,
  },
  "space-02-overlap:space-02-overlap": {
    title: "调前景与中景的遮挡",
    brief: "想让书和罐子分开，还是让书挡住罐子一角？先选你要的画面。",
    walkthrough: [
      { before: "在网页「我要保留的画面」选一种摆法。鼠标回到 Blender 视口，没看到相机框就按", kbd: ["小键盘 0"], after: "。点前景的书，在 N 侧栏打开「条目 → 变换」。" },
      { before: "选「分开」，把书的 X 填 -0.25 米，书和罐之间要有一道空隙。选「轻挡中景」，把 X 填 -0.07 米，微调到书只挡住罐子的下部，罐口仍完整露出。" },
    ],
    thumbnail: "07-2.jpg",
    apartThumbnail: "07-2-apart.jpg",
    thumbTag: "遮挡示范",
    scored: true,
  },
  "space-03-depth-of-field:space-03-depth-of-field": {
    title: "开启景深对焦中景",
    brief: "像用相机拍照一样，先看清书脊，再把清楚的地方换成罐口。",
    walkthrough: [
      { before: "鼠标放回视口。若没看到相机框，按", kbd: ["小键盘 0"], after: "。按 Z，选「渲染」。" },
      { before: "在大纲视图点「主相机」，点绿色相机图标。勾选并展开「景深」，把「光圈」填为 2.8。" },
      { before: "点「聚焦到物体」旁的吸管，再点列表里的前景，看看书脊。再点一次吸管，改点中景，看看罐口。保持对焦中景，点检查。" },
    ],
    thumbnail: "07-3.jpg",
    demoCaption: "F/2.8 · 对焦书 / 对焦罐",
    thumbTag: "景深示范",
    scored: true,
  },
  "space-04-mark-layers:space-04-mark-layers": {
    title: "在画面上标出三层",
    brief: "在刚拍的画面上按从近到远的顺序，找出前、中、后三层。",
    walkthrough: [
      { before: "鼠标放回视口。若没看到相机画框，按", kbd: ["小键盘 0"], after: "。回网页点「重新读取画面」，等右侧出现新图。" },
      { before: "先点书封，再点罐肚，最后点花瓶肩部。每次点在物体里面，避开桌面和后墙，再检查。" },
    ],
    thumbnail: "07-4.jpg",
    demoCaption: "图例：● 前景·书 · ◆ 中景·罐 · ■ 后景·瓶",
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
    brief: "选横幅或竖幅，把三件静物都放进画框，再存成一张图。",
    walkthrough: [
      { before: "点右侧打印机图标「输出属性」，展开「格式」。横幅的 X 填 1920、Y 填 1080。想用竖幅就把 X 填 1080、Y 填 1920。" },
      { before: "在视口摆好你喜欢的视角，按", kbd: ["Ctrl + Alt + 小键盘 0"], after: "让主相机对准这里。四边各留至少 3% 空白，三件都看得全，再检查。" },
      { before: "回 Blender 视口按 F12 渲染。图出来后，在渲染窗口点「图像 → 另存为」，格式选 PNG，选好位置并保存。" },
    ],
    thumbnail: "07-5.jpg",
    demoCaption: "横幅成图 · 16:9",
    thumbTag: "成图示范",
    scored: true,
  },
  "creation-01:theme": {
    title: "定主题并布置静物",
    brief: "先在网页选一个创作主题，也可以自己起题。定好主角，再从静物柜选几件陪衬。",
    walkthrough: [
      { before: "在网页选一个题目，也可以自己起题。在画室点柜上的一件静物，或在大纲视图展开「静物柜道具」，点它的名字。" },
      { before: "鼠标回到视口，按", kbd: ["G"], after: "把它移到台上，点左键放下。想在柜上留一件，就先按 Shift + D 复制，再移动鼠标放下副本。按 G 再按 Z 可以调高低。" },
      { before: "想自己做一件，就按 Shift + A 从「网格」选形状。按 R 转方向，按 S 调大小。选中多余的物体，按 X 确认删除。" },
    ],
    thumbnail: "08-1.jpg", thumbTag: "静物布置参考", scored: true,
    demoCaption: "先看主角，再看陪衬之间的空隙",
  },
  "creation-01:compose": {
    title: "移镜头定构图与空间",
    brief: "给主角留出位置，让观众一眼看出谁在前、谁在后。",
    walkthrough: [
      { before: "在大纲视图点「主相机」。回视口按", kbd: ["N"], after: "，在「条目 → 变换」调位置和旋转。点绿色相机图标可调焦距。没看到画框就按小键盘 0，看四边还剩多少空白。" },
      { before: "把一件陪衬移到主角前面，看看挡住多少。想让陪衬模糊，就再选主相机，点绿色相机图标。勾选并展开「景深」，用「聚焦到物体」旁的吸管点主角。" },
    ],
    thumbnail: "08-2.jpg", thumbTag: "构图与空间参考", scored: true,
    demoCaption: "画边留白与前后景遮挡",
  },
  "creation-01:contrast": {
    title: "布光影与配材质",
    brief: "先用灯照出主角，再决定哪些表面要哑光、反光或透光。",
    walkthrough: [
      { before: "鼠标放回视口，按", kbd: ["Z"], after: "选「渲染」。在大纲视图点主光或辅光，回视口按 G 移灯。点绿色灯泡图标调「功率」，看主角哪一面亮、影子落在哪里。" },
      { before: "点一件静物，打开红色棋盘球「材质 → 表面」。点「基础色」选深灰或浅灰。要柔和的亮斑就提高「糙度」。想让它像金属就调高「金属度」，想让它透光就调高「透射」的权重。" },
    ],
    thumbnail: "08-3.jpg", thumbTag: "光影与质感参考", scored: true,
    demoCaption: "比较投影、哑光与亮斑",
  },
  "creation-01:submit": {
    title: "作品自评与落款入画册",
    brief: "最后看一次取景，勾选至少一项自评，写一句你怎样让画面贴合主题。",
    walkthrough: [
      { before: "鼠标回到视口，没看到相机框就按", kbd: ["小键盘 0"], after: "。回网页，看着作品勾选至少一项自评。写一句话，比如为什么把主角放在这里。" },
      { before: "点「提交结业作品」。等渲染和工程保存完成，打开「我的画册」，翻到创作页看成图和落款。" },
    ],
    thumbnail: "08-4.jpg", thumbTag: "结业作品参考", scored: true,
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
