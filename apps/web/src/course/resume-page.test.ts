import { describe, expect, it } from "vitest";
import { normalizeResume, placeFromHash, resumeHash, type ResumePlace } from "./resume-page.js";

describe("resumeHash", () => {
  it("第一页不带页码，后面的页带页码", () => {
    const first: ResumePlace = { unitId: "space", step: "do", page: 0 };
    const later: ResumePlace = { unitId: "space", step: "do", page: 2 };
    expect(resumeHash(first)).toBe("#/unit/space/do");
    expect(resumeHash(later)).toBe("#/unit/space/do/2");
  });
});

describe("课程书签", () => {
  it("为已取消的 01 比页恢复有效读页，限制越界页码", () => {
    expect(normalizeResume(placeFromHash("#/unit/studio/compare")!)).toEqual({
      unitId: "studio",
      step: "read",
      page: 0,
    });
    const clamped = normalizeResume(placeFromHash("#/unit/light/look/999")!);
    expect(clamped).toEqual({ unitId: "light", step: "look", page: 0 });
    expect(clamped).toEqual(normalizeResume(placeFromHash("#/unit/light/look/1000")!));
  });

  it("创作支持续学，未知单元回到首页", () => {
    expect(normalizeResume(placeFromHash("#/unit/creation/do")!)).toEqual({ unitId: "creation", step: "do", page: 0 });
    expect(normalizeResume(placeFromHash("#/unit/unknown/do")!)).toBeUndefined();
  });
});
