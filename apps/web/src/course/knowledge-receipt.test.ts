import { expect, it } from "vitest";
import { units } from "./course-data";
import { evidenceFromHomework, masteryEvidence, previousMiss } from "./knowledge";
import { pointsForUnit, practiceIndexForPoint } from "./knowledge-tree";
import { unifiedDoSteps } from "./unified-do-steps";

const lessonId = "perspective-02-corner";
const pointId = "sketch.perspective.two-point";
const record = (n: number, passed: boolean) => ({
  lessonId,
  stepId: lessonId,
  attemptId: "perspective",
  commandId: `check-${n}`,
  homeworkId: `hw-${n}`,
  savedAt: new Date(n * 1000).toISOString(),
  passed,
  frameUrl: `/frame-${n}`,
  terms: [{ id: "corner", hit: passed ? 1 : 0 }],
});

it("修正通过、再练失手后仍保留一次达成，比较的是通过前同一步的失败原图", () => {
  const evidence = evidenceFromHomework([record(3, false), record(2, true), record(1, false)]);
  const earned = masteryEvidence(pointId, evidence)!;
  expect(earned).toMatchObject({ homeworkId: "hw-2", frameUrl: "/frame-2", passed: true });
  expect(previousMiss(earned, evidence)).toMatchObject({
    homeworkId: "hw-1",
    frameUrl: "/frame-1",
    passed: false,
  });
  const independentAttempt = evidenceFromHomework([{ ...record(1, false), attemptId: "other-box" }]);
  expect(previousMiss(earned, independentAttempt)).toBeUndefined();
  const again = evidenceFromHomework([record(4, true), record(4, true)]);
  expect(masteryEvidence(pointId, [...evidence, ...again])?.homeworkId).toBe("hw-4");
  expect(
    evidenceFromHomework([{ ...record(5, true), available: false }])[0]?.frameUrl,
  ).toBeUndefined();
});

it("每项知识都有本课实际练习目标，同关多步选择与知识点对应的一步", () => {
  for (const unit of units) {
    const steps = unifiedDoSteps(unit.id);
    for (const point of pointsForUnit(unit.id)) {
      expect(steps[practiceIndexForPoint(unit.id, point)], point.id).toBeDefined();
    }
  }
  const target = (unit: string, point: string) => {
    const knowledge = pointsForUnit(unit).find((item) => item.id === point)!;
    return unifiedDoSteps(unit)[practiceIndexForPoint(unit, knowledge)]?.stepId;
  };
  expect(target("studio", "sketch.studio.viewpoint")).toBe("side");
  expect(target("creation", "sketch.creation.still-life-review")).toBe("submit");
  expect(target("perspective", pointId)).toBe("perspective-02-corner");
});
