import type { UnitId } from "./contracts";

/** 每个单元的正式练习顺序、分步 ID 与作业展示用的判分项名称。 */
export type ExercisePlan = {
  lessonId: string;
  unit: UnitId;
  title: string;
  stepIds?: string[];
  terms?: Array<{ id: string; label: string }>;
};

export const exercisePlans: ExercisePlan[] = [
  {
    lessonId: "studio-02-identify",
    unit: "studio",
    title: "认一认静物",
    stepIds: ["select", "front", "side", "top"],
    terms: [
      { id: "names", label: "当前选中的静物" },
      { id: "front", label: "正前方" },
      { id: "side", label: "右侧" },
      { id: "top", label: "上方" },
    ],
  },
  {
    lessonId: "composition-00-place",
    unit: "composition",
    title: "摆静物",
  },
  {
    lessonId: "composition-01-how-big",
    unit: "composition",
    title: "主体多大",
  },
  {
    lessonId: "composition-02-where",
    unit: "composition",
    title: "放在哪里",
  },
  {
    lessonId: "perspective-00-box",
    unit: "perspective",
    title: "把方盒摆上台",
    stepIds: ["add", "size"],
    terms: [
      { id: "size", label: "木箱约 24×16×14 厘米" },
    ],
  },
  {
    lessonId: "perspective-01-face",
    unit: "perspective",
    title: "一点透视",
    terms: [
      { id: "face", label: "正面与相机的夹角小于 5°" },
    ],
  },
  {
    lessonId: "perspective-02-corner",
    unit: "perspective",
    title: "两点透视",
    terms: [
      { id: "corner", label: "正面与相机的夹角在 30°～60°" },
    ],
  },
  {
    lessonId: "perspective-03-pitch",
    unit: "perspective",
    title: "三点透视",
    terms: [
      { id: "pitch", label: "相机俯仰大于 15°" },
    ],
  },
  {
    lessonId: "perspective-04-ortho",
    unit: "perspective",
    title: "正交对照",
  },
  {
    lessonId: "structure-01-lamp-frame",
    unit: "structure",
    title: "完整台灯",
  },
  {
    lessonId: "structure-02-jar",
    unit: "structure",
    title: "陶罐",
  },
  {
    lessonId: "structure-03-book",
    unit: "structure",
    title: "一本书",
  },
  {
    lessonId: "structure-04-bull",
    unit: "structure",
    title: "用基本体概括静物",
    terms: [
      { id: "count", label: "用 1 到 3 个基本体" },
      { id: "fit", label: "外框接近所选静物" },
    ],
  },
  {
    lessonId: "light-01-shadow-tile",
    unit: "light",
    title: "投影往哪边伸",
  },
  {
    lessonId: "light-04-three-planes",
    unit: "light",
    title: "分清三大面与投影",
    stepIds: ["move-light", "mark-planes"],
    terms: [
      { id: "side", label: "主光在侧面" },
    ],
  },
  {
    lessonId: "light-04-kinds",
    unit: "light",
    title: "光的种类",
    terms: [
      { id: "type", label: "当前灯型" },
      { id: "energy", label: "灯光强度" },
      { id: "size", label: "光源大小" },
    ],
  },
  {
    lessonId: "light-06-real-source",
    unit: "light",
    title: "模拟真实光源",
    terms: [
      { id: "type", label: "灯光种类" },
      { id: "direction", label: "来光高度" },
      { id: "energy", label: "灯光强度" },
      { id: "warmth", label: "灯光冷暖" },
    ],
  },
  {
    lessonId: "light-07-contrast",
    unit: "light",
    title: "强度与对比",
    terms: [
      { id: "ratio", label: "辅光功率占主光的比例" },
    ],
  },
  {
    lessonId: "material-01-value",
    unit: "material",
    title: "深浅",
    terms: [
      { id: "value", label: "底色已调深" },
    ],
  },
  {
    lessonId: "material-02-roughness",
    unit: "material",
    title: "粗糙与光滑",
    terms: [
      { id: "roughness", label: "粗糙度已调高" },
    ],
  },
  {
    lessonId: "material-03-metal",
    unit: "material",
    title: "金属",
    terms: [
      { id: "metallic", label: "金属度已调高" },
    ],
  },
  {
    lessonId: "material-04-glass",
    unit: "material",
    title: "玻璃",
    terms: [
      { id: "transmission", label: "杯子的透射达到练习范围" },
    ],
  },
  {
    lessonId: "material-05-assign",
    unit: "material",
    title: "给静物配材质",
    terms: [
      { id: "ceramic", label: "陶罐是哑光不透明的" },
      { id: "metal", label: "金属球带清楚的反光" },
      { id: "glass", label: "玻璃杯表面光滑并透光" },
      { id: "distinct", label: "三种材质参数各自不同" },
    ],
  },
  {
    lessonId: "space-01-layers",
    unit: "space",
    title: "摆出前、中、后三层",
    terms: [
      { id: "order", label: "前、中、后由近到远" },
    ],
  },
  {
    lessonId: "space-02-overlap",
    unit: "space",
    title: "遮挡",
    terms: [
      { id: "overlap", label: "遮挡关系达到所选意图" },
    ],
  },
  {
    lessonId: "space-03-depth-of-field",
    unit: "space",
    title: "近实远虚",
    terms: [
      { id: "focus", label: "对焦在中景" },
      { id: "enabled", label: "景深已打开" },
      { id: "aperture", label: "光圈在 1.2 到 8" },
    ],
  },
  {
    lessonId: "space-04-mark-layers",
    unit: "space",
    title: "标出三层",
  },
  {
    lessonId: "space-05-finish",
    unit: "space",
    title: "交成图",
    terms: [
      { id: "aspect", label: "画幅比例" },
      { id: "aligned", label: "相机对齐当前视角" },
    ],
  },
  {
    lessonId: "creation-01",
    unit: "creation",
    title: "静物创作结业实练",
    stepIds: ["theme", "compose", "contrast", "submit"],
    terms: [
      { id: "subjects", label: "三件可见静物" },
      { id: "framing", label: "前后层次与画框留白" },
      { id: "lighting", label: "主辅光的强弱关系" },
      { id: "materials", label: "两种表面的质感对比" },
    ],
  },
];

export function plansForUnit(unit: string) {
  return exercisePlans.filter((plan) => plan.unit === unit);
}

export function findPlan(lessonId: string) {
  return exercisePlans.find((plan) => plan.lessonId === lessonId);
}
