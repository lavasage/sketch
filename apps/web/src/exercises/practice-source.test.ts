import { describe, expect, it } from "vitest";
import { practiceSourceLabel } from "./practice-source.js";

describe("practiceSourceLabel", () => {
  it("三种起点各有一句，预置不写成学生作品", () => {
    expect(practiceSourceLabel("previous-lesson")).toBe("承接上一关作品");
    expect(practiceSourceLabel("composition")).toBe("承接构图作品");
    expect(practiceSourceLabel("preset")).toBe("预置示范起点");
    expect(practiceSourceLabel(undefined)).toBe("");
  });
});