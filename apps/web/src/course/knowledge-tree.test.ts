import { describe, expect, it } from "vitest";
import { pointsForUnit } from "./knowledge-tree";

/**
 * 「得」页只列知识树 points 里的点。没有取证来源、本轮不练的点在 deferredPoints，不出现在这里。
 */
describe("知识点取证来源", () => {
  it("构图只列两个有来源的点，主次与形体间距不在本页", () => {
    const points = pointsForUnit("composition");
    expect(points.map((point) => point.id)).toEqual([
      "sketch.composition.subject-scale",
      "sketch.composition.balance",
    ]);
    expect(points.every((point) => point.evidenceSources.length > 0)).toBe(true);
  });

  it("走进画室的两个知识点都有来源", () => {
    const points = pointsForUnit("studio");
    expect(points.every((point) => point.evidenceSources.length > 0)).toBe(true);
  });

  it("明暗只列本轮练到的两个知识点，都有来源", () => {
    const points = pointsForUnit("light");
    expect(points.map((point) => point.id)).toEqual([
      "sketch.light.cast-shadow",
      "sketch.light.value-structure",
    ]);
    expect(points.every((point) => point.evidenceSources.length > 0)).toBe(true);
  });

  it("未开放单元（透视、结构等）目前都是无来源，页面不应计入取证", () => {
    for (const unitId of ["perspective", "structure", "space", "creation"]) {
      const points = pointsForUnit(unitId);
      expect(points.every((point) => point.evidenceSources.length === 0)).toBe(true);
    }
  });
});
