export const unitTitles = {
  studio: "走进画室", composition: "构图", perspective: "透视", structure: "结构",
  light: "光影", material: "材质", space: "空间", creation: "创作",
} as const;
export type UnitId = keyof typeof unitTitles;

/** 每个单元的正式练习顺序、分步 ID 与作业展示用的判分项名称。 */
type ExercisePlan = {
  lessonId: string;
  unit: UnitId;
  title: string;
  stepIds?: string[];
  terms?: Array<{ id: string; label: string }>;
};

/** 计划卡：大多数关没有分步 ID 或判分项名，只给前三项。 */
const plan = (
  lessonId: string,
  unit: UnitId,
  title: string,
  extra: Pick<ExercisePlan, "stepIds" | "terms"> = {},
): ExercisePlan => ({ lessonId, unit, title, ...extra });

const term = (id: string, label: string) => ({ id, label });

export const exercisePlans: ExercisePlan[] = [
  plan("studio-02-identify", "studio", "认一认静物", {
    stepIds: ["select", "front", "side", "top"],
    terms: [term("names", "当前选中的静物"), term("front", "正前方"), term("side", "右侧"), term("top", "上方")],
  }),
  plan("composition-00-place", "composition", "摆静物"),
  plan("composition-01-how-big", "composition", "主体多大"),
  plan("composition-02-where", "composition", "放在哪里"),
  plan("perspective-01-face", "perspective", "把建筑方盒转回一点透视", {
    terms: [term("face", "正面与相机的夹角小于 5°")],
  }),
  plan("perspective-02-corner", "perspective", "转到两点透视", {
    terms: [term("corner", "正面与相机的夹角在 30°～60°")],
  }),
  plan("perspective-03-pitch", "perspective", "俯拍建筑，观察竖线", {
    terms: [term("pitch", "竖向消失点在视口内"), term("framed", "建筑完整入画")],
  }),
  plan("perspective-04-ortho", "perspective", "切到正交视图对照"),
  plan("structure-01-lamp-frame", "structure", "完整台灯"),
  plan("structure-02-jar", "structure", "陶罐"),
  plan("structure-03-book", "structure", "一本书"),
  plan("structure-04-bull", "structure", "用基本体概括静物", {
    terms: [term("count", "用 1 到 3 个基本体"), term("fit", "外框接近所选静物")],
  }),
  plan("light-01-shadow-tile", "light", "投影往哪边伸"),
  plan("light-04-three-planes", "light", "分清三大面与投影", {
    stepIds: ["move-light", "mark-planes"],
    terms: [term("side", "主光在侧面")],
  }),
  plan("light-04-kinds", "light", "光的种类", {
    terms: [term("point", "记录同机位点光硬影"), term("area", "记录面光软影")],
  }),
  plan("light-06-real-source", "light", "用灯光表现窗边与桌前的静物", {
    terms: [term("type", "灯光种类"), term("direction", "来光高度"), term("energy", "灯光强度"), term("warmth", "灯光冷暖")],
  }),
  plan("light-07-contrast", "light", "强度与对比", {
    terms: [term("ratio", "辅光功率占主光的比例")],
  }),
  plan("material-01-value", "material", "深浅", { terms: [term("value", "底色已调深")] }),
  plan("material-02-roughness", "material", "粗糙与光滑", { terms: [term("roughness", "糙度已调高")] }),
  plan("material-03-metal", "material", "金属", { terms: [term("metallic", "金属度已调高")] }),
  plan("material-04-glass", "material", "玻璃", { terms: [term("transmission", "杯子的透射达到练习范围")] }),
  plan("material-05-assign", "material", "给静物配材质", {
    terms: [
      term("ceramic", "陶罐是哑光不透明的"),
      term("metal", "金属球带清楚的反光"),
      term("glass", "玻璃杯表面光滑并透光"),
      term("distinct", "三种材质参数各自不同"),
    ],
  }),
  plan("space-01-layers", "space", "摆出前、中、后三层", { terms: [term("order", "前、中、后由近到远")] }),
  plan("space-02-overlap", "space", "遮挡", { terms: [term("overlap", "书遮住罐身下部，罐口完整可见")] }),
  plan("space-03-depth-of-field", "space", "近实远虚", {
    terms: [term("focus", "对焦在中景"), term("enabled", "景深已打开"), term("aperture", "光圈在 1.2 到 8")],
  }),
  plan("space-04-mark-layers", "space", "标出三层"),
  plan("space-05-finish", "space", "交成图", {
    terms: [term("aspect", "画幅比例"), term("aligned", "相机对齐当前视角")],
  }),
  plan("creation-01", "creation", "静物创作结业实练", {
    stepIds: ["submit"],
  }),
];

export function plansForUnit(unit: string) {
  return exercisePlans.filter((item) => item.unit === unit);
}

type Check = { lessonId: string; attemptId: string; stepId?: string | undefined; passed: boolean };

// 最新记录在前，只认同一轮练习的检查结果。
export function latestCheck<T extends Check>(rows: readonly T[], lessonId: string, stepId: string) {
  const first = rows.find(row => row.lessonId === lessonId);
  if (!first?.stepId) return first;
  return rows.find(row => row.lessonId === lessonId && row.attemptId === first.attemptId && row.stepId === stepId);
}

// 按归档顺序回放。整章曾同时通过才解锁，之后的重练只影响本次成绩。
export function clearedUnits(history: readonly Check[]) {
  const cleared = new Set<UnitId>();
  const latest = new Map<string, { attempt: string; steps: Set<string> }>();
  const passed = new Set<string>();
  for (const row of history) {
    const plan = findPlan(row.lessonId);
    if (!plan || plan.unit === "creation" || cleared.has(plan.unit)) continue;
    let state = latest.get(row.lessonId);
    if (!state || state.attempt !== row.attemptId) {
      state = { attempt: row.attemptId, steps: new Set() };
      latest.set(row.lessonId, state);
    }
    const key = row.stepId ?? row.lessonId;
    if (row.passed) state.steps.add(key);
    else state.steps.delete(key);
    const complete = !row.stepId || !plan.stepIds
      ? row.passed && (!row.stepId || row.stepId === row.lessonId) : plan.stepIds.every(id => state.steps.has(id));
    if (!complete) {
      passed.delete(row.lessonId);
      continue;
    }
    passed.add(row.lessonId);
    if (plansForUnit(plan.unit).every(item => passed.has(item.lessonId))) cleared.add(plan.unit);
  }
  return cleared;
}

export function findPlan(lessonId: string) {
  return exercisePlans.find((item) => item.lessonId === lessonId);
}
