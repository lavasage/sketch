import { describe, expect, it } from "vitest";
import {
  blockingDiagnosis,
  commandSupported,
  diagnose,
  errorRecovery,
  receiptError,
  type ConnectionStatus,
} from "./connection-diagnosis";

function status(patch: Partial<ConnectionStatus> = {}): ConnectionStatus {
  return {
    protocolVersion: "0.2",
    commands: ["open_exercise", "select_key_light", "read_scene", "capture_view"],
    blender: { state: "running", version: "4.5.16" },
    extension: {
      state: "online",
      target: {
        sessionId: "aaaaaaa1",
        addonVersion: "0.2.4",
        lastSeenAt: "2026-11-19T05:10:00.000Z",
        online: true,
        captureView: true,
      },
      legacy: false,
      conflict: null,
    },
    ...patch,
  };
}

describe("P0-38 连接诊断", () => {
  it("健康状态", () => {
    expect(diagnose(status()).kind).toBe("healthy");
  });

  it("多窗口优先于其它诊断", () => {
    const s = status();
    s.extension.conflict = { activeSessions: 2, message: "两扇窗口" };
    expect(diagnose(s).kind).toBe("target_ambiguous");
  });

  it("目标掉线不改派", () => {
    const s = status();
    s.extension.target!.online = false;
    expect(diagnose(s).kind).toBe("target_offline");
  });

  it("插件版本太旧", () => {
    const s = status();
    s.extension.target!.addonVersion = "0.2.1";
    expect(diagnose(s).kind).toBe("extension_outdated");
  });

  it("版本未知或 captureView 为假", () => {
    const old = status();
    old.extension.target!.addonVersion = null;
    expect(diagnose(old).kind).toBe("extension_outdated");
    const noCapture = status();
    noCapture.extension.target!.captureView = false;
    expect(diagnose(noCapture).kind).toBe("extension_outdated");
  });

  it("无法确认窗口身份", () => {
    const s = status();
    s.extension.legacy = true;
    s.extension.target = null;
    expect(diagnose(s).kind).toBe("extension_unknown");
  });

  it("老连接器缺字段降级为诊断有限，不误判", () => {
    const legacy = {
      protocolVersion: "0.2",
      blender: { state: "running" },
      extension: { state: "online" },
    } as ConnectionStatus;
    expect(diagnose(legacy).kind).toBe("limited");
    expect(commandSupported(legacy, "capture_view")).toBeNull();
    expect(commandSupported(undefined, "capture_view")).toBeNull();
  });

  it("commands 区分连接器不支持与插件不支持", () => {
    const s = status({ commands: ["open_exercise", "read_scene"] });
    expect(commandSupported(s, "capture_view")).toBe(false);
    expect(commandSupported(s, "read_scene")).toBe(true);
    // 连接器不认识时即使插件旧，也该先报连接器不支持。
    expect(diagnose(s).kind).toBe("healthy");
  });

  it("未配对是正常起点，不降级成诊断有限", () => {
    const s = status();
    s.extension.state = "unpaired";
    s.extension.target = null;
    expect(diagnose(s).kind).toBe("unpaired");
    // 拍摄与取景要求先选定窗口，开练习不拦。
    expect(blockingDiagnosis(s, "capture_view")?.kind).toBe("unpaired");
    expect(blockingDiagnosis(s, "read_scene")?.kind).toBe("unpaired");
    expect(blockingDiagnosis(s, "open_exercise")).toBeUndefined();
  });

  it("状态离线降级", () => {
    const s = status();
    s.extension.state = "offline";
    expect(diagnose(s).kind).toBe("limited");
  });
});

describe("P0-38 发指令前拦截", () => {
  it("连接器不认识这条指令时先拦，报连接器而不是插件", () => {
    const s = status({ commands: ["open_exercise", "read_scene"] });
    expect(blockingDiagnosis(s, "capture_view")?.kind).toBe("connector_unsupported");
    expect(blockingDiagnosis(s, "read_scene")).toBeUndefined();
  });

  it("目标掉线、多窗口对所有指令都拦", () => {
    const offline = status();
    offline.extension.target!.online = false;
    expect(blockingDiagnosis(offline, "open_exercise")?.kind).toBe("target_offline");
    const many = status();
    many.extension.conflict = { activeSessions: 2 };
    expect(blockingDiagnosis(many, "read_scene")?.kind).toBe("target_ambiguous");
  });

  it("插件旧只拦「拍一张」，旧插件仍可开练习", () => {
    const s = status();
    s.extension.target!.addonVersion = "0.2.1";
    expect(blockingDiagnosis(s, "capture_view")?.kind).toBe("extension_outdated");
    expect(blockingDiagnosis(s, "open_exercise")).toBeUndefined();
  });

  it("老连接器缺字段放行，交给旧流程与回执错误码", () => {
    const legacy = {
      protocolVersion: "0.2",
      blender: { state: "running" },
      extension: { state: "online" },
    } as ConnectionStatus;
    expect(blockingDiagnosis(legacy, "capture_view")).toBeUndefined();
    expect(blockingDiagnosis(undefined, "capture_view")).toBeUndefined();
  });
});

describe("P0-38 错误码映射", () => {
  it("四个新码都有下一步", () => {
    for (const code of [
      "session_not_target",
      "target_offline",
      "target_ambiguous",
      "extension_outdated",
    ]) {
      expect(errorRecovery[code]).toBeTruthy();
      expect(receiptError({ code, message: "原始" }).message).toBe(errorRecovery[code]);
    }
  });

  it("未知码回落原始 message 与兜底", () => {
    expect(receiptError({ code: "weird", message: "原样" }).message).toBe("原样");
    expect(receiptError(undefined, "兜底").message).toBe("兜底");
  });
});
