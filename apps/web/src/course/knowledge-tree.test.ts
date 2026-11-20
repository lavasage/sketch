import { describe, expect, it } from "vitest";
import { pointsForUnit } from "./knowledge-tree";

/**
 * 「得」页按知识树显示知识点。没有取证来源的点不能承诺「做完就会出现」，
 * 页面要如实标成「还没接入取证」，并且计数只按有来源的点算。
 */
describe("知识点取证来源", () => {
  it("构图有一个知识点还没有取证来源（第三点「主次与形体间距」）", () => {
    const points = pointsForUnit("composition");
    const unsourced = points.filter((point) => point.evidenceSources.length === 0);
    expect(points).toHaveLength(3);
    expect(unsourced.map((point) => point.id)).toEqual(["sketch.composition.visual-hierarchy"]);
  });

  it("走进画室的两个知识点都有来源", () => {
    const points = pointsForUnit("studio");
    expect(points.every((point) => point.evidenceSources.length > 0)).toBe(true);
  });

  it("明暗五个知识点里有四个有来源", () => {
    const points = pointsForUnit("light");
    const sourced = points.filter((point) => point.evidenceSources.length > 0);
    expect(points).toHaveLength(5);
    expect(sourced).toHaveLength(4);
  });

  it("未开放单元（透视、结构等）目前都是无来源，页面不应计入取证", () => {
    for (const unitId of ["perspective", "structure", "space", "creation"]) {
      const points = pointsForUnit(unitId);
      expect(points.every((point) => point.evidenceSources.length === 0)).toBe(true);
    }
  });
});
