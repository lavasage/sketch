/**
 * 一个单元的页序。文案和顺序都从课程清单来，网页不另写一页。
 * 「看」里的参考组仍由 classroom-references 声明；P0-49 再改成清单挂载。
 */

import { classroomReferenceGroups } from "./classroom-references";
import type { Unit } from "./course-data";
import { pointsForUnit } from "./knowledge-tree";
import { plansForUnit } from "../exercises/plan";
import type { UnitId } from "../exercises/contracts";

export type StepId = "read" | "look" | "do" | "compare" | "gain";

/**
 * 体积观察（《公牛图》）归结构单元，本轮三个已开放单元都不显示。
 * 材质观察本轮不挂在明暗。透视单元仍保留自己的观察模块。
 */
const observationIds: Partial<Record<string, readonly string[]>> = {
  perspective: ["perspective"],
  material: ["material"],
};

export type PredictCopy = {
  image: string;
  title: string;
  lead: string;
  prompt: string;
  options: readonly string[];
  saved: string;
  transition: string;
};

export type ReflectCopy = {
  prompt: string;
  template: string;
  selfCheck: readonly string[];
};

export type ReadPage = {
  step: "read";
  title: string;
  references: readonly string[];
  hasSlideImage: boolean;
};

export type LookPage =
  | { step: "look"; kind: "question" }
  | { step: "look"; kind: "reference"; title: string; ids: readonly string[] }
  | { step: "look"; kind: "observation"; id: string }
  | { step: "look"; kind: "predict"; title: string };

export type ComparePage =
  { step: "compare"; kind: "images" } | { step: "compare"; kind: "reflect"; title: string };

export type GainPage = { step: "gain"; kind: "tools" | "knowledge" };

export type DoPage = { step: "do"; lessonId?: string };
export type UnitPage = ReadPage | LookPage | DoPage | ComparePage | GainPage;

/** 已有正式练习组件的单元，「做」是一页，由组件自己切关。 */
const liveDoUnits = new Set(["studio", "composition", "structure", "light"]);

/** 没有正式练习组件的单元：按练习规划逐页列出计划练习。 */
export function plannedDoLessons(unit: Unit): string[] {
  const live = plansForUnit(unit.id as UnitId)
    .filter((plan) => plan.status === "live")
    .map((plan) => plan.lessonId);
  if (unit.id === "light" || unit.id === "studio") return live;
  if (liveDoUnits.has(unit.id)) return [];
  return live;
}

function stepsOf(unit: Unit) {
  return "steps" in unit ? unit.steps : undefined;
}

export function predictOf(unit: Unit): PredictCopy | undefined {
  const predict = stepsOf(unit)?.predict as Partial<PredictCopy> | undefined;
  if (!predict || typeof predict.prompt !== "string" || !Array.isArray(predict.options)) {
    return undefined;
  }
  const options = predict.options.filter((item): item is string => typeof item === "string");
  if (options.length < 2) return undefined;
  return {
    image: typeof predict.image === "string" ? predict.image : "",
    title: typeof predict.title === "string" ? predict.title : "",
    lead: typeof predict.lead === "string" ? predict.lead : "",
    prompt: predict.prompt,
    options,
    saved: typeof predict.saved === "string" ? predict.saved : "预测已记下。",
    transition: typeof predict.transition === "string" ? predict.transition : "",
  };
}

export function recallOf(unit: Unit): string | undefined {
  const recall = (stepsOf(unit)?.compare as { recall?: unknown } | undefined)?.recall;
  return typeof recall === "string" ? recall : undefined;
}

export function reflectOf(unit: Unit): ReflectCopy | undefined {
  const reflect = (stepsOf(unit)?.compare as { reflect?: Partial<ReflectCopy> } | undefined)
    ?.reflect;
  if (!reflect || typeof reflect.prompt !== "string") return undefined;
  const selfCheck = Array.isArray(reflect.selfCheck)
    ? reflect.selfCheck.filter((item): item is string => typeof item === "string")
    : [];
  return {
    prompt: reflect.prompt,
    template: typeof reflect.template === "string" ? reflect.template : "",
    selfCheck,
  };
}

export function referenceIdsOf(item: object): string[] {
  if (!("reference" in item) || !Array.isArray(item.reference)) return [];
  return item.reference.filter((id): id is string => typeof id === "string");
}

export function readPages(unit: Unit): ReadPage[] {
  const read = stepsOf(unit)?.read ?? [];
  return read.map((item) => ({
    step: "read",
    title: item.title,
    references: referenceIdsOf(item),
    hasSlideImage: Boolean(item.image),
  }));
}

export function observationIdsFor(unitId: string): readonly string[] {
  return observationIds[unitId] ?? [];
}

export function lookPages(unit: Unit): LookPage[] {
  const pages: LookPage[] = [];
  if (stepsOf(unit)?.look) pages.push({ step: "look", kind: "question" });
  for (const group of classroomReferenceGroups(unit.id, "look")) {
    pages.push({ step: "look", kind: "reference", title: group.title, ids: group.ids });
  }
  for (const id of observationIdsFor(unit.id)) {
    pages.push({ step: "look", kind: "observation", id });
  }
  const predict = predictOf(unit);
  if (predict) pages.push({ step: "look", kind: "predict", title: predict.title });
  return pages;
}

export function comparePages(unit: Unit): ComparePage[] {
  const pages: ComparePage[] = [{ step: "compare", kind: "images" }];
  const reflect = reflectOf(unit);
  if (reflect) pages.push({ step: "compare", kind: "reflect", title: reflect.prompt });
  return pages;
}

export function gainPages(unit: Unit): GainPage[] {
  const pages: GainPage[] = [{ step: "gain", kind: "tools" }];
  if (pointsForUnit(unit.id).length > 0) pages.push({ step: "gain", kind: "knowledge" });
  return pages;
}

export function doPages(unit: Unit): DoPage[] {
  const planned = plannedDoLessons(unit);
  return planned.length > 0
    ? planned.map((lessonId) => ({ step: "do" as const, lessonId }))
    : [{ step: "do" }];
}

export function pagesForUnit(unit: Unit): UnitPage[] {
  const read = readPages(unit);
  const look = lookPages(unit);
  return [
    ...(read.length > 0
      ? read
      : [{ step: "read" as const, title: "", references: [], hasSlideImage: false }]),
    ...(look.length > 0 ? look : [{ step: "look" as const, kind: "question" as const }]),
    ...doPages(unit),
    ...comparePages(unit),
    ...gainPages(unit),
  ];
}

export function stepPages(unit: Unit, step: StepId): UnitPage[] {
  return pagesForUnit(unit).filter((page) => page.step === step);
}
