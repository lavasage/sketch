import { describe, expect, it } from "vitest";
import { vanishingOverlay } from "./vanishing-lines";

describe("消失线投影", () => {
  it("正对的水平棱投成穿过画面中线的横线", () => {
    const lines = vanishingOverlay({
      objects: {
        "camera-main": { location: [0, 0, 5], rotationQuaternion: [1, 0, 0, 0] },
      },
      cameras: { "camera-main": { lens: 50, sensorWidth: 36, aspect: 1.333 } },
      added: [
        {
          edges: [
            [
              [-0.2, 0, 0],
              [0.2, 0, 0],
            ],
          ],
        },
      ],
    });
    expect(lines).toHaveLength(1);
    expect(lines[0]?.group).toBe("左右边");
    expect(lines[0]?.from[1]).toBeCloseTo(0.5, 2);
    expect(lines[0]?.to[1]).toBeCloseTo(0.5, 2);
  });
});
