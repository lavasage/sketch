import type { UnitId } from "./contracts";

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
  plan("perspective-03-pitch", "perspective", "抬高或压低视线", {
    terms: [term("pitch", "相机俯仰大于 15°")],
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
  plan("light-06-real-source", "light", "模拟真实光源", {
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
  plan("space-02-overlap", "space", "遮挡", { terms: [term("overlap", "遮挡关系达到所选意图")] }),
  plan("space-03-depth-of-field", "space", "近实远虚", {
    terms: [term("focus", "对焦在中景"), term("enabled", "景深已打开"), term("aperture", "光圈在 1.2 到 8")],
  }),
  plan("space-04-mark-layers", "space", "标出三层"),
  plan("space-05-finish", "space", "交成图", {
    terms: [term("aspect", "画幅比例"), term("aligned", "相机对齐当前视角")],
  }),
  plan("creation-01", "creation", "静物创作结业实练", {
    stepIds: ["theme", "compose", "contrast", "submit"],
    terms: [term("artist-statement", "完成自评与主题创作说明")],
  }),
];

export function plansForUnit(unit: string) {
  return exercisePlans.filter((item) => item.unit === unit);
}

export function findPlan(lessonId: string) {
  return exercisePlans.find((item) => item.lessonId === lessonId);
}
