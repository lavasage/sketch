import { describe, expect, it } from "vitest";
import {
  anyRendering,
  imageDetail,
  imageLabel,
  imageStateOf,
  imageUrlOf,
  originalShotOf,
  savedNote,
  shotSourceLabel,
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

describe("实机原图（0.2.28 frameUrl）", () => {
  const frameUrl = "/local-blender/v1/attempts/a1/frames/c1.png?image=frame";

  it("带 frameUrl 时一律用原图，不用渲染图", () => {
    const shot = originalShotOf({ imageState: "ready", image: { url }, frameUrl });
    expect(shot.url).toBe(frameUrl);
    expect(shot.state).toBe("ready");
  });

  it("没取到图（available:false）时说清原因，不给死链", () => {
    const shot = originalShotOf({ imageState: "ready", image: { url }, available: false });
    expect(shot.url).toBeUndefined();
    expect(shot.state).toBe("missing");
    expect(shot.reason).toContain("没取到实机画面");
  });

  it("老作业没有 frameUrl 时退回渲染图地址", () => {
    const shot = originalShotOf({ imageState: "preview", image: { url } });
    expect(shot.url).toBe(url);
    expect(shot.state).toBe("preview");
  });

  it("没有条目时如实说没有画面", () => {
    expect(originalShotOf(undefined).reason).toContain("没有留下画面");
  });

  it("截图来源能认出时才写出来源", () => {
    expect(shotSourceLabel("viewport_area")).toContain("3D 视窗");
    expect(shotSourceLabel("viewport_window_crop")).toContain("裁切");
    expect(shotSourceLabel(null)).toBe("");
  });
});
