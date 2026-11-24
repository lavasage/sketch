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

function unitSteps(unit: Unit) {
  return "steps" in unit ? unit.steps : undefined;
}

/**
 * 已开放的关卡：课程清单 `steps.do` 里的就是开放的。
 * `steps.doLater` 不在这里，单元完成和「得」页都不算它们。
 */
export function openDoLevels(unit: Unit): string[] {
  return (unitSteps(unit)?.do ?? []).map((entry) => entry.level);
}

export const openLessonIds: readonly string[] = units.flatMap((unit) => openDoLevels(unit));

/**
 * 单元能不能进：01–07 全部核心教学单元开放；08 赏析与创作按规划保持待开放。
 */
export function unitAvailability(unit: Unit): "open" | "building" | "locked" {
  if (unit.id !== "creation") return "open";
  return unit.steps ? "building" : "locked";
}

/** 顶部进度条与首页目录列出的单元：01–07（赏析与创作暂不进进度条）。 */
export const progressUnits = units.filter((unit) => unit.id !== "creation");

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
  "structure-line-and-value.svg",
  "structure-simplification.svg",
  "structure-lamp-contact-close.svg",
  "structure-jar-rim-close.svg",
  "structure-book-detail-close.svg",
  "structure-transfer.svg",
]);

/** 课程图：关卡图走 public 关卡目录，课件页图仍走 PPT 图片根。 */
export function imageForCourseImage(image: string | null | undefined): string | undefined {
  if (!image) return undefined;
  return levelAssetNames.has(image) ? `${levelAssetsRoot}/${image}` : `${pptRoot}${image}`;
}
