/**
 * 指令入队、目标窗口校验、派发、结单与租约收敛。
 */

import { mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { parseCompositionCommand } from "../composition.ts";
import {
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
  isUuid,
  parseStepId,
  supportsCaptureView,
} from "../protocol.ts";
import type { AttemptRecord, CommandRecord, ConnectorState } from "../store.ts";
import { annotationLabels } from "./annotation.ts";
import {
  attemptUnit,
  compositionCheckpoint,
  spaceCheckpoint,
  spaceCheckpointLessons,
  studioRoomSample,
} from "./lessons.ts";
import { creationPaths, requireCreationSteps } from "./creation.ts";
import { framePath, renderPath } from "./media.ts";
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

export function findDuplicateCommand(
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

/**
 * 开练只在「已经有明确目标」时排队。
 *
 * 新插件：没选定回 `selection_required`，选定掉线回 `target_offline`。
 * 两条都不写队列，避免另一扇窗口稍后轮询把这条指令领走，也不拉起新进程。
 * 拉起 Blender 只留在准备页的显式启动。旧插件单窗口没有选定，这里放行，
 * 仍按第 1–8 节在离线时拉起。
 */
export function assertOpenExerciseTarget(ctx: ConnectorContext): void {
  const pairing = ctx.store.read().pairing;
  if (pairing?.selectionMode === "legacy" && !legacyWithModernWindow(ctx)) return;
  if (!pairing || pairing.targetSession === null) {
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
export function assertDispatchTarget(ctx: ConnectorContext, type: BrowserCommandType): void {
  if (type === "open_exercise") {
    assertOpenExerciseTarget(ctx);
    return;
  }
  const pairing = ctx.store.read().pairing;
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
  if (pairing.targetSession === null) {
    fail(
      409,
      "selection_required",
      "还没有选定 Blender 窗口。请先在准备工具里「启动并连接」，或在 Blender 面板点「接入此窗口」。",
    );
  }
  if (!isExtensionOnline(ctx)) {
    fail(409, "target_offline", "选定的 Blender 窗口不在线。请回到那扇窗口，或重新选定窗口。");
  }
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
export async function openExercise(ctx: ConnectorContext, attempt: AttemptRecord): Promise<void> {
  if (isExtensionOnline(ctx)) return;
  const pairing = ctx.store.read().pairing;
  if (pairing && pairing.selectionMode !== "legacy") return;
  await startBlender(ctx, attempt);
  await ctx.store.mutate((next) => {
    const record = next.attempts[attempt.attemptId];
    if (record) record.launchStartedAt = iso(ctx.hooks.now());
  });
}

function readLightIntent(lesson: string | null | undefined, value: unknown): CommandRecord["lightIntent"] {
  if (value === undefined) return undefined;
  if (lesson === "light-06-real-source") {
    if (value === "window" || value === "desk-lamp") return value;
    fail(400, "invalid_request", "请选择侧窗冷光或台灯暖光。");
  }
  if (lesson === "light-07-contrast") {
    if (value === "soft" || value === "strong") return value;
    fail(400, "invalid_request", "请选择柔和反光或高反差戏剧。");
  }
  return undefined;
}

export async function enqueueCommand(
  ctx: ConnectorContext,
  attempt: AttemptRecord,
  body: Record<string, unknown>,
): Promise<CommandRecord> {
  const commandId = body["commandId"];
  if (!isUuid(commandId)) fail(400, "invalid_request", "字段 commandId 必须是 UUID。");
  const type = body["type"];
  if (!isBrowserCommandType(type)) {
    fail(400, "unsupported_command", "该指令不在本地课堂白名单。");
  }

  const composition = attempt.sharedComposition ? parseCompositionCommand(type, body) : undefined;
  const lightIntent = type === "read_scene" ? readLightIntent(attempt.lessonId, body["intentId"]) : undefined;
  const overlapIntent = type === "read_scene" && attempt.lessonId === "space-02-overlap"
    ? body["intentId"] : undefined;
  if (overlapIntent !== undefined && overlapIntent !== "apart" && overlapIntent !== "overlap" && overlapIntent !== "touch") {
    fail(400, "invalid_request", "请选择要保留的遮挡关系。");
  }
  const stepId = type === "capture_view" || type === "read_scene"
    ? parseStepId(body["stepId"])
    : undefined;
  const duplicate = findDuplicateCommand(ctx, commandId, attempt.attemptId, type, null);
  if (duplicate) {
    if (duplicate.stepId !== stepId || duplicate.lightIntent !== lightIntent || duplicate.overlapIntent !== overlapIntent ||
        JSON.stringify(duplicate.composition) !== JSON.stringify(composition)) {
      fail(409, "request_conflict", "这次操作已经用于另一步。请重新操作。");
    }
    return duplicate;
  }

  // 先问「有没有选定窗口」：没选就说不出该发给谁，这时回「请先打开练习」
  // 会把学生支到错的方向（练习其实已经开着，只是没选窗口）。
  // 开练也走这里：待选、掉线直接拒绝，不排队、不拉起另一扇窗口。
  assertDispatchTarget(ctx, type);
  if (
    attempt.lessonId === studioRoomSample ||
    attempt.sharedComposition ||
    attempt.compositionSource
  ) {
    const addonVersion = targetAddonVersion(ctx);
    const required = attempt.compositionSource
      ? "0.2.12"
      : attempt.sharedComposition
        ? "0.2.9"
        : "0.2.8";
    if (!isSemanticVersion(addonVersion) || compareVersions(addonVersion, required) < 0) {
      fail(
        409,
        "extension_outdated",
        `这份画室练习需要插件 ${required} 或更新版本。请升级后重新接入。`,
      );
    }
  }

  if (attempt.lessonId === "creation-01") {
    const version = targetAddonVersion(ctx);
    if (!isSemanticVersion(version) || compareVersions(version, "0.2.37") < 0) {
      fail(409, "extension_outdated", "请到准备工具页更新课堂插件，再打开结业静物。");
    }
    if (type === "read_scene" && stepId === "submit") requireCreationSteps(ctx, attempt.attemptId);
  }
  const state = attemptState(ctx, attempt);
  if (state === "submitted") fail(409, "attempt_not_connected", "这份练习已经提交。");
  if (type !== "open_exercise" && state !== "connected") {
    fail(409, "attempt_not_connected", "请先重新打开光影练习。");
  }

  const now = ctx.hooks.now();
  const explicitLessonId =
    typeof body["lessonId"] === "string" && body["lessonId"].trim().length > 0
      ? body["lessonId"].trim()
      : undefined;
  const resolvedLessonId = composition?.lessonId ?? attempt.lessonId ?? explicitLessonId;
  const command: CommandRecord = {
    commandId,
    attemptId: attempt.attemptId,
    ...(resolvedLessonId ? { lessonId: resolvedLessonId } : {}),
    ...(stepId ? { stepId } : {}),
    type,
    ...(composition ? { composition } : {}),
    ...(overlapIntent ? { overlapIntent } : {}),
    ...(lightIntent ? { lightIntent } : {}),
    explanation: null,
    state: "queued",
    queuedAt: iso(now),
    dispatchedAt: null,
    leaseId: null,
    leaseExpiresAt: null,
    result: null,
    error: null,
    submissionId: null,
  };
  await ctx.store.mutate((next) => {
    next.commands[commandId] = command;
    const record = next.attempts[attempt.attemptId];
    if (!record) return;
    record.commands.push(commandId);
    record.problem = null;
    if (record.state === "error") record.state = "created";
    record.updatedAt = iso(now);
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
  if (attempt.sharedComposition) {
    fail(400, "invalid_request", "构图三关共用文件，请归档本关检查，不要结束整份练习。");
  }
  const commandId = body["commandId"];
  if (!isUuid(commandId)) fail(400, "invalid_request", "字段 commandId 必须是 UUID。");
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

  const state = attemptState(ctx, attempt);
  if (state === "submitted") fail(409, "attempt_not_connected", "这份练习已经提交。");
  if (state !== "connected") fail(409, "attempt_not_connected", "请先重新打开光影练习。");

  const submissionId = ctx.hooks.newId();
  const artifactPath = join(studentCacheDir(ctx), "submissions", `${submissionId}.blend`);
  await mkdir(dirname(artifactPath), { recursive: true });
  const now = ctx.hooks.now();
  const command: CommandRecord = {
    commandId,
    attemptId: attempt.attemptId,
    type: "save_submission",
    explanation,
    state: "queued",
    queuedAt: iso(now),
    dispatchedAt: null,
    leaseId: null,
    leaseExpiresAt: null,
    result: null,
    error: null,
    submissionId,
  };
  await ctx.store.mutate((next) => {
    next.commands[commandId] = command;
    const record = next.attempts[attempt.attemptId];
    if (!record) return;
    record.commands.push(commandId);
    record.artifactPath = artifactPath;
    record.updatedAt = iso(now);
  });
  return command;
}

export function canDispatch(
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
    const leaseExpiresAt = iso(
      new Date(now.getTime() + (creationFinal ? 300_000 : litFrame ? LIT_FRAME_LEASE_MS : LEASE_MS)),
    );
    const dispatched = await ctx.store.mutate((next) => {
      const record = next.commands[command.commandId];
      if (record?.state !== "queued") return false;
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
      ...(command.type === "open_exercise" && attempt.compositionSource
        ? { compositionSource: attempt.compositionSource }
        : {}),
      ...(command.type === "open_exercise" && attempt.practiceSource
        ? { practiceSource: attempt.practiceSource }
        : {}),
      ...(command.type === "open_exercise" &&
      (attempt.lessonId === "studio-02-identify" ||
        attempt.lessonId === "studio-01-walk-around" ||
        attempt.lessonId === "space-05-finish" || attempt.lessonId === "creation-01")
        ? { practiceLessonId: attempt.lessonId }
        : {}),
      ...(command.type === "read_scene" &&
      attempt.sharedComposition &&
      isSemanticVersion(addonVersion) &&
      compareVersions(addonVersion, "0.2.12") >= 0
        ? { checkpointPath: compositionCheckpoint(attempt, command.commandId) }
        : {}),
      ...(command.type === "read_scene" &&
      attempt.lessonId &&
      spaceCheckpointLessons.has(attempt.lessonId) &&
      isSemanticVersion(addonVersion) &&
      compareVersions(addonVersion, "0.2.25") >= 0
        ? { spaceCheckpointPath: spaceCheckpoint(attempt, command.commandId) }
        : {}),
      ...(attempt.lessonId === "creation-01" && command.stepId ? { stepId: command.stepId } : {}),
      ...(creationFinal ? creationPaths(ctx, attempt.attemptId, command.commandId) : {}),
      ...(artifactPath ? { artifactPath } : {}),
      ...(command.composition
        ? { lessonId: command.composition.lessonId }
        : attempt.lessonId
          ? { lessonId: attempt.lessonId }
          : {}),
      ...(command.composition?.goalGhost ? { goalGhost: command.composition.goalGhost } : {}),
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
    command.state === "running" &&
    command.leaseExpiresAt !== null && Date.parse(command.leaseExpiresAt) <= now;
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
        message: command.type === "read_scene"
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
