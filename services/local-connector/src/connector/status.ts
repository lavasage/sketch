/**
 * 连接器状态汇总与各类对外视图投影（状态、选定窗口、练习、指令、提交、作答）。
 */

import { basename } from "node:path";
import { isSupportedVersion } from "../blender.ts";
import { isCompositionLesson } from "../composition.ts";
import {
  type AttemptState,
  type AttemptView,
  type BlenderState,
  type ExtensionState,
  type SelectionCandidateView,
  type SelectionView,
  BROWSER_COMMAND_TYPES,
  PROTOCOL_VERSION,
  TEMPLATE_ID,
  TEMPLATE_VERSION,
  supportsCaptureView,
} from "../protocol.ts";
import type { AnswerRecord, AttemptRecord, CommandRecord } from "../store.ts";
import { attemptForSlot, lessonTemplates, resolveLesson } from "./lessons.ts";
import {
  HEARTBEAT_TIMEOUT_MS,
  LEGACY_SESSION_KEY,
  type ConnectorContext,
  samePath,
} from "./types.ts";

/**
 * 目标窗口是否在线。
 *
 * 第 8 节之后，只有配对时兑换短码的那扇窗口的心跳算数；别的窗口轮询得再勤，
 * 也不会把「在线」点亮——不然网页永远看不出该用哪扇窗口。
 */
export function isExtensionOnline(ctx: ConnectorContext): boolean {
  const pairing = ctx.store.read().pairing;
  if (!pairing) return false;
  if (pairing.targetSession !== null) {
    const session = ctx.extension.sessions[pairing.targetSession];
    if (!session) return false;
    return ctx.hooks.now().getTime() - Date.parse(session.lastSeenAt) <= HEARTBEAT_TIMEOUT_MS;
  }
  // 老插件不发会话：仍按旧口径看全局心跳。
  if (ctx.extension.lastSeenAt === null) return false;
  return ctx.hooks.now().getTime() - Date.parse(ctx.extension.lastSeenAt) <= HEARTBEAT_TIMEOUT_MS;
}

/**
 * 心跳窗口内还在轮询的**真实会话**。
 *
 * 老插件的轮询记在 `legacy` 键下，不是会话 ID：既不能当候选窗口（状态里要求 UUID），
 * 也数不出几扇窗口，所以这里一律排除，另看 `extension.lastSeenAt`。
 */
export function activeSessions(ctx: ConnectorContext): {
  session: string;
  addonVersion: string | null;
  lastSeenAt: string;
}[] {
  const now = ctx.hooks.now().getTime();
  return Object.entries(ctx.extension.sessions)
    .filter(([session]) => session !== LEGACY_SESSION_KEY)
    .filter(([, entry]) => now - Date.parse(entry.lastSeenAt) <= HEARTBEAT_TIMEOUT_MS)
    .map(([session, entry]) => ({
      session,
      addonVersion: entry.addonVersion,
      lastSeenAt: entry.lastSeenAt,
    }));
}

/**
 * 老配对遇上「会报会话」的新窗口。
 *
 * 旧插件留下的凭据没有选定；若这时报会话的窗口在轮询，它其实是新插件——
 * 既不能按旧单窗口放它进来（那就又变成「报到顺序决定目标」），也不能给它派活。
 * 唯一出路是学生在面板里「接入此窗口」，把配对切成有会话的那一种。
 */
export function legacyWithModernWindow(ctx: ConnectorContext): boolean {
  const pairing = ctx.store.read().pairing;
  if (!pairing || pairing.selectionMode !== "legacy") return false;
  return activeSessions(ctx).length > 0;
}

/** 目标窗口当前上报的插件版本（以最新心跳为准，配对的初始值只作兜底）。 */
export function targetAddonVersion(ctx: ConnectorContext): string | null {
  const pairing = ctx.store.read().pairing;
  if (!pairing) return null;
  if (pairing.targetSession === null) return pairing.addonVersion;
  return ctx.extension.sessions[pairing.targetSession]?.addonVersion ?? pairing.addonVersion;
}

