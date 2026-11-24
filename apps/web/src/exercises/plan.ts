/**
 * 全课程练习规划（单元 01–07）。每一项对应一张练习页，按 `kind` 选页面骨架。
 *
 * 这里是前端的「目录」：页面要显示什么、学生要做什么、需要后端什么能力。
 * 学生看到的正式文案仍以课程清单与关卡配置为准（docs/design/course、docs/design/levels）；
 * 已上线的练习（status: "live"）由现有页面承载，蓝图只展示布局。
 * 规划依据：任务书 P0-52～P0-58、单元框架 docs/design/unit-framework.md。
 * 原则：以学素描为主线教会建模；只教理论和工具，不教审美；涉及画面效果的练习用意图。
 */
import type {
  BackendCapability,
  ExerciseKind,
  IntentOption,
  LightPreset,
  UnitId,
} from "./contracts";

export type ExerciseStep = {
  id: string;
  title: string;
  /** 素描语言的目标。 */
  goal: string;
  /** 快捷键与菜单路径，写给零基础学生。 */
  keys: string;
  /** 这一步要交给判分。没标的步骤只是操作说明，检查时看整关。 */
  scored?: boolean;
};

export type ExercisePlan = {
  /** 与关卡 `lessonId` 一致；新练习的 ID 由 Dev-Blender 落地时可以调整，页面只认这里。 */
  lessonId: string;
  unit: UnitId;
  kind: ExerciseKind;
  title: string;
  /** 素描语言的练习目标。 */
  goal: string;
  status: "live" | "blueprint";
  /** 意图：一组或多组。 */
  intents?: Array<{ group: string; prompt: string; options: IntentOption[] }>;
  steps?: ExerciseStep[];
  /** 检查结果里会出现的判分项（id 与标签）。 */
  terms?: Array<{ id: string; label: string }>;
  /** annotate：要在图上标出的东西。 */
  marks?: Array<{ label: string; kind: "point" | "rect" }>;
  /** param-compare：只改的那一个参数，以及前后两边的名字。 */
  compare?: { param: string; before: string; after: string };
  /** preset-match：可选的真实光源。 */
  presets?: LightPreset[];
  /** 做之前的预测题（不评对错，在结果区回看）。 */
  predict?: { prompt: string; options: string[] };
  /** 一句话与自评。 */
  reflect?: { prompt: string; template: string; selfCheck: string[] };
  /** 机器读不出、要看图核对的项。 */
  imageOnly?: Array<{ id: string; label: string; view: string }>;
  /** 这一页还需要后端提供的能力。 */
  needs: BackendCapability[];
  /** 蓝图样例用的示意图（public 下的路径）。 */
  sample: string;
};

const levels = "/blender-lessons/levels/";
const refs = "/blender-lessons/references/";

