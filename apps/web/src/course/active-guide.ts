import type { ActiveGuide } from "../../../../services/local-connector/src/connector/active-guide";
import { requestLocal } from "../blender-classroom-live";
import type { Unit } from "./course-data";
import { guideText, type DoStep } from "./unified-do-steps";

export function guideForStep(
  unit: Pick<Unit, "title" | "index">,
  step: DoStep,
  stepIndex: number,
  totalSteps: number,
  styleLabel?: string,
): ActiveGuide {
  return {
    unitTitle: `${String(unit.index + 1).padStart(2, "0")} ${unit.title}`,
    stepNumber: stepIndex + 1,
    totalSteps,
    title: step.title,
    brief: step.brief,
    tips: step.walkthrough.map(guideText),
    ...(step.demoCaption ? { demoCaption: step.demoCaption } : {}),
    ...(styleLabel ? { styleLabel } : {}),
  };
}

let writes: Promise<unknown> = Promise.resolve();

/** Preserve order across unit remounts and skip obsolete guidance waiting behind a request. */
export function publishActiveGuide(guide: ActiveGuide, isCurrent: () => boolean) {
  const write = writes.then(() => isCurrent()
    ? requestLocal("/active-guide", { ...guide })
    : undefined);
  writes = write.catch(() => undefined);
  return write;
}