export function extensionState(ctx: ConnectorContext): ExtensionState {
  const pairing = ctx.store.read().pairing;
  if (!pairing) return "unpaired";
  if (ctx.extension.problem) return "incompatible";
  return isExtensionOnline(ctx) ? "online" : "offline";
}

export function blenderState(ctx: ConnectorContext): BlenderState {
  if (ctx.blender.picking) return "picking";
  if (!ctx.blender.version) return "unconfigured";
  if (!isSupportedVersion(ctx.blender.version)) return "incompatible";
  if (ctx.blender.state === "starting") return "starting";
  return ctx.blender.process ? "running" : "ready";
}

/**
 * 练习状态由「上次显式状态 + 当前扩展心跳」共同决定，不单独持久化连接与否，
 * 这样关掉 Blender、切到别的工程都能在下次读取时体现出来。
 */
export function attemptState(ctx: ConnectorContext, attempt: AttemptRecord): AttemptState {
  if (attempt.state === "submitted" || attempt.state === "error") return attempt.state;

  const online = isExtensionOnline(ctx);
  const document = ctx.extension.document;
  const sameExercise =
    document !== null &&
    document.path !== null &&
    samePath(document.path, attempt.exercisePath) &&
    document.template?.templateId === attempt.templateId &&
    document.template.templateVersion === attempt.templateVersion;
  if (online && sameExercise) return "connected";
  if (attempt.initialSnapshot) return online ? "different_project" : "disconnected";

  const opening =
    blenderState(ctx) === "starting" ||
    attempt.commands.some((id) => {
      const command = ctx.store.read().commands[id];
      return (
        command?.type === "open_exercise" &&
        (command.state === "queued" || command.state === "running")
      );
    });
  return opening ? "opening" : attempt.state;
}

export function attemptView(
  ctx: ConnectorContext,
  attempt: AttemptRecord,
  sessionId: string,
  requested?: string | null,
): AttemptView {
  // 网页要知道这份实练开的是哪个单元的副本：三份副本的 `templateId` 都是 `light`
  // （扩展只认这一个身份），只靠模板 ID 分不出来。
  const lessonId =
    attempt.sharedComposition && isCompositionLesson(requested) ? requested : attempt.lessonId;
  const lesson = lessonId === undefined ? null : (lessonTemplates[lessonId] ?? null);
  return {
    sessionId,
    attemptId: attempt.attemptId,
    templateId: attempt.templateId,
    templateVersion: attempt.templateVersion,
    ...(lessonId === undefined ? {} : { lessonId }),
    ...(lesson === null ? {} : { unit: lesson.unit }),
    ...(attempt.practiceSource === undefined ? {} : { practiceSource: attempt.practiceSource }),
    state: attemptState(ctx, attempt),
    initialSnapshot: attempt.initialSnapshot,
    submissionId: attempt.submissionId,
    problem: attempt.problem,
    views: attempt.views,
  };
}

/**
 * 当前练习。`lessonId` 缺省时只看默认模板槽（v0.1 口径：换了模板，旧练习就不再是
 * "当前"）；带上学区就按关卡找它自己那一槽，两关并用时才分得清。
 */
export function currentAttempt(
  ctx: ConnectorContext,
  lessonId?: string | null,
): AttemptRecord | null {
  return attemptForSlot(ctx, resolveLesson(ctx, lessonId).slot);
}

export function activeBlenderPid(ctx: ConnectorContext): number | null {
  if (!isExtensionOnline(ctx)) return null;
  const pairing = ctx.store.read().pairing;
  const targetSession = pairing?.targetSession ?? null;
  if (targetSession !== null) {
    const pid = ctx.extension.sessions[targetSession]?.hostPid;
    if (typeof pid === "number" && pid > 0) return pid;
  } else {
    const legacyPid = ctx.extension.sessions[LEGACY_SESSION_KEY]?.hostPid;
    if (typeof legacyPid === "number" && legacyPid > 0) return legacyPid;
  }
  const launchedPid = ctx.blender.process?.pid;
  return typeof launchedPid === "number" && launchedPid > 0 ? launchedPid : null;
}

