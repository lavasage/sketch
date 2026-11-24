import { describe, expect, it } from "vitest";
import { slotRatio } from "./blender-viewport.js";

describe("slotRatio", () => {
  it("把槽位换成相对客户区的比例，不带屏幕原点", () => {
    expect(
      slotRatio({ left: 960, top: 108, width: 480, height: 270 }, { width: 1920, height: 1080 }),
    ).toEqual({ left: 0.5, top: 0.1, width: 0.25, height: 0.25 });
  });
});
