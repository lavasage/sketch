import { classroomReferenceGroups, type ReferenceGroup } from "./classroom-references";
import type { Reading, Unit } from "./course-data";

export const stepIds = ["learn", "practice", "gain"] as const;
export type StepId = (typeof stepIds)[number];

export type LearnPage =
  | { step: "learn"; kind: "reading"; item: Reading; references: readonly string[] }
  | { step: "learn"; kind: "question" }
  | ({ step: "learn"; kind: "reference" } & ReferenceGroup)
  | { step: "learn"; kind: "observation"; id: "perspective" | "material" }
  | { step: "learn"; kind: "predict"; title: string };

export type UnitPage = LearnPage | { step: "practice" } | { step: "gain" };

export function predictOf(unit: Unit) {
  return unit.steps.learn.predict;
}

export function learnPages(unit: Unit): LearnPage[] {
  const pages: LearnPage[] = unit.steps.learn.readings.map((item) => ({
    step: "learn",
    kind: "reading",
    item,
    references: "reference" in item ? (item.reference ?? []) : [],
  }));
  pages.push({ step: "learn", kind: "question" });
  for (const group of classroomReferenceGroups(unit.id)) {
    pages.push({ step: "learn", kind: "reference", ...group });
  }
  if (unit.id === "perspective" || unit.id === "material") {
    pages.push({ step: "learn", kind: "observation", id: unit.id });
  }
  const predict = predictOf(unit);
  if (predict) pages.push({ step: "learn", kind: "predict", title: predict.title });
  return pages;
}

export function stepPages(unit: Unit, step: StepId): UnitPage[] {
  return step === "learn" ? learnPages(unit) : [{ step }];
}

export function pagesForUnit(unit: Unit): UnitPage[] {
  return stepIds.flatMap((step) => stepPages(unit, step));
}

export function pagePosition(unit: Unit, step: StepId, page: number) {
  const pages = pagesForUnit(unit);
  const current = pages.findIndex((item) => item.step === step) + page + 1;
  const learnCount = pages.filter((item) => item.step === "learn").length;
  const label =
    step === "learn" ? `学 · 第 ${page + 1} / ${learnCount} 页`
      : step === "practice" ? "练 · 本课实操" : "得 · 本课收获";
  return { current, total: pages.length, label };
}

export function adjacentPage(unit: Unit, step: StepId, page: number, direction: -1 | 1) {
  const nextPage = page + direction;
  if (nextPage >= 0 && nextPage < stepPages(unit, step).length) return { step, page: nextPage };
  const neighbor = stepIds[stepIds.indexOf(step) + direction];
  if (!neighbor) return undefined;
  return { step: neighbor, page: direction === 1 ? 0 : stepPages(unit, neighbor).length - 1 };
}
