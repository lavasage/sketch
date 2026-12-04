import { describe, expect, it } from "vitest";
import { windowSelected } from "../connection-diagnosis";

describe("准备页与顶栏共用的窗口连接判断", () => {
  it("选定窗口在线时顶栏算已连接", () => {
    expect(
      windowSelected({
        extension: { state: "online", selection: { state: "selected_online" } },
      }),
    ).toBe(true);
  });

  it("只报 target.online、没有旧的 connected 字段时也算已连接", () => {
    expect(windowSelected({ extension: { target: { online: true } } })).toBe(true);
  });

  it("插件还在等接入时不算已连接", () => {
    expect(
      windowSelected({
        extension: { state: "online", selection: { state: "waiting" }, target: { online: false } },
      }),
    ).toBe(false);
  });

  it("选定窗口掉线时，即使旧字段残留也必须判为未连接", () => {
    expect(
      windowSelected({
        connected: true,
        extension: {
          state: "online",
          connected: true,
          selection: { state: "selected_offline" },
          target: { online: true },
        },
      }),
    ).toBe(false);
  });

  it("在线插件已接入视口时认作已连接，无需课堂启动记录", () => {
    const viewport = { state: "connected" };
    expect(windowSelected({ extension: { state: "online" }, viewport })).toBe(true);
    expect(windowSelected({ extension: { state: "offline" }, viewport })).toBe(false);
  });
});
