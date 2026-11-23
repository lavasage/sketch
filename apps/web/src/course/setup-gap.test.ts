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
    expect(setupGap(primitive!, "立方体")).toBe("看到了立方体，但网格不是基本立方体");
  });

  it("场景里根本没有方体，仍说还没有", () => {
    const report = inspectSetup(setup, { added: [] }, { roles: ["subject-cube"] });
    const primitive = report.items.find((item) => item.field === "primitive");
    expect(setupGap(primitive!, "立方体")).toBe("还没有立方体");
  });
});
