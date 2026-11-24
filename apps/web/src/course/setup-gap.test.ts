import { describe, expect, it } from "vitest";
import { inspectSetup, setupGap } from "./practice-score";

const setup = {
  objects: [
    {
      role: "subject-cube",
      label: "立方体",
      primitive: "cube",
      location: [-0.1625, 0, 0.125],
      dimensions: [0.25, 0.25, 0.25],
    },
  ],
};

describe("认不出立方体时不说还没有", () => {
  it("同名物体在，但不是基本立方体", () => {
    const report = inspectSetup(
      setup,
      {
        added: [
          {
            name: "立方体",
            primitive: "unknown",
            role: null,
            location: [-0.1625, 0, 0.125],
            dimensions: [0.25, 0.25, 0.25],
          },
        ],
      },
      { roles: ["subject-cube"], fields: ["location"] },
    );
    const primitive = report.items.find((item) => item.field === "primitive");
    expect(setupGap(primitive!, "立方体")).toContain("看到了立方体，但网格不是基本立方体");
  });

  it("默认 2 米立方体超出练习区时，不再误报非基本立方体，而是提示先按 N 改尺寸", () => {
    const report = inspectSetup(
      setup,
      {
        added: [],
        outside: [
          {
            name: "立方体",
            primitive: "cube",
            role: null,
            location: [-0.1625, 0, 0.125],
            dimensions: [2, 2, 2],
          },
        ],
      },
      { roles: ["subject-cube"], fields: ["location"] },
    );
    const primitive = report.items.find((item) => item.field === "primitive");
    expect(primitive?.outOfBounds).toBe(true);
    expect(primitive?.standIn).toBeUndefined();
    const message = setupGap(primitive!, "立方体") ?? "";
    expect(message).toContain("太大或偏出了台面练习区");
    expect(message).toContain("N");
    expect(message).not.toContain("不是基本立方体");
  });

  it("误把缩放当尺寸（偏大一倍）或 Z 高度多输一个 0 时给出精准纠错", () => {
    const doubled = setupGap(
      { role: "subject-cube", field: "dimensions", axis: "x", value: 0.5, target: 0.25, delta: 0.25, ok: false },
      "立方体",
    );
    expect(doubled).toContain("尺寸偏大了一倍");
    expect(doubled).toContain("缩放");

    const typoZ = setupGap(
      { role: "subject-cube", field: "location", axis: "z", value: 0.0125, target: 0.125, delta: -0.1125, ok: false },
      "立方体",
    );
    expect(typoZ).toContain("差了十倍");
    expect(typoZ).toContain("0.125");
  });

  it("场景里根本没有方体，仍说还没有", () => {
    const report = inspectSetup(setup, { added: [] }, { roles: ["subject-cube"] });
    const primitive = report.items.find((item) => item.field === "primitive");
    expect(setupGap(primitive!, "立方体")).toContain("还没有立方体");
  });
});
