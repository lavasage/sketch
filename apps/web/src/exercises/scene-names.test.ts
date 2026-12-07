import { describe, expect, it } from "vitest";
import { objectNames, recognizeSelection } from "./scene-names.js";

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

  it("有选中记录时报出名字，没有选中时提示再点", () => {
    const objects = [
      { role: "shape-cube", name: "方体" },
      { role: "shape-sphere", name: "球体" },
    ];
    expect(
      recognizeSelection({ studioObservation: { objects, selectedRole: "shape-cube" } }).message,
    ).toBe("当前选中：方体。");
    expect(
      recognizeSelection({ studioObservation: { objects, selectedRole: null } }),
    ).toMatchObject({ selected: false, message: "还没有选中静物。可以点：方体、球体。" });
  });

  it("旧快照只提示名字，缺少点选记录时不通过", () => {
    expect(recognizeSelection({ added: [{ name: "立方体" }] })).toMatchObject({
      selected: false,
      names: ["立方体"],
    });
  });
});
