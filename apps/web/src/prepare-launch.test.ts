import { describe, expect, it } from "vitest";
import { isClassroomStatus, practiceWindow, statusAfterLaunch } from "./prepare-launch";
import { windowSelected, type ConnectionStatus } from "./connection-diagnosis";

const online: ConnectionStatus = {
  protocolVersion: "0.2",
  blender: { state: "running", version: "4.5.16" },
  extension: {
    state: "online",
    protectsPersonalWork: true,
    selection: { state: "selected_online", sessionId: "a4d2e1ba-window" },
  },
};

describe("启动之后跟一次 /status", () => {
  it("未选定窗口、插件过旧、安装路径未准备均不能开始实练", () => {
    expect(practiceWindow(online)).toBe("a4d2e1ba-window");
    expect(practiceWindow(undefined)).toBeUndefined();
    expect(practiceWindow({ ...online, blender: { state: "unconfigured" } })).toBeUndefined();
    expect(practiceWindow({ ...online, extension: {
      state: "online", selection: { state: "selected_offline" },
    } })).toBeUndefined();
    expect(practiceWindow({ ...online, extension: {
      state: "online", selection: { state: "selected_online", addonVersion: "0.2.29" },
    } })).toBeUndefined();
  });

  it("启动回执本身不是连接状态", () => {
    expect(
      isClassroomStatus({
        blender: { state: "running", version: "4.5.16" },
        pairingCode: "123456",
        pairingCodeExpiresAt: "2026-11-20T08:00:00.000Z",
      }),
    ).toBe(false);
  });

  it("丢掉启动回执，用随后的 /status 判断窗口已经选定", async () => {
    const status = await statusAfterLaunch(
      async () => ({ blender: { state: "running" }, pairingCode: "123456" }),
      async () => online,
    );
    expect(status).toBe(online);
    expect(windowSelected(status)).toBe(true);
  });

  it("/status 也不是连接状态时，才提示重新检测", async () => {
    await expect(
      statusAfterLaunch(
        async () => ({ blender: { state: "running" } }),
        async () => ({ blender: { state: "running" } }),
      ),
    ).rejects.toThrow("重新检测");
  });
});
