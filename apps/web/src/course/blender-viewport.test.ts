import { describe, expect, it } from "vitest";
import { slotRatio, viewportFailureReason, viewportStatusLine } from "./blender-viewport.js";
import type { ViewportStatus } from "../blender-classroom-live.js";

const status = (patch: Partial<ViewportStatus>): ViewportStatus => ({
  supported: true,
  state: "connected",
  mode: "detached",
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

describe("viewportStatusLine（独立窗口主架构）", () => {
  it("没连上时只说还没连上，不冒充已嵌入", () => {
    const line = viewportStatusLine({ connected: false, detached: false, fullscreen: false });
    expect(line.label).toBe("还没连上 Blender");
    expect(line.docked).toBe(false);
  });

  it("独立窗口实测可用时按后端 message 显示", () => {
    const line = viewportStatusLine({
      connected: true,
      detached: true,
      fullscreen: false,
      status: status({ desktopReady: true, message: "已切到独立窗口，可以直接操作" }),
    });
    expect(line.label).toBe("已切到独立窗口，可以直接操作");
    expect(line.docked).toBe(false);
  });

  it("后端没给 message 时退回内建句子，不显示英文键名", () => {
    const line = viewportStatusLine({
      connected: true,
      detached: true,
      fullscreen: false,
      status: status({ desktopReady: true }),
    });
    expect(line.label).toBe("Blender 在独立窗口");
  });

  it("独立窗口但未确认可用：如实说没确认，并给出原因", () => {
    const line = viewportStatusLine({
      connected: true,
      detached: true,
      fullscreen: false,
      status: status({ desktopReady: false, failure: "window_minimized" }),
    });
    expect(line.label).toContain("还没确认可用");
    expect(line.detail).toContain("最小化");
  });

  it("只有 docked=true 才报已嵌在右侧", () => {
    const line = viewportStatusLine({
      connected: true,
      detached: false,
      fullscreen: false,
      status: status({ docked: true, state: "viewport_ready", mode: "inline" }),
    });
    expect(line.label).toBe("已嵌在右侧");
    expect(line.docked).toBe(true);
  });

  it("内嵌且全屏时标全屏操作中", () => {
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
  it("把 0.2.28 的失败码翻成一句中文", () => {
    expect(viewportFailureReason(status({ failure: "window_minimized" }))).toContain("最小化");
    expect(viewportFailureReason(status({ failure: "window_hidden" }))).toContain("隐藏");
    expect(viewportFailureReason(status({ failure: "focus_denied" }))).toContain("前台");
    expect(viewportFailureReason(status({ failure: "blender_window_missing" }))).toContain(
      "没找到",
    );
  });

  it("只有 desktop 实测明细时也能说出原因", () => {
    expect(
      viewportFailureReason(status({ desktop: { onScreen: false }, message: "窗口在屏幕外" })),
    ).toContain("屏幕外");
  });

  it("没给原因时如实说没给，不编一条", () => {
    expect(viewportFailureReason(status({}))).toBe("宿主没有回具体原因。");
  });

  it("认不出的原因不把英文键名抛给学生", () => {
    const reason = viewportFailureReason(status({ failure: "weird_host_code" }));
    expect(reason).not.toContain("weird_host_code");
    expect(reason).toContain("诊断");
  });
});
