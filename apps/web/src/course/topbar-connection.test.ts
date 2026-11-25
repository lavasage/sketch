import { describe, expect, it } from "vitest";
import { blenderConnected } from "./topbar.js";

describe("blenderConnected", () => {
  it("选定窗口在线时顶栏算已连接", () => {
    expect(
      blenderConnected({
        extension: { state: "online", selection: { state: "selected_online" } },
      }),
    ).toBe(true);
  });

  it("只报 target.online、没有旧的 connected 字段时也算已连接", () => {
    expect(blenderConnected({ extension: { target: { online: true } } })).toBe(true);
  });

  it("插件还在等接入时不算已连接", () => {
    expect(
      blenderConnected({
        extension: { state: "online", selection: { state: "waiting" }, target: { online: false } },
      }),
    ).toBe(false);
  });

  it("选定窗口掉线时，即使旧字段残留也必须判为未连接", () => {
    expect(
      blenderConnected({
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
});
