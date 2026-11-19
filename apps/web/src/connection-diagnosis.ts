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
  blender: { state: string; version?: string | null; problem?: unknown };
  extension: {
    state: string;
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
    detail: "本机课堂连接器还不认识这条指令，插件更新也不会有用。",
    action: "update_connector",
  },
  extension_outdated: {
    kind: "extension_outdated",
    title: "课堂插件版本太旧",
    detail: "「拍一张」需要插件 0.2.2 或更新，且要能报出自己的版本。",
    action: "update_extension",
  },
  extension_unknown: {
    kind: "extension_unknown",
    title: "无法确认是哪一扇 Blender 窗口",
    detail: "当前插件没有报告窗口身份，网页无法判断指令该送到哪里。",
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
    detail: "已配对的那扇窗口不再心跳，指令不会自动改派给别的窗口。",
    action: "repair",
  },
  limited: {
    kind: "limited",
    title: "诊断信息有限",
    detail: "本机连接器未提供会话与版本信息；旧流程仍可使用，但无法区分多窗口。",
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
  attempt_not_connected: "这份练习还没在 Blender 里连上。先点「打开练习」。",
  different_project: "Blender 当前打开的是别的工程。请切回这份课堂练习。",
  edit_in_progress: "请先在 Blender 里按 Enter 完成移动，或按 Esc 取消，再回来检查。",
  unsupported_command: "当前课堂连接器还不支持这一步。请更新本机连接器。",
  viewport_missing: "把 Blender 的 3D 视图切到前面，让视口可见，再拍一张。",
  blender_unavailable: "没找到可用的 Blender。请到准备工具页检查安装路径。",
  extension_unpaired: "课堂插件还没和网页配对。请到准备工具页生成配对码。",
  object_missing: "练习里的参考形体不见了。请重新打开练习。",
  duplicate_role: "练习里有重复的角色标记。请重新打开练习。",
  unsaved_changes: "Blender 里有未保存的改动。请先处理，再打开课堂练习。",
  execution_unknown: "这次操作未获 Blender 确认。请看一眼目标窗口，再重试。",
  session_not_target: "这条回执来自另一扇 Blender 窗口。请回到已配对的那扇再试。",
  selection_required:
    "还没选定 Blender 窗口。到准备工具页「启动并连接 Blender」，或在已开的窗口里接入。",
  selection_in_use: "另一扇窗口正在使用课堂。要换窗，请在那扇窗口的「课堂」面板确认。",
  target_offline: "已配对的窗口掉线了。回到那扇窗口，或到准备页重新配对。",
  target_ambiguous: "本机有多个窗口，暂时无法确定目标。请到准备页重新配对。",
  extension_outdated: "请升级课堂插件到 0.2.4 后重新配对：「拍一张」需要 ≥0.2.2 且报告版本。",
};

export function receiptError(
  error: { code?: string; message?: string } | undefined,
  fallback = "没有读到 Blender 的回执，请重试。",
) {
  return new Error((error?.code && errorRecovery[error.code]) || error?.message || fallback);
}
