import { describe, expect, it } from "vitest";
import { evaluateGuideStep, scorePractice } from "./practice-score";
import { structureLevels } from "./structure-levels";

function added(
  role: string,
  tableLocation: number[],
  dimensions: number[],
  parent?: string,
) {
  return {
    role,
    name: role,
    primitive: "cube",
    location: [1, 1, 1],
    tableLocation,
    rotationDeg: [0, 0, 0],
    dimensions,
    ...(parent ? { parent } : {}),
  };
}

describe("结构三关步骤卡", () => {
  const levels = structureLevels();

  it("台灯、陶罐、书按标定顺序出现，判分项来自正式配置", () => {
    expect(levels.map((level) => level.id)).toEqual([
      "structure-01-lamp-frame",
      "structure-02-jar",
      "structure-03-book",
      "structure-04-bull",
    ]);
    expect(levels[0]?.scoring?.terms?.map((term) => term.id)).toEqual([
      "contact",
      "axis",
      "proportion",
      "base-dimensions",
      "base-location",
      "rod-dimensions",
      "shade-dimensions",
      "shade-axis",
      "shade-joint",
      "parented",
      "shade-parented",
    ]);
  });

  it("台灯按底座、灯杆与灯罩、父子级分成三步", () => {
    const lamp = levels[0];
    expect(lamp?.steps).toHaveLength(3);
    expect(lamp?.steps?.[0]?.terms).toEqual(["base-dimensions", "base-location"]);
    expect(lamp?.steps?.[0]?.setupFields).toEqual(["location", "dimensions"]);
    expect(lamp?.steps?.[1]?.terms).toEqual([
      "rod-dimensions", "proportion", "contact", "axis", "shade-dimensions", "shade-axis", "shade-joint",
    ]);
    expect(lamp?.steps?.[2]?.terms).toEqual(["parented", "shade-parented"]);
    expect(levels[1]?.steps?.[3]?.terms).toEqual(["smooth"]);
    expect(levels[3]?.steps?.[0]?.summary).toBe(true);
    expect(levels[1]?.steps?.[4]?.imageCheck).toBe(true);
    expect(levels[1]?.steps?.[4]?.pendingNote).toContain("罐口内凹待查看");
    expect(levels[2]?.steps?.[1]?.pendingNote).toContain("查看书脊位置与封面高差");
    expect(levels[2]?.steps?.[2]?.pendingNote).toContain("查看书脊位置与封面高差");
  });

  it("台灯第 1 步底座尺寸正确但悬空在 Z=0.4 时必须判不通过，落稳台面后才通过", () => {
    const lamp = levels[0];
    const step1 = lamp?.steps?.[0];
    if (!lamp || !step1) throw new Error("缺少台灯第 1 步");

    const floating = evaluateGuideStep(lamp, step1, {
      added: [added("lamp-base", [0, -0.12, 0.4], [0.14, 0.14, 0.03])],
    });
    expect(floating.passed).toBe(false);
    expect(floating.gaps.join(" ")).toContain("位置");
    expect(floating.gaps.join(" ")).toContain("0.015");

    const grounded = evaluateGuideStep(lamp, step1, {
      added: [added("lamp-base", [0, -0.12, 0.015], [0.14, 0.14, 0.03])],
    });
    expect(grounded.passed).toBe(true);
    expect(grounded.gaps).toHaveLength(0);
  });

  it("台灯尺寸和接实用台面相对坐标判分，差多少写厘米", () => {
    const lamp = levels[0];
    if (!lamp) throw new Error("缺少台灯关");
    const passed = scorePractice(
      lamp,
      {
        added: [
          added("lamp-base", [0, -0.12, 0.015], [0.14, 0.14, 0.03]),
          added("lamp-rod", [0, -0.12, 0.13], [0.03, 0.03, 0.2], "lamp-base"),
          added("lamp-shade", [0, -0.12, 0.25], [0.16, 0.16, 0.1], "lamp-base"),
        ],
      },
      undefined,
      [],
    );
    expect(passed.passed).toBe(true);

    const missed = scorePractice(
      lamp,
      {
        added: [
          added("lamp-base", [0, -0.12, 0.015], [0.2, 0.2, 0.06]),
          added("lamp-rod", [0, -0.12, 0.13], [0.03, 0.03, 0.2], "lamp-base"),
        ],
      },
      undefined,
      [],
    );
    const base = missed.terms.find((term) => term.id === "base-dimensions");
    expect(base?.hit).toBeLessThan(1);
    expect(base?.deltaCm).toBeGreaterThan(0);
  });

  it("只绑定灯杆时收尾和整关均失败，灯罩也绑定后才通过", () => {
    const lamp = levels[0];
    if (!lamp) throw new Error("缺少台灯关");
    const bare = {
      added: [
        added("lamp-base", [0, -0.12, 0.015], [0.14, 0.14, 0.03]),
        added("lamp-rod", [0, -0.12, 0.13], [0.03, 0.03, 0.2], "lamp-base"),
        added("lamp-shade", [0, -0.12, 0.25], [0.16, 0.16, 0.1]),
      ],
    };
    const whole = scorePractice(lamp, bare, undefined, []);
    expect(whole.terms.find((term) => term.id === "parented")?.hit).toBe(1);
    expect(whole.passed).toBe(false);
    const step = scorePractice(lamp, bare, undefined, [], undefined, "assemble");
    expect(step.terms.find((term) => term.id === "shade-parented")?.hit).toBe(0);
    expect(step.passed).toBe(false);
    bare.added[2] = added("lamp-shade", [0, -0.12, 0.25], [0.16, 0.16, 0.1], "lamp-base");
    expect(scorePractice(lamp, bare, undefined, [], undefined, "assemble").passed).toBe(true);
  });
});
