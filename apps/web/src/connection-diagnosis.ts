/**
 * 连接诊断（协议 §8 会话与版本、§9 选定窗口）：把 `/status` 的增量字段翻成学生能执行的下一步。
 * 四类原因分开——连接器不认识、插件太旧或无法确认、多窗口、目标掉线；§9 起以 `selection` 为准。
 * 只依赖普通对象，便于单测；旧连接器缺字段时一律降级为「诊断信息有限」，不误判成故障。
 */

import type { AttemptView } from "../../../services/local-connector/src/protocol";

export type ExtensionTarget = {
  sessionId?: string;
  addonVersion?: string | null;
  lastSeenAt?: string | null;
  online?: boolean;
  captureView?: boolean;
};

/** §9 选定窗口：谁在被使用只由学生动作决定。 */
export type SelectionState = "waiting" | "selected_online" | "selected_offline";

export type ExtensionSelection = {
  state: SelectionState;
  sessionId?: string | null;
  addonVersion?: string | null;
  lastSeenAt?: string | null;
  document?: { name?: string | null; exerciseOpen?: boolean } | null;
  captureView?: boolean;
};

/** §9 候选窗口：只作诊断，不能替学生选窗口。 */
export type SelectionCandidate = {
  sessionId: string;
  addonVersion?: string | null;
  lastSeenAt?: string | null;
  documentName?: string | null;
};

export type ConnectionStatus = {
  protocolVersion: string;
  commands?: string[];
  blender: {
    state: string;
    version?: string | null;
    launchedByClassroom?: boolean | null;
    problem?: unknown;
  };
  viewport?: { state: string };
  extension: {
    state: string;
    protectsPersonalWork?: boolean;
    lastSeenAt?: string | null;
    problem?: unknown;
    target?: ExtensionTarget | null;
    legacy?: boolean;
    conflict?: { activeSessions: number; message?: string } | null;
    /** §9 起出现；老连接器没有这个键，也无 `selection` 语义。 */
    selection?: ExtensionSelection | null;
    candidates?: SelectionCandidate[];
  };
  attempt?: AttemptView | null;
};

export type DiagnosisKind =
  | "healthy"
  | "unpaired"
  | "connector_unsupported"
  | "extension_outdated"
  | "extension_unknown"
  | "target_ambiguous"
  | "target_offline"
  | "limited";

export type Diagnosis = {
  kind: DiagnosisKind;
  title: string;
  detail: string;
  action:
    "update_connector" | "update_extension" | "repair" | "connect" | "back_to_lesson" | "none";
};

/** 判断某条指令是否被连接器支持。没有 commands 字段＝老连接器，无法判断。 */
export function commandSupported(status: ConnectionStatus | undefined, command: string) {
  if (!Array.isArray(status?.commands)) return null;
  return status.commands.includes(command);
}

function versionAtLeast(version: string | null | undefined, min: [number, number, number]) {
  if (typeof version !== "string") return false;
  const parts = version.split(".").map((part) => Number.parseInt(part, 10));
  if (parts.length < 3 || parts.some((part) => Number.isNaN(part))) return false;
  for (let index = 0; index < 3; index += 1) {
    const actual = parts[index] ?? 0;
    const required = min[index] ?? 0;
    if (actual !== required) return actual > required;
  }
  return true;
}

type WindowStatus = {
  connected?: boolean;
  viewport?: { state?: string };
  extension?: {
    state?: string;
    connected?: boolean;
    target?: { online?: boolean } | null;
    selection?: { state?: string } | null;
  };
};

export function viewportConnected(status: WindowStatus | undefined): boolean {
  return status?.extension?.state === "online" && status.viewport?.state === "connected";
}

export function windowSelected(status: WindowStatus | undefined): boolean {
  const extension = status?.extension;
  if (!extension) return status?.connected === true;
  // The connector reports a connected viewport only for the active window.
  if (viewportConnected(status)) return true;
  if (extension.selection) return extension.selection.state === "selected_online";
  if (extension.target) return extension.target.online === true;
  return extension.state === "online" || extension.connected === true;
}

export function classroomAddonVersion(status: ConnectionStatus | undefined) {
  return status?.extension.selection?.addonVersion ?? status?.extension.target?.addonVersion;
}

export function classroomPluginNeedsUpdate(status: ConnectionStatus | undefined): boolean {
  if (!status) return false;
  if (status.extension.state === "incompatible") return true;
  if (windowSelected(status) && status.extension.protectsPersonalWork !== true) return true;
  const version = classroomAddonVersion(status);
  return Boolean(version && !versionAtLeast(version, [0, 2, 43]));
}

