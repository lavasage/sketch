import { unitTitles } from "./plan.ts";
import { practiceStyleGroup, styledStep } from "./practice-styles.ts";
import { guideText, unifiedDoSteps } from "./unified-do-steps.ts";
import type { ActiveGuide } from "../connector/active-guide.ts";

const overlap = [
  { id: "apart", label: "分开", intent: "apart" },
  { id: "overlap", label: "轻挡中景", intent: "overlap" },
];

export const cards = Object.entries(unitTitles).flatMap(([unit, title], i) => {
  const steps = unifiedDoSteps(unit);
  return steps.map((step, j) => ({
    step, unitTitle: String(i + 1).padStart(2, "0") + " " + title,
    stepNumber: j + 1, totalSteps: steps.length,
    choices: step.lessonId === "space-02-overlap" ? overlap : practiceStyleGroup(step.lessonId)?.options ?? [],
  }));
});
export const menu = cards.map(({ step, unitTitle, choices }) => ({
  unitTitle, title: step.title, choices: choices.map(option => option.label),
  form: step.unit === "creation" ? step.stepId : "",
  labels: step.annotateLabels?.map(mark => mark.label),
}));

export function nativeGuide(index: number, choice: number): ActiveGuide {
  const { step, unitTitle, stepNumber, totalSteps, choices } = cards[index]!;
  const variant = styledStep(step, practiceStyleGroup(step.lessonId)?.options[choice]);
  const tips = variant.walkthrough.map(guideText);
  let brief = variant.brief;
  if (step.lessonId === "space-02-overlap") {
    tips[0] = "在视口顶栏选择摆法。没看到相机框就按小键盘 0。选前景书，按 G 再按 X 左右移动。";
  } else if (step.annotate) {
    brief = "按顺序点选" + step.annotateLabels!.map(mark => mark.label).join("、") + "。";
    const start = step.unit === "light" ? [tips[0]!] : [];
    tips.splice(0, tips.length, ...start, "没看到相机框就按小键盘 0。点「开始标注」，再点「在图上标记」。",
      brief + "退格撤销，回车检查。");
  }
  const label = choices[choice]?.label;
  return {
    unitTitle, stepNumber, totalSteps, title: step.title, brief, tips,
    ...(label ? { styleLabel: label } : {}),
  };
}
