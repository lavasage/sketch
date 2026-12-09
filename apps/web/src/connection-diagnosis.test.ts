import { describe, expect, it } from "vitest";
import { CLASSROOM_ADDON_VERSION } from "../../../services/local-connector/src/protocol";
import {
  blockingDiagnosis,
  classroomPluginNeedsUpdate,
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

  it("课堂工具区提示更新本课要求的插件，继续识别选定窗口", () => {
    const s = status();
    s.extension.target!.addonVersion = "0.2.37";
    s.extension.selection = { state: "selected_online", addonVersion: "0.2.36" };
    expect(classroomPluginNeedsUpdate(s)).toBe(true);
    s.extension.selection.addonVersion = "0.2.37";
    expect(classroomPluginNeedsUpdate(s)).toBe(true);
    s.extension.selection.addonVersion = "0.2.38";
    expect(classroomPluginNeedsUpdate(s)).toBe(true);
    s.extension.protectsPersonalWork = false;
    expect(classroomPluginNeedsUpdate(s)).toBe(true);
    s.extension.protectsPersonalWork = true;
    expect(classroomPluginNeedsUpdate(s)).toBe(true);
    s.extension.selection.addonVersion = "0.2.39";
    expect(classroomPluginNeedsUpdate(s)).toBe(true);
    s.extension.selection.addonVersion = "0.2.42";
    expect(classroomPluginNeedsUpdate(s)).toBe(true);
    s.extension.selection.addonVersion = "0.2.44";
    expect(classroomPluginNeedsUpdate(s)).toBe(true);
    s.extension.selection.addonVersion = "0.2.48";
    expect(classroomPluginNeedsUpdate(s)).toBe(true);
    s.extension.selection.addonVersion = CLASSROOM_ADDON_VERSION;
    expect(classroomPluginNeedsUpdate(s)).toBe(false);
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

describe("P0-40 选定窗口", () => {
  function status9(
    selection: ConnectionStatus["extension"]["selection"],
    patch: Partial<ConnectionStatus["extension"]> = {},
  ): ConnectionStatus {
    return {
      protocolVersion: "0.2",
      commands: ["open_exercise", "select_key_light", "read_scene", "capture_view"],
      blender: { state: "running", version: "4.5.16" },
      extension: {
        state: "online",
        target: null,
        legacy: false,
        conflict: null,
        selection: selection ?? null,
        candidates: [],
        ...patch,
      },
    };
  }

  const online = {
    state: "selected_online" as const,
    sessionId: "aaaaaaa1-0000-4000-8000-000000000001",
    addonVersion: "0.2.6",
    document: { name: "unit-studio.blend", exerciseOpen: true },
    captureView: true,
  };

  it("待选窗口是正常起点", () => {
    const s = status9({ state: "waiting" });
    expect(diagnose(s).kind).toBe("unpaired");
    expect(diagnose(s).action).toBe("connect");
    expect(blockingDiagnosis(s, "capture_view")?.kind).toBe("unpaired");
    // P0-41：待选时开练不排队、不拉新进程。
    expect(blockingDiagnosis(s, "open_exercise")?.kind).toBe("unpaired");
  });

  it("选定在线即健康，候选不抢目标", () => {
    const s = status9(online, {
      candidates: [{ sessionId: "bbbbbbb2", addonVersion: "0.2.6", documentName: "未命名.blend" }],
    });
    expect(diagnose(s).kind).toBe("healthy");
    expect(blockingDiagnosis(s, "capture_view")).toBeUndefined();
  });

  it("选定掉线不自动改派", () => {
    const s = status9({ ...online, state: "selected_offline" });
    expect(diagnose(s).kind).toBe("target_offline");
    expect(blockingDiagnosis(s, "capture_view")?.kind).toBe("target_offline");
    // P0-41：开练也只发选定在线窗口，掉线时不排队。
    expect(blockingDiagnosis(s, "open_exercise")?.kind).toBe("target_offline");
  });

  it("选定窗口插件太旧只拦拍摄", () => {
    const s = status9({ ...online, addonVersion: "0.2.1" });
    expect(diagnose(s).kind).toBe("extension_outdated");
    expect(blockingDiagnosis(s, "capture_view")?.kind).toBe("extension_outdated");
    expect(blockingDiagnosis(s, "read_scene")).toBeUndefined();
  });

  it("selection 为 null 时按旧插件兼容，旧目标能拍就放行", () => {
    const withTarget = status9(null, {
      legacy: true,
      target: { sessionId: "ccccccc3", addonVersion: "0.2.4", online: true, captureView: true },
    });
    expect(diagnose(withTarget).kind).toBe("healthy");
    expect(blockingDiagnosis(withTarget, "capture_view")).toBeUndefined();

    const bare = status9(null, { legacy: true, target: null });
    expect(diagnose(bare).kind).toBe("extension_unknown");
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

  it("保留结业检查对这份作品的修正提示", () => {
    const message = "请先返回第一步确认新主题。";
    expect(receiptError({ code: "creation_adjustment", message }).message).toBe(message);
    expect(receiptError({ code: "save_failed", message: "Disk full" }).message).toContain("磁盘空间");
  });

  it("未知码显示中文建议并保留原始错误供排查", () => {
    const error = { code: "weird", message: "SceneSnapshot failed" };
    expect(receiptError(error, "请重试")).toMatchObject({ message: "请重试", cause: error });
    expect(receiptError(undefined, "兜底").message).toBe("兜底");
  });
});