export const exercisePlans: ExercisePlan[] = [
  // ---------- 01 走进画室 ----------
  {
    lessonId: "studio-01-walk-around",
    unit: "studio",
    kind: "view-capture",
    title: "绕静物走一圈",
    goal: "在同一组静物前换三个位置，找出球体和立方体的前后关系在哪一张最容易看清。",
    status: "live",
    terms: [
      { id: "spread", label: "三个位置拉开距离" },
      { id: "framed", label: "每次都对准静物" },
    ],
    needs: [],
    sample: `${levels}studio-view-oblique.jpg`,
  },
  {
    lessonId: "studio-02-identify",
    unit: "studio",
    kind: "modeling-steps",
    title: "认一认台上的东西",
    goal: "点选台上的每件物体，在大纲里认出它的名字；再从前、侧、顶三个方向各看一眼。",
    status: "live",
    steps: [
      {
        id: "select",
        title: "点选每件物体",
        goal: "点选方体、球体、圆柱或圆锥。检查后，网页报出当前选中的名字。",
        keys: "鼠标左键点选；大纲在右上角",
        scored: true,
      },
      {
        id: "front",
        title: "前视图",
        goal: "从正前方看整组静物。",
        keys: "小键盘 1",
        scored: true,
      },
      {
        id: "side",
        title: "侧视图",
        goal: "从右侧看，比较哪件物体在前。",
        keys: "小键盘 3",
        scored: true,
      },
      {
        id: "top",
        title: "顶视图",
        goal: "从上往下看，找出各件物体在台面上的位置。",
        keys: "小键盘 7",
        scored: true,
      },
    ],
    terms: [
      { id: "front", label: "正前方" },
      { id: "side", label: "右侧" },
      { id: "top", label: "上方" },
    ],
    needs: [],
    sample: `${levels}studio-view-front.jpg`,
  },

  // ---------- 02 构图 ----------
  {
    lessonId: "composition-00-place",
    unit: "composition",
    kind: "modeling-steps",
    title: "摆静物",
    goal: "按网页给的参数，把一个立方体和一个球摆到静物台上。",
    status: "live",
    needs: [],
    sample: `${levels}composition-fit.jpg`,
  },
  {
    lessonId: "composition-01-how-big",
    unit: "composition",
    kind: "setup-adjust",
    title: "主体多大",
    goal: "先选你想要的感觉，再只改相机焦距去做到它。",
    status: "live",
    needs: [],
    sample: `${levels}composition-small.jpg`,
  },
  {
    lessonId: "composition-02-where",
    unit: "composition",
    kind: "setup-adjust",
    title: "放在哪里",
    goal: "先选主体的左右位置和上下留白，再只转相机朝向去做到它。",
    status: "live",
    needs: [],
    sample: `${levels}composition-full.jpg`,
  },

  // ---------- 03 透视 ----------
  {
    lessonId: "perspective-00-box",
    unit: "perspective",
    kind: "modeling-steps",
    title: "摆一个方盒",
    goal: "添加一个立方体，按参数缩放成木箱的比例，放到台面上。",
    status: "live",
    steps: [
      {
        id: "add",
        title: "添加立方体",
        goal: "在台面上添加一个立方体。",
        keys: "Shift + A → 网格 → 立方体",
      },
      {
        id: "size",
        title: "缩放成木箱",
        goal: "把尺寸改成参数要求的长、宽、高。",
        keys: "N 侧栏 → 项目 → 尺寸",
      },
    ],
    needs: [],
    sample: `${refs}per-03-web.jpg`,
  },
  {
    lessonId: "perspective-01-face",
    unit: "perspective",
    kind: "perspective",
    title: "一点透视",
    goal: "转动方盒，让它的正面正对相机。看沿纵深伸出去的那组边，是不是朝同一个点收拢。",
    status: "live",
    predict: {
      prompt: "正面正对相机时，你猜画面里有几组边在收拢？",
      options: ["一组", "两组", "三组"],
    },
    terms: [{ id: "face", label: "正面与相机的夹角小于 5°" }],
    needs: [],
    sample: `${refs}per-01-web.jpg`,
  },
  {
    lessonId: "perspective-02-corner",
    unit: "perspective",
    kind: "perspective",
    title: "两点透视",
    goal: "把方盒转到能看见两个侧面，找出两组水平边各自收拢的方向。",
    status: "live",
    terms: [{ id: "face", label: "正面与相机的夹角在 30°～60°" }],
    needs: [],
    sample: `${refs}per-02-web.jpg`,
  },
  {
    lessonId: "perspective-03-pitch",
    unit: "perspective",
    kind: "perspective",
    title: "三点透视",
    goal: "方盒不动，把相机抬高或压低，看竖直的边是不是也开始收拢。",
    status: "live",
    terms: [{ id: "pitch", label: "相机俯仰大于 15°" }],
    needs: [],
    sample: `${refs}per-03-web.jpg`,
  },
  {
    lessonId: "perspective-04-ortho",
    unit: "perspective",
    kind: "reflect",
    title: "正交对照",
    goal: "切到正交视图，看平行的边还收不收拢，写下和透视视图的区别。",
    status: "live",
    reflect: {
      prompt: "切到正交视图后，原来收拢的边变成了什么样？",
      template: "在透视视图里，____ 朝 ____ 收拢；切到正交视图后，它们 ____。",
      selfCheck: ["我说了是哪一组边", "我说了透视视图里的样子", "我说了正交视图里的样子"],
    },
    needs: [],
    sample: `${refs}per-02-web.jpg`,
  },

  // ---------- 04 结构 ----------
  {
    lessonId: "structure-01-lamp-frame",
    unit: "structure",
    kind: "modeling-steps",
    title: "台灯的骨架",
    goal: "用立方体底座加圆柱灯杆，杆底坐在座顶正中，比例接近参考图。",
    status: "live",
    needs: [],
    sample: `${refs}str-01-web.jpg`,
  },
  {
    lessonId: "structure-02-jar",
    unit: "structure",
    kind: "modeling-steps",
    title: "陶罐",
    goal: "从圆柱开始，环切、缩放出罐肚和收口，顶面内插再向下挤出成罐口。",
    status: "live",
    needs: [],
    sample: `${levels}still-life-structure.jpg`,
  },
  {
    lessonId: "structure-03-book",
    unit: "structure",
    kind: "modeling-steps",
    title: "一本书",
    goal: "立方体缩放成书的比例，书脊一侧倒角，封面内插再挤出一点做出封皮厚度。",
    status: "live",
    needs: [],
    sample: `${levels}still-life-outline.jpg`,
  },
  {
    lessonId: "structure-04-bull",
    unit: "structure",
    kind: "reflect",
    title: "《公牛图》反向练习",
    goal: "看课件第 12 页的《公牛图》，选一件台上的静物，用不超过三个基本体概括它。",
    status: "blueprint",
    terms: [
      { id: "count", label: "基本体不超过三个" },
      { id: "bounds", label: "外框尺寸接近原静物" },
    ],
    reflect: {
      prompt: "你用了哪几个基本体、为什么这样概括？",
      template: "我用 ____ 和 ____ 概括了 ____，因为它最主要的体块是 ____。",
      selfCheck: ["我说了用了哪些基本体", "我说了概括的是哪件静物", "我说了为什么保留这几个体块"],
    },
    needs: ["snapshot.primitives"],
    sample: `${refs}str-01-web.jpg`,
  },

  // ---------- 05 光影 ----------
  {
    lessonId: "light-01-shadow-tile",
    unit: "light",
    kind: "setup-adjust",
    title: "影子进格",
    goal: "把主光移到立方体的另一侧，让投影伸过去盖住红格，影尖停在黄线前。",
    status: "live",
    needs: [],
    sample: `${levels}light-01-shadow-tile-solved.jpg`,
  },
  {
    lessonId: "light-04-three-planes",
    unit: "light",
    kind: "annotate",
    title: "三大面",
    goal: "主光放到侧面，在你的画面上点出亮面、灰面、暗面和投影。",
    status: "live",
    marks: [
      { label: "亮面", kind: "point" },
      { label: "灰面", kind: "point" },
      { label: "暗面", kind: "point" },
      { label: "投影", kind: "rect" },
    ],
    needs: [],
    sample: `${refs}lgt-04.png`,
  },
  {
    lessonId: "light-04-kinds",
    unit: "light",
    kind: "setup-adjust",
    title: "光的种类",
    goal: "读出这盏灯的种类、强度和大小。点光、日光、聚光、面光都能认。",
    status: "live",
    compare: { param: "灯光种类", before: "点光", after: "面光" },
    predict: {
      prompt: "从点光换成面光，你猜投影的边缘会怎样？",
      options: ["变得更硬、更清楚", "变得更软、更模糊", "没有变化"],
    },
    reflect: {
      prompt: "两种光下，投影的边缘有什么不同？",
      template: "____ 光下投影的边缘更 ____，____ 光下更 ____。",
      selfCheck: ["我说了两种光的名字", "我说了投影边缘的变化"],
    },
    terms: [
      { id: "type", label: "灯光种类按要求切换" },
      { id: "size", label: "光源大小在范围内" },
    ],
    needs: [],
    sample: `${refs}lgt-13.png`,
  },
  {
    lessonId: "light-06-real-source",
    unit: "light",
    kind: "preset-match",
    title: "模拟真实光源",
    goal: "选一种真实光源，按参考照片调灯光的种类、方向、高度、强度和色温，做到相同的明暗关系。",
    status: "live",
    presets: [
      { id: "window", label: "窗光", description: "侧面来的大片柔光，明暗过渡平缓" },
      { id: "overcast", label: "阴天天光", description: "从上方均匀照下，几乎没有硬投影" },
      { id: "desk-lamp", label: "台灯", description: "近处一盏小灯，明暗集中，投影向外散开" },
      { id: "candle", label: "烛光", description: "低而暖的一点光，照亮一小块" },
      { id: "noon", label: "正午阳光", description: "从高处直射，投影短而硬" },
      { id: "dusk", label: "黄昏阳光", description: "从很低的侧后方来，投影拉得很长" },
      { id: "stage", label: "舞台聚光", description: "一束光打在主体上，周围很暗" },
    ],
    terms: [
      { id: "type", label: "灯光种类" },
      { id: "direction", label: "方向与高度" },
      { id: "energy", label: "强度与色温" },
    ],
    needs: [],
    sample: `${refs}lgt-08.png`,
  },
  {
    lessonId: "light-07-contrast",
    unit: "light",
    kind: "param-compare",
    title: "强度与对比",
    goal: "只改主光和辅光的强度比，对照柔和与强烈两种明暗。",
    status: "live",
    intents: [
      {
        group: "对比",
        prompt: "你想做出哪一种明暗？",
        options: [
          { id: "soft", label: "柔和", description: "暗部也亮，明暗过渡平缓" },
          { id: "strong", label: "强烈", description: "暗部沉下去，明暗分得很开" },
        ],
      },
    ],
    compare: { param: "主辅光强度比", before: "约 2 : 1", after: "约 10 : 1" },
    terms: [{ id: "ratio", label: "主辅光强度比达到所选意图" }],
    needs: [],
    sample: `${refs}lgt-10.png`,
  },

  // ---------- 06 材质 ----------
  {
    lessonId: "material-01-value",
    unit: "material",
    kind: "param-compare",
    title: "深浅",
    goal: "保持光线和取景不变，只把陶罐的底色调深。对照同一处，看看整体深浅和暗部层次怎样变化。",
    status: "live",
    compare: { param: "基础色明度", before: "浅", after: "深" },
    terms: [{ id: "value", label: "只改了基础色明度" }],
    needs: [],
    sample: `${levels}still-life-value.jpg`,
  },
  {
    lessonId: "material-02-roughness",
    unit: "material",
    kind: "param-compare",
    title: "粗糙与光滑",
    goal: "只改粗糙度，对照高光的大小和边缘软硬。",
    status: "live",
    compare: { param: "粗糙度", before: "0.15（光滑）", after: "0.75（粗糙）" },
    predict: {
      prompt: "把粗糙度调高，你猜高光会怎样？",
      options: ["变大、边缘变软", "变小、边缘变锐", "没有变化"],
    },
    terms: [{ id: "roughness", label: "只改了粗糙度" }],
    needs: [],
    sample: `${refs}lgt-09.png`,
  },
  {
    lessonId: "material-03-metal",
    unit: "material",
    kind: "param-compare",
    title: "金属",
    goal: "把一件物体改成金属，看暗部里出现的环境倒影。",
    status: "live",
    compare: { param: "金属度", before: "0（非金属）", after: "1（金属）" },
    terms: [{ id: "metallic", label: "只改了金属度" }],
    needs: [],
    sample: `${refs}lgt-11.png`,
  },
  {
    lessonId: "material-04-glass",
    unit: "material",
    kind: "param-compare",
    title: "玻璃",
    goal: "给杯子设透射，看它的轮廓和透出的背景。",
    status: "live",
    compare: { param: "透射", before: "0（不透明）", after: "1（透明）" },
    terms: [{ id: "transmission", label: "透射在范围内" }],
    needs: [],
    sample: `${levels}still-life-finish.jpg`,
  },
  {
    lessonId: "material-05-assign",
    unit: "material",
    kind: "reflect",
    title: "给静物配材质",
    goal: "按参考照片，给台上三件静物分别配石膏、陶、金属或玻璃。",
    status: "live",
    terms: [{ id: "assigned", label: "三件静物都配了材质" }],
    reflect: {
      prompt: "你怎样从明暗看出它是什么材质？",
      template: "____ 的高光 ____、暗部 ____，所以我配了 ____。",
      selfCheck: ["我说了是哪件静物", "我说了高光或暗部的样子", "我说了配的材质"],
    },
    needs: [],
    sample: `${levels}still-life-finish.jpg`,
  },

  // ---------- 07 空间 ----------
  {
    lessonId: "space-01-layers",
    unit: "space",
    kind: "modeling-steps",
    title: "摆三层",
    goal: "按参数在台面上放前、中、后三件静物。",
    status: "live",
    steps: [
      {
        id: "front",
        title: "前景",
        goal: "离相机最近的一件。",
        keys: "Shift + A 添加，N 侧栏填位置",
      },
      { id: "middle", title: "中景", goal: "放在前景后面一点。", keys: "G 再按 Y 沿深度移动" },
      { id: "back", title: "后景", goal: "离相机最远的一件。", keys: "G 再按 Y 沿深度移动" },
    ],
    terms: [{ id: "order", label: "前中后的远近顺序正确" }],
    needs: [],
    sample: `${refs}spc-01-web.jpg`,
  },
  {
    lessonId: "space-02-overlap",
    unit: "space",
    kind: "setup-adjust",
    title: "遮挡",
    goal: "只横移前景物体，按你选的关系做出分离、相切或重叠。",
    status: "live",
    intents: [
      {
        group: "关系",
        prompt: "你想让前景和中景是什么关系？",
        options: [
          { id: "apart", label: "分离", description: "两件分开，各自独立" },
          { id: "touch", label: "相切", description: "轮廓刚好碰在一起" },
          { id: "overlap", label: "重叠", description: "前景挡住中景的一部分" },
        ],
      },
    ],
    terms: [{ id: "overlap", label: "遮挡关系达到所选意图" }],
    needs: [],
    sample: `${refs}spc-02-web.jpg`,
  },
  {
    lessonId: "space-03-depth-of-field",
    unit: "space",
    kind: "param-compare",
    title: "近实远虚",
    goal: "打开景深，对焦到中景，再对照对焦到前景时的画面。",
    status: "live",
    compare: { param: "对焦物体", before: "前景", after: "中景" },
    terms: [{ id: "focus", label: "对焦物体与光圈在范围内" }],
    needs: ["snapshot.dof", "image.pairs"],
    sample: `${levels}still-life-space.jpg`,
  },
  {
    lessonId: "space-04-mark-layers",
    unit: "space",
    kind: "annotate",
    title: "标出三层",
    goal: "在自己的画面上标出前、中、后，再写一句哪一处边线让你读出了前后。",
    status: "live",
    marks: [
      { label: "前", kind: "rect" },
      { label: "中", kind: "rect" },
      { label: "后", kind: "rect" },
    ],
    reflect: {
      prompt: "哪一处边线让你读出了前后？",
      template: "____ 的边线挡住了 ____，所以 ____ 在前。",
      selfCheck: ["我说了是哪一处边线", "我说了谁挡住了谁"],
    },
    needs: ["answer.marks"],
    sample: `${refs}spc-01-web.jpg`,
  },
  {
    lessonId: "space-05-finish",
    unit: "space",
    kind: "setup-adjust",
    title: "交成图",
    goal: "把相机对齐你现在的视角，再按所选画幅改成横幅 16:9 或竖幅 9:16。正式出图用 F12，自己保存图片和工程。",
    status: "live",
    intents: [
      {
        group: "画幅",
        prompt: "这张成图用哪种画幅？",
        options: [
          { id: "landscape", label: "横幅 16:9", description: "宽比高，约 16:9" },
          { id: "portrait", label: "竖幅 9:16", description: "高比宽，约 9:16" },
        ],
      },
    ],
    terms: [
      { id: "aspect", label: "画幅比例" },
      { id: "aligned", label: "相机对齐当前视角" },
    ],
    needs: [],
    sample: `${levels}still-life-finish.jpg`,
  },
];

export const blueprintUnits: Array<{ id: UnitId; index: string; title: string }> = [
  { id: "studio", index: "01", title: "走进画室" },
  { id: "composition", index: "02", title: "构图" },
  { id: "perspective", index: "03", title: "透视" },
  { id: "structure", index: "04", title: "结构" },
  { id: "light", index: "05", title: "光影" },
  { id: "material", index: "06", title: "材质" },
  { id: "space", index: "07", title: "空间" },
];

export function plansForUnit(unit: UnitId) {
  return exercisePlans.filter((plan) => plan.unit === unit);
}

export function findPlan(lessonId: string) {
  return exercisePlans.find((plan) => plan.lessonId === lessonId);
}
