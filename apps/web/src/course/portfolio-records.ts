import { isGraduationWork as graduation } from "../exercises/creation";
import type { HomeworkEntry } from "../blender-classroom-live";
import { findPlan } from "../exercises/plan";
import { openDoLevels, type Unit } from "./course-data";
import { lessonIdsForUnit } from "./knowledge-tree";
import { unifiedDoSteps } from "./unified-do-steps";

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
