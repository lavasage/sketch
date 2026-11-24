import { describe, expect, it } from "vitest";
import { resumeHash, type ResumePlace } from "./resume-page.js";

describe("resumeHash", () => {
  it("第一页不带页码，后面的页带页码", () => {
    const first: ResumePlace = { unitId: "space", step: "do", page: 0 };
    const later: ResumePlace = { unitId: "space", step: "do", page: 2 };
    expect(resumeHash(first)).toBe("#/unit/space/do");
    expect(resumeHash(later)).toBe("#/unit/space/do/2");
  });
});
