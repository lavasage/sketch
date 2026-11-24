import { describe, expect, it } from "vitest";
import { objectNames } from "./scene-names.js";

describe("objectNames", () => {
  it("收集新增物体和台外物体的名字，跳过相机和灯", () => {
    expect(
      objectNames({
        added: [{ name: "立方体" }, { name: "  " }],
        outside: [{ name: "陶罐" }],
        objects: {
          "camera-main": { name: "相机" },
          "key-light": { name: "主光" },
          "shape-sphere": { name: "球体" },
        },
      }),
    ).toEqual(["立方体", "陶罐", "球体"]);
  });
});