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
