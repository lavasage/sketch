import manifest from "../../../../docs/design/course/course.manifest.json";
import skillsFile from "../../../../docs/design/course/skills.json";

/**
 * 课程数据的唯一来源：主仓 docs/design/course/。
 * 这里只做取用与派生，不写死单元、能力或文案。
 */

export type Unit = (typeof manifest)["units"][number];
export type Skill = (typeof skillsFile)["skills"][number];
export type Reading = NonNullable<Unit["steps"]>["read"][number];
export type Compare = NonNullable<Unit["steps"]>["compare"];

export const courseTitle = manifest.title;
export const drawingStages = manifest.drawingStages;
export const units = manifest.units;
export const skills = skillsFile.skills;
export const skillRules = skillsFile.rules;
// 清单记的是仓库内路径，网页要的是 public 下的 URL。
export const pptRoot = manifest.source.images.replace(/^apps\/web\/public/u, "");
export const librarySlides = manifest.library.slides;

/**
 * 当前已开放练习的关卡（开放名单只在这里定义）。
 * 单元完成、「得」页证据与目录计数都只按这份名单算；未开放的关卡不计入完成条件。
 * 后续 Leader 把开放状态收进课程清单后，改这里即可。
 */
export const openLessonIds: readonly string[] = [
  "studio-01-walk-around",
  "composition-01-how-big",
  "composition-02-where",
  "light-01-shadow-tile",
];

/** 单元在当前开放名单下的 do 关卡（只含已开放的）。 */
export function openDoLevels(unit: Unit): string[] {
  return (unit.steps?.do ?? [])
    .map((entry) => entry.level)
    .filter((level) => openLessonIds.includes(level));
}

const unitIndex = new Map(units.map((unit) => [unit.id, unit]));
const skillIndex = new Map(skills.map((skill) => [skill.id, skill]));

export function findUnit(id: string | undefined): Unit | undefined {
  return id ? unitIndex.get(id) : undefined;
}

export function findSkill(id: string): Skill | undefined {
  return skillIndex.get(id);
}

export function stageOrder(stageId: string | null | undefined): number {
  if (!stageId) return -1;
  return drawingStages.findIndex((stage) => stage.id === stageId);
}

/** 画纸完成度取已完成单元里最靠后的作画阶段。 */
export function furthestStage(completedUnitIds: readonly string[]) {
  const reached = completedUnitIds.reduce((best, id) => {
    const unit = findUnit(id);
    return Math.max(best, stageOrder(unit?.advancesTo));
  }, -1);
  return {
    index: reached,
    stage: drawingStages[reached],
    next: drawingStages[reached + 1],
  };
}

/** 下一单元按作画顺序取第一个未完成单元；B/C 期单元不阻断 A 期课程。 */
export function nextUnit(completedUnitIds: readonly string[]): Unit | undefined {
  const aPhase = units.filter((unit) => unit.phase === "A");
  return aPhase.find((unit) => !completedUnitIds.includes(unit.id)) ?? aPhase[0];
}

export function imageForSlide(image: string | null | undefined): string | undefined {
  return image ? `${pptRoot}${image}` : undefined;
}

/**
 * P0-33 交付的关卡静态图。清单里只写原文件名，文件放在 public/blender-lessons/levels/。
 * 名单显式列出并在构建期对齐，避免把课件页图片错指到关卡目录。
 */
export const levelAssetsRoot = "/blender-lessons/levels";
const levelAssetNames = new Set([
  "still-life-outline.jpg",
  "still-life-structure.jpg",
  "still-life-value.jpg",
  "still-life-space.jpg",
  "still-life-finish.jpg",
  "studio-view-front.jpg",
  "studio-view-oblique.jpg",
  "studio-view-side.jpg",
  "composition-small.jpg",
  "composition-fit.jpg",
  "composition-full.jpg",
]);

/** 课程图：关卡图走 public 关卡目录，课件页图仍走 PPT 图片根。 */
export function imageForCourseImage(image: string | null | undefined): string | undefined {
  if (!image) return undefined;
  return levelAssetNames.has(image) ? `${levelAssetsRoot}/${image}` : `${pptRoot}${image}`;
}
