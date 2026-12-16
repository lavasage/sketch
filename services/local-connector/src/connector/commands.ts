/**
 * 指令入队、目标窗口校验、派发、结单与租约收敛。
 */

import { mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { parseCompositionCommand } from "../composition.ts";
import {
  CLASSROOM_ADDON_VERSION,
  CLASSROOM_TIMING,
  type BrowserCommandType,
  type CommandType,
  type ExtensionCommandView,
  type ExtensionDocument,
  type ProtocolErrorBody,
  type Snapshot,
  TEMPLATE_ID,
  TEMPLATE_VERSION,
  compareVersions,
  fail,
  isBrowserCommandType,
  isSemanticVersion,
  requireUuid,
  parseStepId,
  supportsCaptureView,
} from "../protocol.ts";
import type { AttemptRecord, CommandRecord, ConnectorState } from "../store.ts";
import {
  attemptUnit,
  isSpaceLesson,
  sceneGuideFor,
  studioRoomSample,
} from "./lessons.ts";
import { creationPaths } from "./creation.ts";
import { annotationLabels, framePath, renderPath } from "./media.ts";
import { startBlender } from "./pairing.ts";
import {
  attemptState,
  isExtensionOnline,
  legacyWithModernWindow,
  targetAddonVersion,
} from "./status.ts";
import {
  HEARTBEAT_TIMEOUT_MS,
  LEASE_MS,
  LIT_FRAME_LEASE_MS,
  type ConnectorContext,
  iso,
  samePath,
  studentCacheDir,
} from "./types.ts";

function findDuplicateCommand(
  ctx: ConnectorContext,
  commandId: string,
  attemptId: string,
  type: CommandType,
  explanation: string | null,
): CommandRecord | null {
  const existing = ctx.store.read().commands[commandId];
  if (!existing) return null;
  const sameExplanation = (existing.explanation ?? null) === explanation;
  if (existing.attemptId !== attemptId || existing.type !== type || !sameExplanation) {
    fail(409, "request_conflict", "同一 commandId 已用于另一条指令，请换新 ID。");
  }
  return existing;
}

function assertSelectedOnline(ctx: ConnectorContext, targetSession: string | null): void {
  if (targetSession === null) {
    fail(
      409,
      "selection_required",
      "还没有选定 Blender 窗口。请先在准备工具里「启动并连接」，或在 Blender 面板点「接入此窗口」。",
    );
  }
  if (!isExtensionOnline(ctx)) {
    fail(409, "target_offline", "选定的 Blender 窗口不在线。请回到那扇窗口，或重新选定窗口。");
  }
}

/**
 * 派发前确认「有明确的选定窗口」。
 *
 * 第 9 节起不再拿报到顺序猜目标：没选窗口就说不出该发给谁（`selection_required`），
 * 选了但掉线就等它回来（`target_offline`），「拍一张」还要求选定窗口上报过够新的
 * 插件版本。开练同样只发给选定且在线的窗口，不在离线时拉起新进程。
 * 老插件单窗口没有「选定」这个概念，仍按第 1–8 节继续，只是不认拍摄。
 */
function assertDispatchTarget(ctx: ConnectorContext, type: BrowserCommandType): void {
  const pairing = ctx.store.read().pairing;
  if (type === "open_exercise") {
    if (pairing?.selectionMode === "legacy" && !legacyWithModernWindow(ctx)) return;
    return assertSelectedOnline(ctx, pairing?.targetSession ?? null);
  }
  if (!pairing) fail(409, "extension_unpaired", "请先在 Blender 里配对。");
  if (pairing.selectionMode === "legacy") {
    if (legacyWithModernWindow(ctx)) {
      fail(
        409,
        "selection_required",
        "这扇 Blender 是新版插件，但课堂还停在旧的单窗口配对。请在它的面板里点「接入此窗口」。",
      );
    }
    // 老插件：旧单窗口流程照常，但「拍一张」不认。
    if (type === "capture_view") {
      fail(
        409,
        "extension_outdated",
        "这扇 Blender 窗口没有上报会话与插件版本，无法确认能拍；请把插件升级到 0.2.4 并重新配对。",
      );
    }
    return;
  }
  assertSelectedOnline(ctx, pairing.targetSession);
  const addonVersion = targetAddonVersion(ctx);
  if (type === "capture_view" && !supportsCaptureView(addonVersion)) {
    fail(
      409,
      "extension_outdated",
      `选定窗口的插件版本是 ${addonVersion ?? "未知"}，还不能「拍一张」；请升级到 0.2.4 并重新接入。`,
    );
  }
}

/**
 * 旧插件单窗口离线时才拉起进程。
 *
 * 新插件走到这里时目标已经在线，直接返回。不再为开练发一次性码：
 * 那会让后启动的窗口接管选定，把「点打开练习」变成另一次隐式选窗。
 */
async function openExercise(ctx: ConnectorContext, attempt: AttemptRecord): Promise<void> {
  if (isExtensionOnline(ctx)) return;
  const pairing = ctx.store.read().pairing;
  if (pairing && pairing.selectionMode !== "legacy") return;
  await startBlender(ctx, attempt);
  await ctx.store.mutate((next) => {
    const record = next.attempts[attempt.attemptId];
    if (record) record.launchStartedAt = iso(ctx.hooks.now());
  });
}

const lightIntents: Record<string, { options: readonly string[]; message: string }> = {
  "light-06-real-source": {
    options: ["window", "desk-lamp"], message: "请选择侧窗冷光或台灯暖光。",
  },
  "light-07-contrast": {
    options: ["soft", "strong"], message: "请选择柔和反光或高反差戏剧。",
  },
};

function readLightIntent(lesson: string | null | undefined, value: unknown): CommandRecord["lightIntent"] {
  if (value === undefined || !lesson || !Object.hasOwn(lightIntents, lesson)) return undefined;
  const rule = lightIntents[lesson]!;
  if (typeof value !== "string" || !rule.options.includes(value)) fail(400, "invalid_request", rule.message);
  return value as CommandRecord["lightIntent"];
}

function queuedCommand(
  ctx: ConnectorContext,
  attemptId: string,
  commandId: string,
  fields: Pick<CommandRecord,
    "type" | "explanation" | "submissionId" | "lessonId" | "stepId" | "composition" | "overlapIntent" | "lightIntent">,
): CommandRecord {
  return {
    commandId, attemptId, ...fields,
    state: "queued",
    queuedAt: iso(ctx.hooks.now()),
    dispatchedAt: null,
    leaseId: null,
    leaseExpiresAt: null,
    result: null,
    error: null,
  };
}

async function storeQueuedCommand(
  ctx: ConnectorContext, command: CommandRecord, updateAttempt: (attempt: AttemptRecord) => void,
): Promise<void> {
  await ctx.store.mutate((next) => {
    next.commands[command.commandId] = command;
    const attempt = next.attempts[command.attemptId];
    if (!attempt) return;
    attempt.commands.push(command.commandId);
    updateAttempt(attempt);
    attempt.updatedAt = command.queuedAt;
  });
}

function requireConnectedAttempt(ctx: ConnectorContext, attempt: AttemptRecord, opening = false) {
  const state = attemptState(ctx, attempt);
  if (state === "submitted") fail(409, "attempt_not_connected", "这份练习已经提交。");
  if (!opening && state !== "connected") {
    fail(409, "attempt_not_connected", "请先重新打开光影练习。");
  }
}

export async function enqueueCommand(
  ctx: ConnectorContext,
  attempt: AttemptRecord,
  body: Record<string, unknown>,
): Promise<CommandRecord> {
  const commandId = requireUuid(body, "commandId");
  const type = body["type"];
  if (!isBrowserCommandType(type)) {
    fail(400, "unsupported_command", "该指令不在本地课堂白名单。");
  }

  const composition = attempt.sharedComposition ? parseCompositionCommand(type, body) : undefined;
  const explicitLesson = body["lessonId"];
  if (attempt.sharedSpace && explicitLesson !== undefined && !isSpaceLesson(explicitLesson)) {
    fail(400, "invalid_request", "请从空间单元的操作卡打开或读取本步场景。");
  }
  const lessonId = composition?.lessonId ??
    (attempt.sharedSpace && isSpaceLesson(explicitLesson) ? explicitLesson : attempt.lessonId) ??
    (typeof explicitLesson === "string" ? explicitLesson : undefined);
  const lightIntent = type === "read_scene" ? readLightIntent(attempt.lessonId, body["intentId"]) : undefined;
  const overlapIntent = type === "read_scene" && lessonId === "space-02-overlap"
    ? body["intentId"] : undefined;
  if (overlapIntent !== undefined && overlapIntent !== "apart" && overlapIntent !== "overlap" && overlapIntent !== "touch") {
    fail(400, "invalid_request", "请选择要保留的遮挡关系。");
  }
  const stepId = type === "capture_view" || type === "read_scene"
    ? parseStepId(body["stepId"])
    : undefined;
  const duplicate = findDuplicateCommand(ctx, commandId, attempt.attemptId, type, null);
  if (duplicate) {
    if ((attempt.sharedSpace && duplicate.lessonId !== lessonId) || duplicate.stepId !== stepId || duplicate.lightIntent !== lightIntent || duplicate.overlapIntent !== overlapIntent ||
        JSON.stringify(duplicate.composition) !== JSON.stringify(composition)) {
      fail(409, "request_conflict", "这次操作已经用于另一步。请重新操作。");
    }
    return duplicate;
  }

  // 先问「有没有选定窗口」：没选就说不出该发给谁，这时回「请先打开练习」
  // 会把学生支到错的方向（练习其实已经开着，只是没选窗口）。
  // 开练也走这里：待选、掉线直接拒绝，不排队、不拉起另一扇窗口。
  assertDispatchTarget(ctx, type);
  const currentStudio = lessonId === "creation-01" || lessonId?.startsWith("material-") || attempt.sharedSpace;
  const requiredVersion = currentStudio ? CLASSROOM_ADDON_VERSION : attempt.sharedComposition ? "0.2.9"
    : attempt.lessonId === studioRoomSample ? "0.2.8" : undefined;
  if (requiredVersion) {
    const version = targetAddonVersion(ctx);
    if (!isSemanticVersion(version) || compareVersions(version, requiredVersion) < 0) {
      fail(409, "extension_outdated", `请在准备工具页更新至课堂插件 ${requiredVersion} 或更高版本，再重新接入这份练习。`);
    }
  }
  requireConnectedAttempt(ctx, attempt, type === "open_exercise");

  const command = queuedCommand(ctx, attempt.attemptId, commandId, {
    ...(lessonId ? { lessonId } : {}),
    ...(stepId ? { stepId } : {}),
    type,
    ...(composition ? { composition } : {}),
    ...(overlapIntent ? { overlapIntent } : {}),
    ...(lightIntent ? { lightIntent } : {}),
    explanation: null,
    submissionId: null,
  });
  await storeQueuedCommand(ctx, command, (record) => {
    record.problem = null;
    if (record.state === "error") record.state = "created";
  });

  // 启动进程不阻塞网页：202 表示指令已排队，进程状态由 /status 反映。
  if (type === "open_exercise") void openExercise(ctx, attempt).catch(() => undefined);
  return command;
}

export async function enqueueSubmission(
  ctx: ConnectorContext,
  attempt: AttemptRecord,
  body: Record<string, unknown>,
): Promise<CommandRecord> {
  if (attempt.sharedComposition || attempt.sharedSpace) {
    fail(400, "invalid_request", "本单元各步共用工程，请归档当前操作卡的检查。");
  }
  const commandId = requireUuid(body, "commandId");
  const explanation = typeof body["explanation"] === "string" ? body["explanation"].trim() : "";
  if (explanation.length === 0) fail(400, "invalid_request", "请写一句解释，说明投影方向。");

  const duplicate = findDuplicateCommand(
    ctx,
    commandId,
    attempt.attemptId,
    "save_submission",
    explanation,
  );
  if (duplicate) return duplicate;

  requireConnectedAttempt(ctx, attempt);

  const submissionId = ctx.hooks.newId();
  const artifactPath = join(studentCacheDir(ctx), "submissions", `${submissionId}.blend`);
  await mkdir(dirname(artifactPath), { recursive: true });
  const command = queuedCommand(ctx, attempt.attemptId, commandId, { type: "save_submission", explanation, submissionId });
  await storeQueuedCommand(ctx, command, (record) => {
    record.artifactPath = artifactPath;
  });
  return command;
}

function canDispatch(
  command: CommandRecord,
  attempt: AttemptRecord,
  document: ExtensionDocument,
): boolean {
  // 允许跨文件开练；dispatch 在真正交付给窗口之前核对插件的个人工程保护能力。
  if (command.type === "open_exercise") return true;
  if (!document.path || !samePath(document.path, attempt.exercisePath)) return false;
  return (
    document.template?.templateId === attempt.templateId &&
    document.template.templateVersion === attempt.templateVersion
  );
}

export async function failCommand(
  ctx: ConnectorContext,
  commandId: string,
  error: ProtocolErrorBody,
): Promise<void> {
  await ctx.store.mutate((state) => {
    const command = state.commands[commandId];
    if (!command || command.state === "succeeded" || command.state === "failed") return;
    command.state = "failed";
    command.error = error;
  });
}

export async function finishCommand(
  ctx: ConnectorContext,
  commandId: string,
  result: Record<string, unknown>,
): Promise<void> {
  await ctx.store.mutate((state) => {
    const command = state.commands[commandId];
    if (!command) return;
    command.state = "succeeded";
    command.result = result;
  });
}

/** 一个实例同时只有一条指令在途；租约过期的写指令不重派，按执行未知处理。 */
export async function dispatch(
  ctx: ConnectorContext,
  document: ExtensionDocument,
): Promise<ExtensionCommandView | null> {
  const extension = ctx.extension;
  const inFlight = extension.inFlight;
  if (extension.dispatching ||
      (inFlight && Date.parse(inFlight.leaseExpiresAt) > ctx.hooks.now().getTime())) return null;
  extension.dispatching = true;
  try {
    if (inFlight) {
      await failCommand(ctx, inFlight.commandId, {
        code: "execution_unknown",
        message: "扩展没有按时回执，请重新读取当前状态。",
      });
      if (extension.inFlight === inFlight) extension.inFlight = null;
    }
    return await dispatchNext(ctx, document);
  } finally {
    extension.dispatching = false;
  }
}

async function dispatchNext(
  ctx: ConnectorContext,
  document: ExtensionDocument,
): Promise<ExtensionCommandView | null> {
  const state = ctx.store.read();
  const candidates = Object.values(state.commands)
    .filter((command) => command.state === "queued")
    .sort((left, right) => Date.parse(left.queuedAt) - Date.parse(right.queuedAt));

  for (const command of candidates) {
    const attempt = state.attempts[command.attemptId];
    if (!attempt || attempt.state === "submitted") continue;
    if (!canDispatch(command, attempt, document)) continue;
    if (command.type === "open_exercise" && !document.protectsPersonalWork) {
      await failCommand(ctx, command.commandId, {
        code: "extension_outdated",
        message: "请从本课堂包重新安装插件，以保护尚未保存的个人工程。",
      });
      continue;
    }

    const artifactPath = command.type === "save_submission" ? attempt.artifactPath : null;
    if (command.type === "save_submission" && !artifactPath) {
      await failCommand(ctx, command.commandId, {
        code: "storage_failed",
        message: "没有可写入的提交路径，请重新提交。",
      });
      return null;
    }
    const leaseId = ctx.hooks.newId();
    const now = ctx.hooks.now();
    const addonVersion = targetAddonVersion(ctx);
    const creationFinal = attempt.lessonId === "creation-01" && command.stepId === "submit" && command.type === "read_scene";
    const renderRequested =
      attempt.lessonId !== "creation-01" &&
      (command.type === "read_scene" || (command.type === "capture_view" && !command.stepId)) &&
      isSemanticVersion(addonVersion) &&
      compareVersions(addonVersion, "0.2.11") >= 0;
    const litFrame =
      command.type === "read_scene" &&
      attemptUnit(attempt) === "light" &&
      addonVersion !== null &&
      isSemanticVersion(addonVersion) &&
      compareVersions(addonVersion, "0.2.7") >= 0;
    const leaseMs = creationFinal ? CLASSROOM_TIMING.graduation
      : command.type === "open_exercise" ? CLASSROOM_TIMING.open
      : litFrame ? LIT_FRAME_LEASE_MS : LEASE_MS;
    const leaseExpiresAt = iso(new Date(now.getTime() + leaseMs));
    const dispatched = await ctx.store.mutate((next) => {
      const record = next.commands[command.commandId];
      if (record?.state !== "queued" ||
          Date.parse(record.queuedAt) + CLASSROOM_TIMING.queue <= ctx.hooks.now().getTime()) return false;
      record.state = "running";
      record.dispatchedAt = iso(now);
      record.leaseId = leaseId;
      record.leaseExpiresAt = leaseExpiresAt;
      const extensionSession = next.pairing?.targetSession;
      if (extensionSession) record.extensionSession = extensionSession;
      if (renderRequested) record.renderRequested = true;
      return true;
    });
    if (!dispatched) continue;
    ctx.extension.inFlight = { commandId: command.commandId, leaseId, leaseExpiresAt };

    const sceneGuide = command.type === "open_exercise" ? sceneGuideFor(command.lessonId ?? attempt.lessonId) : undefined;
    return {
      sessionId: attempt.ownerSessionId,
      attemptId: attempt.attemptId,
      templateId: TEMPLATE_ID,
      templateVersion: TEMPLATE_VERSION,
      commandId: command.commandId,
      leaseId,
      leaseExpiresAt,
      type: command.type,
      exercisePath: attempt.exercisePath,
      ...(command.type === "open_exercise" &&
      (command.lessonId === "studio-02-identify" ||
        command.lessonId === "studio-01-walk-around" ||
        command.lessonId === "space-05-finish" || command.lessonId === "creation-01")
        ? { practiceLessonId: command.lessonId }
        : {}),
      ...(attempt.lessonId === "creation-01" && command.stepId ? { stepId: command.stepId } : {}),
      ...(creationFinal ? creationPaths(ctx, attempt.attemptId, command.commandId) : {}),
      ...(artifactPath ? { artifactPath } : {}),
      ...(command.lessonId ? { lessonId: command.lessonId } : {}),
      ...(sceneGuide ? { sceneGuide } : {}),
      ...(command.composition?.intentId === undefined
        ? {}
        : { intentId: command.composition.intentId }),
      // 检查与「拍一张」都要从练习里回一张画面：路径由连接器指定，扩展只管往这里写。
      ...(command.type === "read_scene" || command.type === "capture_view"
        ? { framePath: framePath(ctx, attempt.attemptId, command.commandId) }
        : {}),
      ...(command.type === "read_scene" && annotationLabels(command.lessonId, command.stepId)
        ? { annotationCapture: true as const }
        : {}),
      ...(renderRequested
        ? { renderPath: renderPath(ctx, attempt.attemptId, command.commandId) }
        : {}),
    };
  }
  return null;
}

function expiredSessions(ctx: ConnectorContext, state: ConnectorState, now: number): string[] {
  const expired = Object.entries(state.sessions)
    .filter(([, session]) => Date.parse(session.expiresAt) <= now)
    .map(([sessionId]) => sessionId);
  if (expired.length === 0) return [];

  const busyAttempts = new Set(
    Object.values(state.commands)
      .filter((command) => command.state === "queued" || command.state === "running")
      .map(({ attemptId }) => attemptId),
  );
  const openDocuments = Object.values(ctx.extension.sessions)
    .filter(({ lastSeenAt }) => now - Date.parse(lastSeenAt) <= HEARTBEAT_TIMEOUT_MS)
    .map(({ document }) => document?.path)
    .filter((path): path is string => Boolean(path));
  const busySessions = new Set(
    Object.values(state.attempts)
      .filter((attempt) => busyAttempts.has(attempt.attemptId) ||
        openDocuments.some((path) => samePath(path, attempt.exercisePath)))
      .map(({ ownerSessionId }) => ownerSessionId),
  );
  return expired.filter((sessionId) => !busySessions.has(sessionId));
}

const completedCommandsPerAttempt = 30;

export function latestPointShadowCommand(state: ConnectorState, attempt: AttemptRecord): string | undefined {
  for (let i = attempt.commands.length - 1; i >= 0; i--) {
    const command = state.commands[attempt.commands[i]!];
    if (command?.attemptId !== attempt.attemptId || command.state !== "succeeded" || command.type !== "read_scene") continue;
    const snapshot = command.result?.["snapshot"] as Snapshot | undefined;
    if (snapshot?.lights?.["key-light"]?.type === "POINT") return command.commandId;
  }
  return undefined;
}

function commandsToPrune(state: ConnectorState): string[] {
  const completed = new Map<string, CommandRecord[]>();
  for (const command of Object.values(state.commands)) {
    if (command.state !== "succeeded" && command.state !== "failed") continue;
    const group = completed.get(command.attemptId) ?? [];
    group.push(command);
    completed.set(command.attemptId, group);
  }
  const stale = new Set<string>();
  for (const group of completed.values()) {
    if (group.length <= completedCommandsPerAttempt) continue;
    // 按入队时间保留最近的检查，同一毫秒时按原写入顺序。
    group.sort((left, right) => Date.parse(left.queuedAt) - Date.parse(right.queuedAt));
    for (const { commandId } of group.slice(0, -completedCommandsPerAttempt)) stale.add(commandId);
  }
  if (!stale.size) return [];

  for (const { commandId } of Object.values(state.homework)) stale.delete(commandId);
  for (const { commandId } of state.quarantined) stale.delete(commandId);
  for (const attempt of Object.values(state.attempts)) {
    for (const frame of attempt.frames) stale.delete(frame.commandId);
    for (const id of attempt.commands) {
      const command = state.commands[id];
      // 自有 commands 是指令表的索引；跨尝试引用和已提交作品的回执是归档证据。
      if (command && (command.attemptId !== attempt.attemptId ||
          (attempt.submissionId && command.submissionId === attempt.submissionId))) stale.delete(id);
    }
    if (attempt.lessonId === "light-04-kinds") {
      const pointShadow = latestPointShadowCommand(state, attempt);
      if (pointShadow) stale.delete(pointShadow);
    }
  }
  // 保留可回读回执引用的点光证据，包括已归档检查和最近 30 条检查。
  for (const command of Object.values(state.commands)) {
    const pointShadow = command.result?.["pointShadowCommandId"];
    if (!stale.has(command.commandId) && typeof pointShadow === "string") stale.delete(pointShadow);
  }
  return [...stale];
}

/** 收敛过期租约，回收超过会话有效期且关联练习已闲置的浏览器会话。 */
export async function sweep(ctx: ConnectorContext): Promise<void> {
  const now = ctx.hooks.now().getTime();
  const state = ctx.store.read();
  const expiredLease = (command: CommandRecord) =>
    (command.state === "queued" && Date.parse(command.queuedAt) + CLASSROOM_TIMING.queue <= now) ||
    (command.state === "running" &&
      command.leaseExpiresAt !== null && Date.parse(command.leaseExpiresAt) <= now);
  if (!Object.values(state.commands).some(expiredLease) &&
      expiredSessions(ctx, state, now).length === 0 && commandsToPrune(state).length === 0) {
    return;
  }

  const failedCommands = await ctx.store.mutate((next) => {
    const failed = Object.values(next.commands).filter(expiredLease);
    for (const command of failed) {
      command.state = "failed";
      command.error = {
        code: "execution_unknown",
        message: !command.leaseId ? "这次操作等待过久，未发送到 Blender。" : command.type === "read_scene"
          ? "连接器没有收到回执，请再读取一次。"
          : "连接器没有收到回执，这条写指令不再自动重试，请重新读取当前状态。",
      };
    }
    for (const sessionId of expiredSessions(ctx, next, now)) delete next.sessions[sessionId];
    const pruned = new Set(commandsToPrune(next));
    for (const id of pruned) delete next.commands[id];
    if (pruned.size) {
      for (const attempt of Object.values(next.attempts)) {
        attempt.commands = attempt.commands.filter((id) => !pruned.has(id));
      }
    }
    return failed;
  });
  const inFlight = ctx.extension.inFlight;
  if (inFlight && failedCommands.some((command) => command.leaseId === inFlight.leaseId)) {
    ctx.extension.inFlight = null;
  }
}