const templates: Record<Exclude<DiagnosisKind, "healthy">, Diagnosis> = {
  // 第一次用还没选窗口：这是正常起点，不是「诊断信息有限」或故障。
  unpaired: {
    kind: "unpaired",
    title: "还没选好 Blender 窗口",
    detail: "从下方「启动并连接 Blender」开始；已经打开的 Blender 可在插件面板「课堂」里接入。",
    action: "connect",
  },
  connector_unsupported: {
    kind: "connector_unsupported",
    title: "连接器版本不支持这一步",
    detail: "请关闭当前课堂，再从最新版课堂文件夹打开「启动课堂」。",
    action: "update_connector",
  },
  extension_outdated: {
    kind: "extension_outdated",
    title: "课堂插件版本太旧",
    detail: "请按准备工具页的指引覆盖安装课堂插件。装好后可从准备工具页启动或重新连接 Blender。",
    action: "update_extension",
  },
  extension_unknown: {
    kind: "extension_unknown",
    title: "无法确认是哪一扇 Blender 窗口",
    detail: "请安装准备工具页提供的课堂插件，在你要用的窗口接入课堂。",
    action: "update_extension",
  },
  target_ambiguous: {
    kind: "target_ambiguous",
    title: "本机有多个 Blender 窗口",
    detail: "多个窗口同时连着课堂，暂时无法判定该用哪一扇。",
    action: "repair",
  },
  target_offline: {
    kind: "target_offline",
    title: "目标 Blender 窗口掉线",
    detail: "切回先前选定的 Blender 窗口。若已关闭，请到准备工具页点「重新启动 Blender」。",
    action: "connect",
  },
  limited: {
    kind: "limited",
    title: "还没确认 Blender 窗口",
    detail: "请切到要使用的 Blender 窗口，打开「课堂」面板并点「接入此窗口」。",
    action: "none",
  },
};

/**
 * 按 /status 给出主诊断（只取最该处理的一项）。
 * §9 连接器以 `selection` 为准：等待选定 > 选定掉线 > 选定窗口插件旧 > 在线。
 * 老连接器缺字段时降级「诊断信息有限」；§8 连接器沿用 target 判断。
 */
export function diagnose(status: ConnectionStatus | undefined): Diagnosis {
  const extension = status?.extension;
  if (!extension) return templates.limited;

  // 先认老连接器：缺 commands / target / legacy / conflict 任一增量字段就无法做会话诊断，
  // 即使 state=online 也只给「诊断信息有限」，不误判成「无法确认窗口」。
  const hasSessionFields =
    Array.isArray(status?.commands) &&
    "target" in extension &&
    "legacy" in extension &&
    "conflict" in extension;
  if (!hasSessionFields) return templates.limited;

  // §9：有 selection 键就以它为准，target 只作兼容。
  if ("selection" in extension) {
    const selection = extension.selection;
    if (!selection) {
      // 新连接器 + 老插件：选不了窗口，按旧单窗口流程走；旧目标能拍就照常用。
      const legacyTarget = extension.target;
      if (legacyTarget && legacyTarget.online !== false) {
        if (
          !versionAtLeast(legacyTarget.addonVersion, [0, 2, 2]) ||
          legacyTarget.captureView === false
        )
          return templates.extension_outdated;
        return { kind: "healthy", title: "老插件单窗口", detail: "", action: "none" };
      }
      return extension.state === "online" ? templates.extension_unknown : templates.limited;
    }
    if (selection.state === "waiting") return templates.unpaired;
    if (selection.state === "selected_offline") return templates.target_offline;
    if (!versionAtLeast(selection.addonVersion, [0, 2, 2]) || selection.captureView === false)
      return templates.extension_outdated;
    return { kind: "healthy", title: "已选定窗口在线", detail: "", action: "none" };
  }

  const sessions = extension.conflict?.activeSessions ?? 0;
  if (sessions > 1) return templates.target_ambiguous;

  // 未配对是正常起点：连接器带着 §8 字段报 unpaired，就别退化成「诊断信息有限」。
  if (extension.state === "unpaired") return templates.unpaired;

  // 有目标会话时按目标状态判断；老插件（legacy）或没有 target 无法确认身份。
  const target = extension.target;
  if (!extension.legacy && target) {
    if (target.online === false) return templates.target_offline;
    if (!versionAtLeast(target.addonVersion, [0, 2, 2]) || target.captureView === false)
      return templates.extension_outdated;
  }
  if (extension.legacy || (extension.state === "online" && !target))
    return templates.extension_unknown;

  if (extension.state === "online") {
    return { kind: "healthy", title: "连接正常", detail: "", action: "none" };
  }
  return templates.limited;
}

