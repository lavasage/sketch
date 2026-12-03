import { isGraduationWork as graduation } from "../exercises/creation";
import type { HomeworkEntry } from "../blender-classroom-live";
import { findPlan } from "../exercises/plan";
import { openDoLevels, type Unit } from "./course-data";
import { lessonIdsForUnit } from "./knowledge-tree";
import { unifiedDoSteps } from "./unified-do-steps";
import { practiceStyleGroup, styleFromRecord } from "./practice-styles";

export { graduation };

export function lessonPassed(lessonId: string, records: readonly HomeworkEntry[]) {
  const passed = records.filter((entry) => entry.lessonId === lessonId && entry.passed);
  if (lessonId === "creation-01") return passed.some(graduation);
  if (passed.some((entry) => !entry.stepId)) return true;
  const plan = findPlan(lessonId);
  if (!plan) return false;
  const required = unifiedDoSteps(plan.unit).filter(
    (step) => step.lessonId === lessonId && step.scored,
  );
  const byAttempt = new Map<string, Set<string>>();
  for (const entry of passed) {
    const steps = byAttempt.get(entry.attemptId) ?? new Set<string>();
    if (entry.stepId) steps.add(entry.stepId);
    byAttempt.set(entry.attemptId, steps);
  }
  return (
    required.length > 0 &&
    [...byAttempt.values()].some((steps) => required.every((step) => steps.has(step.stepId)))
  );
}

export function orderedWork(unit: Unit, records: readonly HomeworkEntry[]) {
  const lessons = [...openDoLevels(unit), ...lessonIdsForUnit(unit.id)];
  return records
    .filter((row) => lessons.includes(row.lessonId))
    .sort((a, b) => Date.parse(b.savedAt) - Date.parse(a.savedAt));
}

/** 作业按新到旧排列；单关续练沿用最近一次尝试的步骤记录。 */
export function nextPracticeStep(
  unit: Unit,
  passedLessons: readonly string[],
  rows: readonly HomeworkEntry[],
) {
  const lessonId = openDoLevels(unit).find((id) => !passedLessons.includes(id));
  if (!lessonId) return undefined;
  const latestAttempt = rows.find((row) => row.lessonId === lessonId)?.attemptId;
  const passedSteps = new Set(
    rows
      .filter(
        (row) =>
          row.lessonId === lessonId &&
          row.attemptId === latestAttempt &&
          row.passed &&
          (row.lessonId !== "creation-01" || row.stepId !== "submit" || graduation(row)),
      )
      .map((row) => row.stepId),
  );
  const steps = unifiedDoSteps(unit.id);
  const index = steps.findIndex(
    (step) => step.lessonId === lessonId && step.scored && !passedSteps.has(step.stepId),
  );
  const step = steps[index];
  return step && { index, title: step.title };
}

/** Only frameUrl identifies the student's actual viewport. Legacy image.url can point to a render. */
export function checkFrame(row: HomeworkEntry) {
  const plan = findPlan(row.lessonId);
  return {
    at: row.savedAt,
    lessonId: row.lessonId,
    stepId: row.stepId ?? (plan && !plan.stepIds ? plan.lessonId : undefined),
    attemptId: row.attemptId,
    homeworkId: row.homeworkId,
    passed: row.passed,
    frameUrl: row.available === false ? undefined : (row.frameUrl ?? undefined),
    terms: row.terms ?? undefined,
    intentId: row.intentId,
    cameraView: row.cameraView,
    reflection: row.creation?.reflection,
  };
}

export type CheckFrame = {
  at: string;
  lessonId?: string | undefined;
  stepId?: string | undefined;
  attemptId?: string | undefined;
  homeworkId?: string | undefined;
  passed: boolean;
  frameUrl?: string | undefined;
  terms?: HomeworkEntry["terms"] | undefined;
  intentId?: HomeworkEntry["intentId"] | undefined;
  cameraView?: string | undefined;
  reflection?: string | undefined;
};

/** The connector exposes one local student's archive. Two different exercises never form a pair. */
export function earlierFrame<T extends CheckFrame>(current: T, frames: readonly T[]) {
  const eligible = frames
    .filter(
      (row) =>
        row.lessonId === current.lessonId &&
        row.stepId === current.stepId &&
        row.homeworkId !== current.homeworkId &&
        Date.parse(row.at) < Date.parse(current.at) &&
        row.frameUrl &&
        row.frameUrl !== current.frameUrl,
    )
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const sameAttempt = eligible.filter((row) => row.attemptId === current.attemptId);
  const group = practiceStyleGroup(current.lessonId);
  if (group || (current.lessonId === "creation-01" && current.stepId === "contrast")) {
    // A missing camera reading in an old record can still be reviewed individually.
    const sameView = sameAttempt.filter(row => current.cameraView && row.cameraView === current.cameraView);
    const selected = styleFromRecord(current.lessonId, current.intentId);
    const otherStyle = selected && sameView.find(row => {
      const earlier = styleFromRecord(row.lessonId, row.intentId);
      return row.passed && earlier && earlier.id !== selected.id;
    });
    return otherStyle || sameView[0];
  }
  return (
    (current.passed && sameAttempt.find((row) => !row.passed)) || sameAttempt[0] || eligible[0]
  );
}

/** 提交命令可能只产出 PNG 和工程，此时展示本次创作在提交前保存的最近一张操作原图。 */
export function processOf(row: HomeworkEntry, rows: readonly HomeworkEntry[]) {
  if (!graduation(row) || checkFrame(row).frameUrl) return row;
  return (
    rows
      .filter(
        (item) =>
          item.lessonId === row.lessonId &&
          item.attemptId === row.attemptId &&
          Date.parse(item.savedAt) <= Date.parse(row.savedAt) &&
          checkFrame(item).frameUrl,
      )
      .sort((a, b) => Date.parse(b.savedAt) - Date.parse(a.savedAt))[0] ?? row
  );
}

export function graduationSource(row: HomeworkEntry, space: readonly HomeworkEntry[]) {
  const id = row.creation?.sourceHomeworkId;
  if (!id || !graduation(row)) return undefined;
  return space.find(
    (item) =>
      item.homeworkId === id &&
      item.lessonId === "space-05-finish" &&
      (!item.stepId || item.stepId === item.lessonId) &&
      item.passed,
  );
}

export function practiceIndex(row: Pick<CheckFrame, "lessonId" | "stepId">, unitId: string) {
  const steps = unifiedDoSteps(unitId);
  return steps.findIndex(
    (step) => step.lessonId === row.lessonId && (!row.stepId || step.stepId === row.stepId),
  );
}

export function imageOf(row: HomeworkEntry) {
  if (graduation(row)) return row.creation?.renderUrl;
  if (row.available === false || row.imageState === "missing") return undefined;
  return row.frameUrl || row.image?.url;
}

export function coverOf(rows: readonly HomeworkEntry[], failed: ReadonlySet<string>) {
  const readable = (row: HomeworkEntry) => {
    const url = imageOf(row);
    return row.passed && url && !failed.has(url);
  };
  return rows.find((row) => graduation(row) && readable(row)) ?? rows.find(readable) ?? rows[0];
}

export function workTitle(row: HomeworkEntry) {
  const plan = findPlan(row.lessonId);
  if (plan && row.stepId) {
    const step = unifiedDoSteps(plan.unit).find(
      (item) => item.lessonId === row.lessonId && item.stepId === row.stepId,
    );
    if (step) return step.title;
  }
  return plan?.title ?? "课堂作业";
}

export function workDate(time: string) {
  return new Date(time).toLocaleString("zh-CN", {
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}
