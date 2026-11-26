/**
 * 全课程练习规划（单元 01–08）。每一项对应一张练习页，按 `kind` 选页面骨架。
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
    lessonId: "studio-02-identify",
    unit: "studio",
    kind: "modeling-steps",
    title: "认一认静物",
    goal: "点选一件静物，确认它的名称。再从正前、右侧（隐藏挡住视线的右墙）和上方各看一次，比比哪些轮廓被挡住。",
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
        title: "侧视图（关闭右墙遮挡）",
        goal: "切到右视图后，在右上角大纲视图点击「右墙」右侧的眼睛图标隐藏墙壁，看清前后轮廓。",
        keys: "小键盘 3；大纲视图点击「右墙」眼睛图标",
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
    goal: "把立方体和球体摆到台面上，留出能看清两者轮廓的间隔。",
    status: "live",
    needs: [],
    sample: `${levels}composition-fit.jpg`,
  },
  {
    lessonId: "composition-01-how-big",
    unit: "composition",
    kind: "setup-adjust",
    title: "主体多大",
    goal: "先选画面要空旷、适中还是饱满。保持观察位置，只调焦距，比较静物变大或变小后四边的留白。",
    status: "live",
    needs: [],
    sample: `${levels}composition-small.jpg`,
  },
  {
    lessonId: "composition-02-where",
    unit: "composition",
    kind: "setup-adjust",
    title: "放在哪里",
    goal: "先选主体的左右位置和上下留白。保持焦距，只转动相机方向，检查整组静物是否留在画框内。",
    status: "live",
    needs: [],
    sample: `${levels}composition-full.jpg`,
  },

  // ---------- 03 透视 ----------
  {
    lessonId: "perspective-00-box",
    unit: "perspective",
    kind: "modeling-steps",
    title: "把方盒摆上台",
    goal: "把立方体改成长方盒（宽 24 厘米、深 16 厘米、高 14 厘米），放稳在台面上，让我们能看清它的棱边。",
    status: "live",
    steps: [
      {
        id: "add",
        title: "第 1 步 · 添加立方体并改尺寸为 0.24 × 0.16 × 0.14 米",
        goal: "先按 N 打开视口右侧栏，在「尺寸」（不要改右下角「缩放」）依次填 X=0.24、Y=0.16、Z=0.14。",
        keys: "物体模式按 Shift+A → 网格 → 立方体；按 N → 尺寸 X=0.24 / Y=0.16 / Z=0.14",
      },
      {
        id: "size",
        title: "第 2 步 · 把方盒放稳在台面中央",
        goal: "在 N 侧栏顶部「位置」填入 X=0、Y=0、Z=0.07（高 0.14 米的一半），让盒底贴实台面。",
        keys: "N 侧栏 → 位置 X=0 / Y=0 / Z=0.07；改错按 Ctrl+Z 撤回",
      },
    ],
    terms: [{ id: "size", label: "木箱约 24×16×14 厘米" }],
    needs: [],
    sample: `${refs}per-03-web.jpg`,
  },
  {
    lessonId: "perspective-01-face",
    unit: "perspective",
    kind: "perspective",
    title: "一点透视",
    goal: "确认方盒正面正对相机（夹角小于 5°），观察向里伸的那组纵深边如何朝视平线中心消失点收拢。",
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
    goal: "把方盒转到能看见相邻两个面，找左右两组水平边各朝哪里收拢。",
    status: "live",
    terms: [{ id: "corner", label: "正面与相机的夹角在 30°～60°" }],
    needs: [],
    sample: `${refs}per-02-web.jpg`,
  },
  {
    lessonId: "perspective-03-pitch",
    unit: "perspective",
    kind: "perspective",
    title: "三点透视",
    goal: "保留方盒的转角。向上或向下转动相机的视线，再看竖边怎样收拢。",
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
    title: "完整台灯",
    goal: "用方体做底座、圆柱做灯杆、圆锥做灯罩，对齐同轴并设为父子级。",
    status: "live",
    needs: [],
    sample: `${refs}str-01-web.jpg`,
  },
  {
    lessonId: "structure-02-jar",
    unit: "structure",
    kind: "modeling-steps",
    title: "陶罐",
    goal: "做出鼓起的罐肚、收窄的口沿和向内凹的罐口。",
    status: "live",
    needs: [],
    sample: `${levels}still-life-structure.jpg`,
  },
  {
    lessonId: "structure-03-book",
    unit: "structure",
    kind: "modeling-steps",
    title: "一本书",
    goal: "先做出书的长、宽、厚，再找书脊一侧做小倒角，让封面边有一点高低变化。",
    status: "live",
    needs: [],
    sample: `${levels}still-life-outline.jpg`,
  },
  {
    lessonId: "structure-04-bull",
    unit: "structure",
    kind: "reflect",
    title: "用基本体概括静物",
    goal: "看《公牛图》怎样简化形体。选台上一件静物，用一到三个新加的基本体保留它最明显的形状。",
    status: "live",
    terms: [
      { id: "count", label: "用 1 到 3 个基本体" },
      { id: "fit", label: "外框接近所选静物" },
    ],
    needs: [],
    sample: `${refs}str-01-web.jpg`,
  },

  // ---------- 05 光影 ----------
  {
    lessonId: "light-01-shadow-tile",
    unit: "light",
    kind: "setup-adjust",
    title: "投影往哪边伸",
    goal: "移动主光，让立方体的投影从脚边向画面前方伸出。用台面的红格和黄线核对落点和长度。",
    status: "live",
    needs: [],
    sample: `${levels}light-01-shadow-tile-solved.jpg`,
  },
  {
    lessonId: "light-04-three-planes",
    unit: "light",
    kind: "annotate",
    title: "分清三大面与投影",
    goal: "先把主光移到方体侧面并取图，再在右侧实机画面上亲手标出亮面、灰面、暗面和投影。",
    status: "live",
    steps: [
      {
        id: "move-light",
        title: "① 在 Blender 移动主光到方体侧面并取图",
        goal: "观察 3D 视窗里的金色光线方向与投影引导线，让方体受光面、灰面与暗面分明，再点「检查主光并取图」。",
        keys: "选中主光按 G 移到方体侧上方 · 点「检查主光并取图」",
      },
      {
        id: "mark-planes",
        title: "② 在右侧实机画面上依次标出四处",
        goal: "亲手依次点击标出「亮面」「灰面」「暗面」和「投影」，四处标完且主光到位才算过关。",
        keys: "直接点击右侧画面标注 · 标错可点「撤销上一点」或「清空重标」",
      },
    ],
    terms: [{ id: "side", label: "主光在侧面" }],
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
    goal: "保持物体与取景不动，对照两种灯照出的投影，看看边缘哪里更清楚。",
    status: "live",
    compare: { param: "灯光种类", before: "点光", after: "面光" },
    predict: {
      prompt: "从点光换成面光，你猜投影的边缘会怎样？",
      options: ["变得更硬、更清楚", "变得更软、更模糊", "没有变化"],
    },
    terms: [
      { id: "type", label: "当前灯型" },
      { id: "energy", label: "灯光强度" },
      { id: "size", label: "光源大小" },
    ],
    needs: [],
    sample: `${refs}lgt-13.png`,
  },
  {
    lessonId: "light-06-real-source",
    unit: "light",
    kind: "preset-match",
    title: "模拟真实光源",
    goal: "用朝向静物的冷白面光模拟窗光，观察受光面和投影。",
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
      { id: "direction", label: "来光高度" },
      { id: "energy", label: "灯光强度" },
      { id: "warmth", label: "灯光冷暖" },
    ],
    needs: [],
    sample: `${refs}lgt-08.png`,
  },
  {
    lessonId: "light-07-contrast",
    unit: "light",
    kind: "param-compare",
    title: "强度与对比",
    goal: "保持主光 40 瓦和相同取景，比较 5 瓦与 15～25 瓦辅光下的暗部层次。",
    status: "live",
    intents: [
      {
        group: "对比",
        prompt: "你想做出哪一种明暗？",
        options: [
          { id: "soft", label: "柔和", description: "主光 40 瓦时，辅光 15～25 瓦" },
          { id: "strong", label: "强烈", description: "主光 40 瓦时，辅光 4～8 瓦" },
        ],
      },
    ],
    compare: { param: "辅光功率（主光 40 瓦）", before: "5 瓦", after: "15～25 瓦" },
    terms: [{ id: "ratio", label: "辅光功率占主光的比例" }],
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
    terms: [{ id: "value", label: "底色已调深" }],
    needs: [],
    sample: `${levels}still-life-value.jpg`,
  },
  {
    lessonId: "material-02-roughness",
    unit: "material",
    kind: "param-compare",
    title: "粗糙与光滑",
    goal: "保持同一个陶罐、光线和取景，只调粗糙度。比较同一处亮斑的范围和边缘。",
    status: "live",
    compare: { param: "粗糙度", before: "0.15（光滑）", after: "0.75（粗糙）" },
    predict: {
      prompt: "把粗糙度调高，你猜高光会怎样？",
      options: ["变大、边缘变软", "变小、边缘变锐", "没有变化"],
    },
    terms: [{ id: "roughness", label: "粗糙度已调高" }],
    needs: [],
    sample: `${refs}lgt-09.png`,
  },
  {
    lessonId: "material-03-metal",
    unit: "material",
    kind: "param-compare",
    title: "金属",
    goal: "只调高金属度，比较物体表面怎样映出周围的明暗。",
    status: "live",
    compare: { param: "金属度", before: "0（非金属）", after: "1（金属）" },
    terms: [{ id: "metallic", label: "金属度已调高" }],
    needs: [],
    sample: `${refs}lgt-11.png`,
  },
  {
    lessonId: "material-04-glass",
    unit: "material",
    kind: "param-compare",
    title: "玻璃",
    goal: "提高杯子的透射，看看杯身轮廓内哪一段仍能看见背景。",
    status: "live",
    compare: { param: "透射", before: "透射较低（0）", after: "透射较高（1）" },
    terms: [{ id: "transmission", label: "杯子的透射达到练习范围" }],
    needs: [],
    sample: `${levels}still-life-finish.jpg`,
  },
  {
    lessonId: "material-05-assign",
    unit: "material",
    kind: "reflect",
    title: "给静物配材质",
    goal: "分别做出陶罐的哑光、金属球的反光和玻璃杯的透光。",
    status: "live",
    terms: [
      { id: "ceramic", label: "陶罐是哑光不透明的" },
      { id: "metal", label: "金属球带清楚的反光" },
      { id: "glass", label: "玻璃杯表面光滑并透光" },
      { id: "distinct", label: "三种材质参数各自不同" },
    ],
    needs: [],
    sample: `${levels}still-life-finish.jpg`,
  },

  // ---------- 07 空间 ----------
  {
    lessonId: "space-01-layers",
    unit: "space",
    kind: "modeling-steps",
    title: "摆出前、中、后三层",
    goal: "从相机看，把前景方体、中景球体和后景圆柱由近到远拉开前、中、后三层，各留出清晰轮廓。",
    status: "live",
    terms: [{ id: "order", label: "前、中、后由近到远" }],
    needs: [],
    sample: `${refs}spc-01-web.jpg`,
  },
  {
    lessonId: "space-02-overlap",
    unit: "space",
    kind: "setup-adjust",
    title: "遮挡",
    goal: "只横移前景静物，让它与中景的轮廓按你的选择分开、刚好碰到或部分重叠。",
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
    goal: "先对焦前景拍一张，再把焦点移到中景。对比哪一段边变清楚，哪一段变柔和。检查时保留中景对焦。",
    status: "live",
    compare: { param: "对焦物体", before: "前景", after: "中景" },
    terms: [
      { id: "focus", label: "对焦在中景" },
      { id: "enabled", label: "景深已打开" },
      { id: "aperture", label: "光圈在 1.2 到 8" },
    ],
    needs: [],
    sample: `${levels}still-life-space.jpg`,
  },
  {
    lessonId: "space-04-mark-layers",
    unit: "space",
    kind: "annotate",
    title: "标出三层",
    goal: "在自己的画面上标出前、中、后三件静物，再点选哪一处遮挡边线让你读出了前后。",
    status: "live",
    marks: [
      { label: "前", kind: "rect" },
      { label: "中", kind: "rect" },
      { label: "后", kind: "rect" },
    ],
    needs: [],
    sample: `${refs}spc-01-web.jpg`,
  },
  {
    lessonId: "space-05-finish",
    unit: "space",
    kind: "setup-adjust",
    title: "交成图",
    goal: "取景时让三件静物完整入画。按 F12 渲染，在渲染窗口的「图像 → 另存为」保存 PNG，再保存工程。",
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
  {
    lessonId: "creation-01",
    unit: "creation",
    kind: "modeling-steps",
    title: "静物创作结业实练",
    terms: [
      { id: "subjects", label: "三件可见静物" },
      { id: "framing", label: "前后层次与画框留白" },
      { id: "lighting", label: "主辅光的强弱关系" },
      { id: "materials", label: "两种表面的质感对比" },
    ],
    goal: "把一个主题摆成静物，比较不同的光与表面，留下自己的终稿。",
    status: "live",
    steps: [
      { id: "theme", title: "定下主题", goal: "从四类题目中选一个，或写自己的题目。", keys: "选静物；R 旋转；Ctrl+Z 撤销", scored: true },
      { id: "compose", title: "摆放与取景", goal: "摆开三件静物，在相机画框里观察轮廓和留白。", keys: "G 移动；小键盘 0 进相机", scored: true },
      { id: "contrast", title: "试光与材质", goal: "留下较强的主光与较弱的辅光，让两件静物的表面有对比。", keys: "灯光数据 → 功率；材质 → 表面 → 粗糙度", scored: true },
      { id: "submit", title: "提交作品", goal: "写下调整依据，渲染成图并保存创作文件。", keys: "F12 预览；返回课堂 → 渲染并提交作品", scored: true },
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
  { id: "creation", index: "08", title: "创作" },
];

export function plansForUnit(unit: UnitId) {
  return exercisePlans.filter((plan) => plan.unit === unit);
}

export function findPlan(lessonId: string) {
  return exercisePlans.find((plan) => plan.lessonId === lessonId);
}
