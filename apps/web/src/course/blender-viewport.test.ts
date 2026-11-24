import { describe, expect, it } from "vitest";
import { slotRatio, viewportFailureReason, viewportStatusLine } from "./blender-viewport.js";
import type { ViewportStatus } from "../blender-classroom-live.js";

const status = (patch: Partial<ViewportStatus>): ViewportStatus => ({
  supported: true,
  state: "connected",
  mode: "inline",
  docked: false,
  pid: 4321,
  ...patch,
});

describe("slotRatio", () => {
  it("把槽位换成相对客户区的比例，不带屏幕原点", () => {
    expect(
      slotRatio({ left: 960, top: 108, width: 480, height: 270 }, { width: 1920, height: 1080 }),
    ).toEqual({ left: 0.5, top: 0.1, width: 0.25, height: 0.25 });
  });
});

describe("viewportStatusLine", () => {
  it("没连上时说未连接，不冒充已嵌入", () => {
    const line = viewportStatusLine({ connected: false, detached: false, fullscreen: false });
    expect(line.label).toBe("未连接");
    expect(line.docked).toBe(false);
  });

  it("回执 docked=false 时如实说没贴上槽位", () => {
    const line = viewportStatusLine({
      connected: true,
      detached: false,
      fullscreen: false,
      status: status({ docked: false }),
    });
    expect(line.label).toBe("视窗还没贴上槽位");
    expect(line.docked).toBe(false);
  });

  it("docked=true 才报已嵌入右侧视窗", () => {
    const line = viewportStatusLine({
      connected: true,
      detached: false,
      fullscreen: false,
      status: status({ docked: true, state: "viewport_ready", mode: "inline" }),
    });
    expect(line.label).toBe("已嵌入右侧视窗");
    expect(line.docked).toBe(true);
  });

  it("独立窗口优先于 docked 回执，避免两边字句打架", () => {
    const line = viewportStatusLine({
      connected: true,
      detached: true,
      fullscreen: false,
      status: status({ docked: false }),
    });
    expect(line.label).toBe("独立窗口");
    expect(line.docked).toBe(false);
  });

  it("全屏且已贴上时标全屏操作中", () => {
    const line = viewportStatusLine({
      connected: true,
      detached: false,
      fullscreen: true,
      status: status({ docked: true, state: "fullscreen", mode: "fullscreen" }),
    });
    expect(line.label).toBe("全屏操作中");
  });
});

describe("viewportFailureReason", () => {
  it("把宿主原因码翻成一句中文", () => {
    expect(viewportFailureReason(status({ detail: "window_minimized" }))).toContain("最小化");
    expect(viewportFailureReason(status({ detail: "focus_denied" }))).toContain("前置");
  });

  it("没给原因时如实说没给，不编一条", () => {
    expect(viewportFailureReason(status({ detail: "" }))).toBe("宿主没有回具体原因。");
  });

  it("认不出的原因不把英文键名抛给学生", () => {
    const reason = viewportFailureReason(status({ detail: "weird_host_code" }));
    expect(reason).not.toContain("weird_host_code");
    expect(reason).toContain("诊断");
  });
});