/**
 * 还没选定窗口。
 *
 * `addonVersion` 取最新报到的那扇窗口：网页据此能把「插件太旧」与「还没选窗口」
 * 一起说清楚；`captureView` 一律 false——没选窗口就没人可拍。
 */
export function waitingSelection(ctx: ConnectorContext): SelectionView {
  const active = activeSessions(ctx);
  const newest = active.sort(
    (left, right) => Date.parse(right.lastSeenAt) - Date.parse(left.lastSeenAt),
  )[0];
  return {
    state: "waiting",
    sessionId: null,
    addonVersion: newest?.addonVersion ?? null,
    lastSeenAt: null,
    document: { name: null, exerciseOpen: false },
    captureView: false,
  };
}

/**
 * 「学生选定的那扇窗口」。
 *
 * 四种情形分开给：没有配对（等学生点启动／接入）、老插件单窗口（`null`，
 * 网页显示「插件版本未知」）、有配对但还没选（`waiting`）、选了（在线／离线）。
 * 心跳永远不改这个状态——只有显式启动与「接入此窗口」会改。
 */
export function selectionView(
  ctx: ConnectorContext,
  attempt: AttemptRecord | null,
): SelectionView | null {
  const pairing = ctx.store.read().pairing;
  if (pairing === null) return waitingSelection(ctx);
  if (pairing.selectionMode === "legacy") return null;
  if (pairing.targetSession === null) return waitingSelection(ctx);

  const session = ctx.extension.sessions[pairing.targetSession] ?? null;
  const online = isExtensionOnline(ctx);
  const document = session?.document ?? ctx.extension.document;
  const addonVersion = session?.addonVersion ?? pairing.addonVersion;
  return {
    state: online ? "selected_online" : "selected_offline",
    sessionId: pairing.targetSession,
    addonVersion,
    lastSeenAt: session?.lastSeenAt ?? null,
    document: {
      name: document?.path ? basename(document.path) : null,
      exerciseOpen:
        document?.path !== null &&
        document?.path !== undefined &&
        attempt !== null &&
        samePath(document.path, attempt.exercisePath),
    },
    // 掉线就拍不了：这里跟样例一致，只有在线窗口才算「能拍」。
    captureView: online && supportsCaptureView(addonVersion),
  };
}

/**
 * 连着的其它窗口，只作诊断。
 *
 * 老插件的轮询记在 `legacy` 键下，不是会话 ID，不能混进来（状态 schema 要求 UUID）。
 */
export function candidateViews(ctx: ConnectorContext): SelectionCandidateView[] {
  const selected = ctx.store.read().pairing?.targetSession ?? null;
  return activeSessions(ctx)
    .filter((entry) => entry.session !== selected)
    .sort((left, right) => Date.parse(right.lastSeenAt) - Date.parse(left.lastSeenAt))
    .slice(0, 16)
    .map((entry) => {
      const document = ctx.extension.sessions[entry.session]?.document ?? null;
      return {
        sessionId: entry.session,
        addonVersion: entry.addonVersion,
        lastSeenAt: entry.lastSeenAt,
        documentName: document?.path ? basename(document.path) : null,
      };
    });
}

