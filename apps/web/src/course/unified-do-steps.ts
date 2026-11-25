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
    brief: "把方体和球体摆上台面，中间留出空隙。",
    walkthrough: [
      { before: "物体模式按", kbd: ["Shift + A"], after: "→ 网格 → 立方体。" },
      { before: "按", kbd: ["N"], after: "打开侧栏，把尺寸改成 0.25 × 0.25 × 0.25 米。" },
      { before: "再按", kbd: ["Shift + A"], after: "添加球体，按 G 拖到右前方。" },
    ],
    diagram: "place",
    thumbTag: "摆盘示范",
    scored: true,
  },
  "composition-01-how-big:composition-01-how-big": {
    title: "调主体大小",
    brief: "只动焦距，看静物在画框里变大还是变小。",
    walkthrough: [
      { before: "按小键盘", kbd: ["0"], after: "切到相机视角。" },
      { before: "选中相机，在", kbd: ["N"], after: "侧栏改「焦距」，比较四周留白。" },
    ],
    diagram: "focal",
    thumbTag: "大小示范",
    scored: true,
  },
  "composition-02-where:composition-02-where": {
    title: "调整主体位置",
    brief: "只转相机方向，把主体放进合适的位置。",
    walkthrough: [
      { before: "选中相机，按", kbd: ["R"], after: "再按 Z，左右转动相机。" },
      { before: "看主体与四条边的留白是否均衡。" },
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
      { before: "物体模式按", kbd: ["Shift + A"], after: "→ 网格 → 立方体。" },
      { before: "按", kbd: ["N"], after: "打开侧栏，在「尺寸」填 X=0.24、Y=0.16、Z=0.14。" },
    ],
    diagram: "box-add",
    thumbTag: "尺寸示范",
    scored: true,
  },
  "perspective-00-box:size": {
    title: "把方盒放稳在台面",
    brief: "改位置，让盒底紧贴静物台。",
    walkthrough: [
      { before: "保持选中，在", kbd: ["N"], after: "侧栏顶部找到「位置」。" },
      { before: "依次填 X=0、Y=0、Z=0.07，盒底就贴住台面。" },
    ],
    diagram: "box-size",
    thumbTag: "贴台示范",
    scored: true,
  },
  "perspective-01-face:align-face": {
    title: "把方盒正面转正",
    brief: "旋转方盒，让正面正对相机。",
    walkthrough: [
      { before: "选中方盒，按", kbd: ["R"], after: "再按 Z，移动鼠标转动方盒。" },
      { before: "正面与画框平行时，按", kbd: ["鼠标左键"], after: "确认。" },
    ],
    diagram: "box-rotate",
    thumbTag: "转正示范",
    scored: true,
  },
  "perspective-01-face:check-face": {
    title: "检查正面夹角",
    brief: "看正面与相机的夹角是否小于 5°。",
    walkthrough: [
      { before: "保持视角，点右下角「检查这一步」。" },
      { before: "夹角偏大就按", kbd: ["R"], after: "再按 Z 继续微调。" },
    ],
    diagram: "box-angle",
    thumbTag: "夹角示范",
    scored: true,
  },
  "perspective-02-corner:perspective-02-corner": {
    title: "转到两点透视",
    brief: "看见相邻两个面，左右边各朝一边收。",
    walkthrough: [
      { before: "选中方盒，按", kbd: ["R"], after: "再按 Z，转到约 45°。" },
      { before: "让两个侧面都能看见，再点「检查这一步」。" },
    ],
    diagram: "box-corner",
    thumbTag: "转角示范",
    scored: true,
  },
  "perspective-03-pitch:perspective-03-pitch": {
    title: "抬高或压低视线",
    brief: "保留转角，上下转动相机看竖边收拢。",
    walkthrough: [
      { before: "选中相机，按", kbd: ["R"], after: "再按 X，向上或向下转。" },
      { before: "俯仰超过 15° 时点「检查这一步」。" },
    ],
    diagram: "box-pitch",
    thumbTag: "俯仰示范",
    scored: true,
  },
  "perspective-04-ortho:perspective-04-ortho": {
    title: "切到正交视图对照",
    brief: "看平行的边在正交视图里还收不收。",
    walkthrough: [
      { before: "选中相机，在", kbd: ["N"], after: "侧栏的相机数据里把类型改成「正交」。" },
      { before: "对照透视视图，记住同一组边的变化，再检查。" },
    ],
    diagram: "ortho-compare",
    thumbTag: "正交对照",
    scored: true,
  },

  // ---------- 04 结构 ----------
  "structure-01-lamp-frame:structure-01-lamp-frame": {
    title: "搭出台灯骨架",
    brief: "方体做底座，圆柱做灯杆，上下对齐。",
    walkthrough: [
      { before: "按", kbd: ["Shift + A"], after: "添加立方体做底座，按 S 缩到合适大小。" },
      { before: "再添加圆柱做灯杆，按", kbd: ["G"], after: "再按 Z，把灯杆立起来。" },
      { before: "从侧面看杆底是否贴住底座。" },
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
    brief: "让亮面、灰面、暗面分得清楚。",
    walkthrough: [
      { before: "选中主光，按", kbd: ["G"], after: "移到方体侧上方。" },
      { before: "看金色光线方向，明暗分明后点「检查这一步」取图。" },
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
    brief: "换灯型，看投影边缘变硬还是变软。",
    walkthrough: [
      { before: "选中灯光，在", kbd: ["N"], after: "侧栏的灯光数据里把类型改成「面光」。" },
      { before: "保持位置不动，比较投影边缘的软硬。" },
    ],
    diagram: "light-kind",
    thumbTag: "灯型示范",
    scored: true,
  },
  "light-06-real-source:light-06-real-source": {
    title: "模拟真实光源",
    brief: "选一种光源，调灯位、强度和冷暖。",
    walkthrough: [
      { before: "先看参考图，判断光从哪一侧、多高来。" },
      { before: "选中灯光按", kbd: ["G"], after: "调位置，在 N 侧栏调强度和色温。" },
    ],
    diagram: "light-preset",
    thumbTag: "窗光示范",
    scored: true,
  },
  "light-07-contrast:light-07-contrast": {
    title: "调主辅光对比",
    brief: "保持主光，只调辅光看暗部层次。",
    walkthrough: [
      { before: "选中辅光，按", kbd: ["G"], after: "移动一下，观察暗面层次的变化。" },
      { before: "对照暗面层次，选柔和或强烈，再检查。" },
    ],
    diagram: "light-contrast",
    thumbTag: "对比示范",
    scored: true,
  },

  // ---------- 06 材质 ----------
  "material-01-value:material-01-value": {
    title: "把底色调整深浅",
    brief: "只改基础色，看整体明度和暗部层次。",
    walkthrough: [
      { before: "在视口里用", kbd: ["鼠标左键"], after: "选中陶罐，打开材质属性。" },
      { before: "把「基础色」明度调深，其他都不动。" },
    ],
    diagram: "value",
    thumbTag: "深浅示范",
    scored: true,
  },
  "material-02-roughness:material-02-roughness": {
    title: "调粗糙度看高光",
    brief: "只改粗糙度，比较亮斑大小和边缘。",
    walkthrough: [
      { before: "在视口里用", kbd: ["鼠标左键"], after: "选中陶罐，按 N 打开材质属性。" },
      { before: "把「粗糙度」从 0.15 调到 0.75，看亮斑变化。" },
    ],
    diagram: "roughness",
    thumbTag: "粗糙示范",
    scored: true,
  },
  "material-03-metal:material-03-metal": {
    title: "调高金属度",
    brief: "只动金属度，看表面映出周围明暗。",
    walkthrough: [
      { before: "在视口里用", kbd: ["鼠标左键"], after: "选中静物，按 N 打开材质属性。" },
      { before: "把「金属度」从 0 调到 1，看反射变化。" },
    ],
    diagram: "metal",
    thumbTag: "金属示范",
    scored: true,
  },
  "material-04-glass:material-04-glass": {
    title: "提高杯子的透射",
    brief: "只改透射，看杯身能否透出背景。",
    walkthrough: [
      { before: "在视口里用", kbd: ["鼠标左键"], after: "选中杯子，按 N 打开材质属性。" },
      { before: "把「透射」从 0 调到 1，看背景线是否透出。" },
    ],
    diagram: "glass",
    thumbTag: "玻璃示范",
    scored: true,
  },
  "material-05-assign:material-05-assign": {
    title: "给三件静物配材质",
    brief: "分别配石膏、陶、金属或玻璃。",
    walkthrough: [
      { before: "用", kbd: ["鼠标左键"], after: "逐个选中静物，按 N 打开材质属性。" },
      { before: "按参考图选表面：石膏偏哑、陶偏暖、金属反光。" },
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
    brief: "只横移前景，让两件分开、相切或重叠。",
    walkthrough: [
      { before: "选中前景，按", kbd: ["G"], after: "再按 X，左右移动。" },
      { before: "按你想要的关系停住，再点「检查这一步」。" },
    ],
    diagram: "overlap",
    thumbTag: "遮挡示范",
    scored: true,
  },
  "space-03-depth-of-field:space-03-depth-of-field": {
    title: "做出近实远虚",
    brief: "把焦点在中景前后移动，比较虚实。",
    walkthrough: [
      { before: "选中相机，在", kbd: ["N"], after: "侧栏的相机数据里打开「景深」。" },
      { before: "把对焦点放到中景，光圈调到 1.2 到 8 之间。" },
    ],
    diagram: "dof",
    thumbTag: "景深示范",
    scored: true,
  },
  "space-04-mark-layers:space-04-mark-layers": {
    title: "标出前中后三层",
    brief: "在自己的画面上圈出三件静物。",
    walkthrough: [
      { before: "用", kbd: ["鼠标左键"], after: "依次点前、中、后三件静物。" },
      { before: "再点一处让你看出前后的遮挡边线。" },
    ],
    diagram: "mark-layers",
    thumbTag: "分层示范",
    scored: true,
  },
  "space-05-finish:space-05-finish": {
    title: "交一张成图",
    brief: "选横幅或竖幅，让相机对准想保留的视角。",
    walkthrough: [
      { before: "选中相机按", kbd: ["R"], after: "调整方向，构图完整。" },
      { before: "按", kbd: ["F12"], after: "保存成图。" },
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
