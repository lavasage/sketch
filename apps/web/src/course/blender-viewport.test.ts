import { describe, expect, it } from "vitest";
import { viewportFailureReason, viewportStatusLine } from "./blender-viewport.js";
import type { ViewportStatus } from "../blender-classroom-live.js";

const status = (patch: Partial<ViewportStatus>): ViewportStatus => ({
  supported: true,
  state: "connected",
  mode: "detached",
  docked: false,
  pid: 4321,
  ...patch,
});

describe("viewportStatusLine（极简独立窗口架构）", () => {
  it("本机 Blender 未连接时统一报未连接", () => {
    const line = viewportStatusLine({ blenderOnline: false, attemptReady: false });
    expect(line.label).toBe("未连接 Blender");
    expect(line.live).toBe(false);
  });

  it("顶栏已连接但本练尚未打开时如实报已连接待打开，不与顶栏打架", () => {
    const line = viewportStatusLine({ blenderOnline: true, attemptReady: false });
    expect(line.label).toBe("已连接 · 待打开本练");
    expect(line.live).toBe(true);
  });

  it("本练已打开且独立窗口可用时优先显示后端中文 message", () => {
    const line = viewportStatusLine({
      blenderOnline: true,
      attemptReady: true,
      status: status({ desktopReady: true, message: "已切到独立窗口，可以直接操作" }),
    });
    expect(line.label).toBe("已切到独立窗口，可以直接操作");
    expect(line.live).toBe(true);
  });

  it("后端没给 message 时退回内建中文句子", () => {
    const line = viewportStatusLine({
      blenderOnline: true,
      attemptReady: true,
      status: status({ desktopReady: true }),
    });
    expect(line.label).toBe("已连接 · 独立窗口");
  });

  it("独立窗口未确认可用时如实说明并给出中文原因", () => {
    const line = viewportStatusLine({
      blenderOnline: true,
      attemptReady: true,
      status: status({ desktopReady: false, failure: "window_minimized" }),
    });
    expect(line.label).toContain("待唤起");
    expect(line.detail).toContain("最小化");
  });
});

describe("viewportFailureReason", () => {
  it("把失败码翻成一句中文", () => {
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
    expect(reason).toContain("独立窗口");
  });
});