export function statusView(
  ctx: ConnectorContext,
  sessionId: string,
  lessonId?: string | null,
): object {
  const attempt = currentAttempt(ctx, lessonId);
  const state = ctx.store.read();
  const pairing = state.pairing;
  const active = activeSessions(ctx);
  const target =
    pairing === null
      ? null
      : {
          // `null` 表示配对来自不发会话的老插件，只能按单窗口解析。
          sessionId: pairing.targetSession,
          addonVersion: targetAddonVersion(ctx),
          lastSeenAt:
            pairing.targetSession === null
              ? ctx.extension.lastSeenAt
              : (ctx.extension.sessions[pairing.targetSession]?.lastSeenAt ?? null),
          online: isExtensionOnline(ctx),
          captureView: supportsCaptureView(targetAddonVersion(ctx)),
        };
  return {
    protocolVersion: PROTOCOL_VERSION,
    // 连接器支持的指令：网页据此判断某条指令是不是「连接器不认识」而不是「插件不认识」。
    commands: BROWSER_COMMAND_TYPES,
    blender: {
      state: blenderState(ctx),
      version: ctx.blender.version,
      problem: ctx.blender.problem,
    },
    extension: {
      state: extensionState(ctx),
      protectsPersonalWork: (pairing?.targetSession
        ? ctx.extension.sessions[pairing.targetSession]?.document
        : ctx.extension.document)?.protectsPersonalWork === true,
      lastSeenAt: ctx.extension.lastSeenAt,
      problem: ctx.extension.problem,
      target,
      legacy: pairing !== null && pairing.selectionMode === "legacy",
      conflict:
        active.length > 1
          ? {
              activeSessions: active.length,
              message:
                "本机有两个 Blender 窗口同时连着课堂，指令只发给选定窗口；要换窗口，请在那一扇里点「接入此窗口」。",
            }
          : null,
      // 第 9.5 节：谁在被使用（selection）与谁还活着（candidates）分开给。
      selection: selectionView(ctx, attempt),
      candidates: candidateViews(ctx),
    },
    viewport: ctx.viewport.status(activeBlenderPid(ctx)),
    attempt: attempt ? attemptView(ctx, attempt, sessionId, lessonId) : null,
  };
}

export function commandView(ctx: ConnectorContext, command: CommandRecord): object {
  const attempt = ctx.store.read().attempts[command.attemptId];
  const sessionId = attempt?.ownerSessionId ?? "";
  const base = {
    sessionId,
    attemptId: command.attemptId,
    templateId: TEMPLATE_ID,
    templateVersion: TEMPLATE_VERSION,
    commandId: command.commandId,
    type: command.type,
    state: command.state,
    ...(command.composition ? { lessonId: command.composition.lessonId } : {}),
    ...((command.composition?.intentId ?? command.lightIntent) === undefined
      ? {}
      : { intentId: command.composition?.intentId ?? command.lightIntent }),
  };
  if (command.state === "succeeded") return { ...base, result: command.result ?? {} };
  if (command.state === "failed") {
    return {
      ...base,
      error: command.error ?? { code: "execution_unknown", message: "执行结果未知。" },
    };
  }
  return base;
}

export function submissionList(ctx: ConnectorContext, lessonId: string | null): object {
  const state = ctx.store.read();
  const submissions = Object.values(state.submissions)
    .filter((submission) => {
      if (lessonId === null) return true;
      const attempt = state.attempts[submission.attemptId];
      if (!attempt) return false;
      if (attempt.lessonId !== undefined) return attempt.lessonId === lessonId;
      // Older dedicated attempts still match their original asset digest.
      return (
        state.attemptBySlot[lessonId] === attempt.attemptId ||
        attempt.templateDigest === ctx.courseTemplateDigest
      );
    })
    .sort((left, right) => Date.parse(right.savedAt) - Date.parse(left.savedAt))
    .map((submission) => ({
      sessionId: submission.sessionId,
      attemptId: submission.attemptId,
      templateId: submission.templateId,
      templateVersion: submission.templateVersion,
      submissionId: submission.submissionId,
      savedAt: submission.savedAt,
      explanation: submission.explanation,
      initialSnapshot: submission.initialSnapshot,
      finalSnapshot: submission.finalSnapshot,
    }));
  return { submissions };
}

export function answerView(record: AnswerRecord) {
  return {
    ...record,
    kind: record.kind ?? "look",
    unitId: record.questionId.split(":")[0] ?? record.unitId,
  };
}
