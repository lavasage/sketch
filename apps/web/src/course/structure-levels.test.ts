import { describe, expect, it } from "vitest";
import { structureLevels } from "./structure-levels";

describe("结构三关步骤卡", () => {
  const levels = structureLevels();

  it("台灯、陶罐、书按标定顺序出现", () => {
    expect(levels.map((level) => level.id)).toEqual([
      "structure-01-lamp-frame",
      "structure-02-jar",
      "structure-03-book",
    ]);
  });

  it("台灯第一步只核对底座的尺寸和位置", () => {
    const first = levels[0]?.steps?.[0];
    expect(first?.setupRoles).toEqual(["lamp-base"]);
    expect(first?.setupFields).toEqual(["dimensions"]);
    expect(first?.hint).toContain("N 面板");
  });

  it("对齐、环切和倒角不按绝对坐标或网格判通过", () => {
    const align = levels[0]?.steps?.[2];
    const loop = levels[1]?.steps?.[1];
    const bevel = levels[2]?.steps?.[1];
    expect(align?.setupFields).toBeUndefined();
    expect(align?.pendingNote).toContain("绝对坐标");
    expect(loop?.pendingNote).toContain("不能判通过");
    expect(bevel?.pendingNote).toContain("不能判通过");
  });
});