/**
 * 发指令前的拦截判定：只拦页面能明确判定的情况，老连接器缺字段时返回 undefined 放行。
 * `capture_view` 额外受会话与版本门槛约束（§8：目标必须是报过 ≥0.2.2 的窗口）。
 */
export function blockingDiagnosis(
  status: ConnectionStatus | undefined,
  command: string,
): Diagnosis | undefined {
  if (!status) return undefined;
  if (commandSupported(status, command) === false) return templates.connector_unsupported;
  const current = diagnose(status);
  if (current.kind === "target_ambiguous" || current.kind === "target_offline") return current;
  const selection = status.extension.selection;
  // §9 起「打开练习」也要先有选定窗口（P0-41：不再隐式拉起新进程）。
  if (command === "open_exercise") {
    return selection?.state === "waiting" ? current : undefined;
  }
  // 拍摄与取景都要求已有选定窗口；插件门槛只约束「拍一张」。
  if (command === "capture_view" || command === "read_scene") {
    if (current.kind === "unpaired") return current;
    if (
      command === "capture_view" &&
      (current.kind === "extension_outdated" || current.kind === "extension_unknown")
    )
      return current;
  }
  return undefined;
}

/** 回执错误码 → 学生下一步（§8 四个新码 + 既有码）。 */
export const errorRecovery: Record<string, string> = {
  attempt_not_found: "找不到这份练习，请刷新课堂页面，再从这一步打开练习。",
  attempt_not_connected: "这份练习还没在 Blender 里连上。先点「打开练习」。",
  different_project: "选定的 Blender 窗口打开了别的工程。请先保存手头的编辑，再从这一步打开课堂练习。",
  edit_in_progress: "请先确认或取消 Blender 里的操作。若还在编辑模式，按 Tab 回到物体模式，再检查。",
  unsupported_command: "这一步需要新版课堂。请从最新版课堂文件夹打开「启动课堂」。",
  viewport_missing: "请从任务栏切回选定的 Blender 窗口，确认能看到 3D 视图，再拍一张。",
  blender_unavailable: "Blender 没能启动。请到准备工具页检查安装路径，再试一次。",
  extension_unpaired: "课堂还没连上 Blender。在准备工具页启动 Blender，或在已开窗口的「课堂」面板接入。",
  object_missing: "练习里的参考形体不见了。请重新打开练习。",
  duplicate_role: "练习里有重复的参考物体。请重新打开练习。",
  unsaved_changes: "个人工程有未保存的修改。请先在 Blender 中保存，或自行放弃修改并关闭个人工程，再点「在 Blender 中练习」。",
  execution_unknown: "Blender 还没完成操作。请切回选定的窗口查看是否有弹窗，再试一次。",
  session_not_target: "当前处理的是另一扇 Blender 窗口。请切回原先选定的窗口再试。",
  selection_required:
    "还没选定 Blender 窗口。到准备工具页「启动并连接 Blender」，或在已开的窗口里接入。",
  selection_in_use: "另一扇窗口正在使用课堂。要换窗，请在那扇窗口的「课堂」面板确认。",
  target_offline: "先前选定的 Blender 窗口离线了。请切回那扇窗口，或到准备工具页重新启动 Blender。",
  target_ambiguous: "请切到你要用的 Blender 窗口，在「课堂」面板点「接入此窗口」。",
  extension_outdated: "请在准备工具页下载并安装最新版课堂插件，再按原步骤继续。",
  version_mismatch: "请使用 Blender 4.5 LTS 和准备工具页提供的课堂插件。",
  save_failed: "未能保存作品。请等渲染结束，确认磁盘空间足够后再提交。",
  storage_failed: "本机暂时无法保存课堂记录。请确认磁盘有剩余空间，再试一次。",
  startup_timeout: "Blender 还没有准备好。请切回 Blender 查看是否有弹窗，再试一次。",
  extension_busy: "Blender 正在处理上一步，请等它完成后再试。",
};

export function receiptError(
  error: { code?: string; message?: string } | undefined,
  fallback = "Blender 暂时没有完成这一步，请回到选定的窗口看一下，再试一次。",
) {
  if ((error?.code === "annotation_adjustment" || error?.code === "annotation_frame_expired" ||
       error?.code === "creation_adjustment") && error.message) {
    return new Error(error.message, { cause: error });
  }
  const message = error?.code && Object.hasOwn(errorRecovery, error.code)
    ? errorRecovery[error.code]
    : fallback;
  return new Error(message, { cause: error });
}
