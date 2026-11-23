import { describe, expect, it } from "vitest";
import {
  anyRendering,
  imageDetail,
  imageLabel,
  imageStateOf,
  imageUrlOf,
  savedNote,
} from "./homework-image";

const url = "/local-blender/v1/homework/hw-1/image.png?image=ready";

describe("P0-51 作业图三态", () => {
  it("四种状态原样保留", () => {
    for (const state of ["ready", "preview", "rendering", "missing"] as const) {
      expect(imageStateOf({ imageState: state, image: { url } })).toBe(state);
    }
  });

  it("旧作业没有 imageState：有图算正式图，没图算缺失", () => {
    expect(imageStateOf({ image: { url } })).toBe("ready");
    expect(imageStateOf({ image: null })).toBe("missing");
    expect(imageStateOf(undefined)).toBe("missing");
  });

  it("没见过的状态不冒充新态，按有图降级", () => {
    expect(imageStateOf({ imageState: "queued", image: { url } })).toBe("ready");
    expect(imageStateOf({ imageState: "queued", image: null })).toBe("missing");
  });

  it("渲染中与缺失没有可显示地址", () => {
    expect(imageUrlOf({ imageState: "rendering", image: null })).toBeUndefined();
    expect(imageUrlOf({ imageState: "missing", image: null })).toBeUndefined();
  });

  it("预览图能显示，并标注是预览", () => {
    const preview = { imageState: "preview", image: { url } };
    expect(imageUrlOf(preview)).toBe(url);
    expect(imageLabel("preview")).toBe("预览图");
    expect(imageDetail("preview")).toContain("成绩照存");
  });

  it("正式图不挂标签，渲染中与缺失给出下一步说明", () => {
    expect(imageLabel("ready")).toBeNull();
    expect(imageLabel("rendering")).toBe("正在渲染");
    expect(imageDetail("rendering")).toContain("稍后");
    expect(imageDetail("missing")).toContain("成绩仍然有效");
  });

  it("只有渲染中才需要轮询", () => {
    expect(anyRendering([{ imageState: "ready" }, { imageState: "preview" }])).toBe(false);
    expect(anyRendering([{ imageState: "ready" }, { imageState: "rendering" }])).toBe(true);
    expect(anyRendering([])).toBe(false);
    expect(anyRendering(undefined)).toBe(false);
  });

  it("保存回执按状态说话", () => {
    expect(savedNote("rendering")).toContain("正在渲染");
    expect(savedNote("preview")).toContain("预览");
    expect(savedNote("missing")).toContain("成绩仍然有效");
    expect(savedNote("ready")).toContain("我的作业");
  });
});
