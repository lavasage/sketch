/**
 * 扩展接口路由、轮询心跳、能力事件接收与回执落库。
 */

import type { IncomingMessage, ServerResponse } from "node:http";
import { attemptCapabilityView as viewAttemptCapabilities } from "../capability-ledger.ts";
import {
  type ErrorCode,
  type Snapshot,
  type ViewRecord,
  CLASSROOM_ADDON_VERSION,
  PROTOCOL_VERSION,
  TEMPLATE_ID,
  TEMPLATE_VERSION,
  compareVersions,
  fail,
  requireExtensionProtocol,
  parseExtensionDocument,
  requireUuid,
  parseCapabilityEvents,
  parseExtensionIdentity,
  parseFrameReport,
  parseFrameState,
  parseSnapshot,
  parseViewState,
  parseWindowReport,
} from "../protocol.ts";
import type { AttemptRecord, CommandRecord, FrameRecord } from "../store.ts";
import { nativePractice } from "./native-practice.ts";
import { guideDelta } from "./active-guide.ts";
import { markAttemptProblem } from "./attempts.ts";
import { dispatch, failCommand, finishCommand, latestPointShadowCommand, sweep } from "./commands.ts";
import { readObjectBody, requireExtensionToken, requireKnownInstance, sendJson } from "./http.ts";
import { fileInfo, frameView, recordFrame } from "./media.ts";
import { attachWindow, pairExtension } from "./pairing.ts";
import { queueProgressWrite } from "./reset.ts";
import { legacyWithModernWindow } from "./status.ts";
import {
  LEGACY_SESSION_KEY,
  MAX_CAPABILITY_EVENT_IDS,
  MAX_VIEWS,
  type ConnectorContext,
  iso,
  samePath,
} from "./types.ts";

/**
 * 回执与能力事件必须来自**选定窗口**。
 *
 * 多个窗口共用凭据，光靠 bearer 分不出是谁；第 9 节起靠会话 ID 核：
 * 没有选定窗口时新插件一律 `selection_required`，选了就从别的窗口 `session_not_target`。
 * 老插件（单窗口、没有会话）没有选定可核，按第 1–8 节放行。
 */
function requireTargetSession(
  ctx: ConnectorContext,
  body: Record<string, unknown>,
  what: string,
): void {
  const pairing = ctx.store.read().pairing;
  if (!pairing) return;
  if (pairing.selectionMode === "legacy" && !legacyWithModernWindow(ctx)) return;
  if (pairing.targetSession === null) {
    fail(
      409,
      "selection_required",
      `还没有选定 Blender 窗口，这条${what}不知道该记到哪一扇；请先在面板点「接入此窗口」。`,
    );
  }
  const identity = parseExtensionIdentity(body);
  if (identity.extensionSession !== pairing.targetSession) {
    fail(
      409,
      "session_not_target",
      `这条${what}来自别的 Blender 窗口，课堂已经切到选定窗口；请在选定窗口里重试。`,
    );
  }
}

function requireExtensionRequest(ctx: ConnectorContext, body: Record<string, unknown>): void {
  requireExtensionProtocol(body);
  requireKnownInstance(ctx, body["instanceId"]);
}

function reportedFrame(result: Record<string, unknown>) {
  return result["frame"] === undefined ? null : parseFrameReport(result["frame"]);
}

async function receiptFrame(
  ctx: ConnectorContext, attemptId: string, frame: FrameRecord | null,
  frameState: ReturnType<typeof parseFrameState>,
) {
  return {
    ...(frame === null ? {} : { frame: await frameView(ctx, attemptId, frame) }),
    ...(frameState === null ? {} : { frameState }),
  };
}

async function rejectWrongDocument(ctx: ConnectorContext, command: CommandRecord, message: string) {
  const code = "different_project";
  await markAttemptProblem(ctx, command.attemptId, {
    code, message: "Blender 当前打开的不是这份练习，请切回个人副本。",
  });
  await failCommand(ctx, command.commandId, { code, message });
}

/** 检查与「拍一张」共同的落图逻辑：扩展给了图，或本次要求了渲染，才写 FrameRecord。 */
async function captureFrame(
  ctx: ConnectorContext,
  attempt: AttemptRecord,
  commandId: string,
  command: CommandRecord,
  result: Record<string, unknown>,
  frame: ReturnType<typeof parseFrameReport> | null,
): Promise<FrameRecord | null> {
  if (!frame && !command.renderRequested) return null;
  return recordFrame(
    ctx, attempt, commandId, frame,
    command.renderRequested ? result["renderState"] === "rendering" : undefined,
    command.lessonId ?? command.composition?.lessonId ?? attempt.lessonId,
  );
}

async function poll(
  ctx: ConnectorContext,
  body: Record<string, unknown>,
): Promise<object> {
  requireExtensionRequest(ctx, body);
  const identity = parseExtensionIdentity(body);
  const document = parseExtensionDocument(body["document"], true);
  const sessionKey = identity.extensionSession ?? LEGACY_SESSION_KEY;
  const now = iso(ctx.hooks.now());
  const previous = ctx.extension.sessions[sessionKey];
  const hostPid = identity.hostPid ?? previous?.hostPid;
  ctx.extension.sessions[sessionKey] = {
    lastSeenAt: now,
    nativePractice: !!body["practice"],
    addonVersion: identity.addonVersion ?? previous?.addonVersion ?? null,
    ...(hostPid ? { hostPid } : {}),
    document,
  };

  // 第 9.4 节：心跳只说明「这扇窗口还活着」，**永远不改选定**。
  // 谁在被使用只由显式启动（9.2）与「接入此窗口」（9.3）决定，报到顺序不算数。
  const pairing = ctx.store.read().pairing;
  const targetSession = pairing?.targetSession ?? null;
  const guideRevision = body["activeGuideRevision"];
  const updateHint = identity.addonVersion && compareVersions(identity.addonVersion, CLASSROOM_ADDON_VERSION) < 0
    ? { extensionUpdate: CLASSROOM_ADDON_VERSION } : {};

  // 不是选定窗口的会话：照常 200，但拿不到指令，也不刷选定窗口的心跳。
  const superseded = targetSession !== null && identity.extensionSession !== targetSession;
  // 新窗口要显式接入，即使本机仍保存旧版单窗口配对。
  const waiting = targetSession === null && pairing !== null &&
    (pairing.selectionMode === "session" ||
      (pairing.selectionMode === "legacy" && identity.extensionSession !== null));
  if (superseded || waiting) {
    await sweep(ctx);
    return { protocolVersion: PROTOCOL_VERSION, command: null, superseded,
      ...updateHint, ...guideDelta(undefined, guideRevision) };
  }

  ctx.extension.lastSeenAt = now;
  ctx.extension.document = document;
  await sweep(ctx);

  // 选定窗口的实测窗口状态：可见性、最小化、矩形与失败原因，直接进 /viewport。
  const windowReport = parseWindowReport(body["window"]);
  if (windowReport !== null) ctx.viewport.noteDesktop(windowReport);

  const practice = targetSession ? await nativePractice(ctx, targetSession, body["practice"]) : {};
  const command = await dispatch(ctx, document);
  const verdict = ctx.extension.sceneGuidePassed;
  if (verdict) delete ctx.extension.sceneGuidePassed;
  return {
    protocolVersion: PROTOCOL_VERSION,
    command,
    superseded: false,
    ...practice,
    ...(verdict && document?.path && samePath(document.path, verdict.exercisePath) ? { sceneGuidePassed: verdict } : {}),
    ...updateHint,
    // 网页点「独立窗口」／「嵌回网页」时，插件按这条把窗口摆好。
    windowHint: ctx.viewport.pendingHint(),
    ...guideDelta(targetSession === null ? undefined : ctx.activeGuide, guideRevision),
  };
}

/**
 * 收下一批能力事件。
 *
 * 只记能力 ID、时间与操作段数，**不落任何场景内容**（姿态、坐标、画面都不上传）。
 * 要求当前文档就是这份练习，避免把 A 关的操作记到 B 关头上。
 */
async function receiveCapabilityEvents(
  ctx: ConnectorContext,
  body: Record<string, unknown>,
): Promise<object> {
  requireExtensionRequest(ctx, body);
  requireTargetSession(ctx, body, "能力记录");
  const attemptId = requireUuid(body, "attemptId");
  const attempt = ctx.store.read().attempts[attemptId];
  if (!attempt) fail(404, "attempt_not_found", "没有这份练习。");
  if (attempt.state === "submitted") {
    fail(409, "attempt_not_connected", "这份练习已经提交，不能再记操作。");
  }
  const document = ctx.extension.document;
  if (!document?.path || !samePath(document.path, attempt.exercisePath)) {
    fail(409, "attempt_not_connected", "当前打开的练习和这批能力记录不是同一份。");
  }
  const events = parseCapabilityEvents(body["events"]);

  let accepted = 0;
  let duplicates = 0;
  const now = iso(ctx.hooks.now());
  await ctx.store.mutate((state) => {
    const record = state.attempts[attemptId];
    if (!record) return;
    for (const event of events) {
      if (record.capabilityEventIds.includes(event.eventId)) {
        duplicates += 1;
        continue;
      }
      record.capabilityEventIds.push(event.eventId);
      if (record.capabilityEventIds.length > MAX_CAPABILITY_EVENT_IDS) {
        record.capabilityEventIds.splice(
          0,
          record.capabilityEventIds.length - MAX_CAPABILITY_EVENT_IDS,
        );
      }
      const usage = record.capabilityUsage[event.capabilityId] ?? {
        events: 0,
        steps: 0,
        firstAt: event.at,
        lastAt: event.at,
      };
      usage.events += 1;
      if (event.startsStep) usage.steps += 1;
      if (Date.parse(event.at) < Date.parse(usage.firstAt)) usage.firstAt = event.at;
      if (Date.parse(event.at) > Date.parse(usage.lastAt)) usage.lastAt = event.at;
      record.capabilityUsage[event.capabilityId] = usage;
      accepted += 1;
    }
    if (accepted > 0) record.updatedAt = now;
  });

  const view = viewAttemptCapabilities(ctx.store.read().attempts[attemptId] as AttemptRecord);
  return {
    accepted,
    duplicates,
    steps: view.steps,
    capabilities: view.capabilities.length,
  };
}

/** 提交只在文件真的落盘且非空后才成立，否则这一轮按失败处理。 */
async function saveSubmission(
  ctx: ConnectorContext,
  command: CommandRecord,
  attempt: AttemptRecord,
  snapshot: Snapshot,
): Promise<void> {
  const submissionId = command.submissionId;
  const artifactPath = attempt.artifactPath;
  if (!submissionId || !artifactPath) {
    await failCommand(ctx, command.commandId, {
      code: "storage_failed",
      message: "没有可用的提交路径，请重新提交。",
    });
    return;
  }
  const info = await fileInfo(artifactPath);
  if (!info) {
    await ctx.store.mutate((state) => {
      state.quarantined.push({
        commandId: command.commandId,
        artifactPath,
        notedAt: iso(ctx.hooks.now()),
      });
    });
    await failCommand(ctx, command.commandId, {
      code: "save_failed",
      message: "Blender 没有写出提交文件，请再保存一次。",
    });
    return;
  }
  const initial = attempt.initialSnapshot ?? snapshot;
  await ctx.store.mutate((state) => {
    state.submissions[submissionId] = {
      submissionId,
      sessionId: attempt.ownerSessionId,
      attemptId: attempt.attemptId,
      templateId: TEMPLATE_ID,
      templateVersion: TEMPLATE_VERSION,
      savedAt: iso(ctx.hooks.now()),
      explanation: command.explanation ?? "",
      initialSnapshot: initial,
      finalSnapshot: snapshot,
      artifactPath,
      artifactBytes: info.size,
    };
    const record = state.attempts[attempt.attemptId];
    if (record) {
      record.submissionId = submissionId;
      record.state = "submitted";
      record.lastSnapshot = snapshot;
      record.updatedAt = iso(ctx.hooks.now());
    }
    const stored = state.commands[command.commandId];
    if (stored) stored.submissionId = submissionId;
  }, { verify: "full" });
  await finishCommand(ctx, command.commandId, { submissionId, snapshot });
}

async function receiveReceipt(
  ctx: ConnectorContext,
  body: Record<string, unknown>,
): Promise<void> {
  requireExtensionRequest(ctx, body);
  requireTargetSession(ctx, body, "回执");
  const commandId = requireUuid(body, "commandId");
  const attemptId = requireUuid(body, "attemptId");
  const leaseId = requireUuid(body, "leaseId");
  const outcome = body["outcome"];
  if (outcome !== "succeeded" && outcome !== "failed") {
    fail(400, "invalid_request", "字段 outcome 必须是 succeeded 或 failed。");
  }
  if (body["templateId"] !== TEMPLATE_ID || body["templateVersion"] !== TEMPLATE_VERSION) {
    fail(409, "receipt_conflict", "回执的模板身份与本机记录不一致。");
  }

  const state = ctx.store.read();
  const command = state.commands[commandId];
  if (!command) fail(409, "receipt_conflict", "这条指令不在本机记录里。");
  const attempt = state.attempts[command.attemptId];
  if (!attempt) fail(409, "receipt_conflict", "这条指令对应的练习不存在。");
  if (command.attemptId !== attemptId) {
    fail(409, "receipt_conflict", "回执的练习与指令不一致。");
  }
  if (command.state === "succeeded" || command.state === "failed") {
    if (command.state === outcome) return;
    fail(409, "receipt_conflict", "这条指令已经结束，不接受相反结果。");
  }
  if (command.leaseId === null || command.leaseId !== leaseId || !command.leaseExpiresAt ||
      Date.parse(command.leaseExpiresAt) <= ctx.hooks.now().getTime()) {
    fail(409, "receipt_conflict", "租约已失效或被更新，回执不再接受。");
  }

  const document = parseExtensionDocument(body["document"], true);
  ctx.extension.lastSeenAt = iso(ctx.hooks.now());
  ctx.extension.document = document;
  // 回执也会换文档（open_exercise 之后就是练习副本）：会话那份跟着更新，
  // 否则 /status 里的文件名还停在轮询时的空白工程。
  const session = parseExtensionIdentity(body).extensionSession;
  if (session !== null && ctx.extension.sessions[session]) {
    ctx.extension.sessions[session].document = document;
  }
  ctx.extension.inFlight = null;

  if (outcome === "failed") {
    const error = body["error"];
    if (typeof error !== "object" || error === null) {
      fail(400, "invalid_request", "失败回执必须带 error。");
    }
    const code = (error as Record<string, unknown>)["code"];
    const message = (error as Record<string, unknown>)["message"];
    if (typeof code !== "string" || typeof message !== "string") {
      fail(400, "invalid_request", "失败回执的 error 形状不对。");
    }
    await ctx.store.mutate((next) => {
      const record = next.commands[commandId];
      if (record) {
        record.state = "failed";
        record.error = { code: code as ErrorCode, message };
      }
    });
    if (code === "different_project" || code === "unsaved_changes") {
      await markAttemptProblem(ctx, attempt.attemptId, { code: code as ErrorCode, message });
    }
    return;
  }

  const result = body["result"];
  if (typeof result !== "object" || result === null || Array.isArray(result)) {
    fail(400, "invalid_request", "成功回执必须带 result。");
  }
  const resultRecord = result as Record<string, unknown>;

  if (command.type === "select_key_light") {
    if (resultRecord["selectedRole"] !== "key-light") {
      fail(400, "invalid_request", "定位主光的回执必须报告 key-light。");
    }
    await finishCommand(ctx, commandId, { selectedRole: "key-light" });
    return;
  }

  if (command.type === "capture_view") {
    // 「拍一张」只交本次视口状态与这一次的画面；场景快照仍由 read_scene 交。
    if (!document.path || !samePath(document.path, attempt.exercisePath)) {
      return rejectWrongDocument(ctx, command, "回到这份练习再拍。");
    }
    const view = parseViewState(resultRecord["view"]);
    const frame = reportedFrame(resultRecord);
    const record: ViewRecord = { commandId, capturedAt: iso(ctx.hooks.now()), ...view };
    if (!command.stepId) {
      await ctx.store.mutate((next) => {
        const current = next.attempts[attempt.attemptId];
        if (!current) return;
        // 只在旧的视角采集练习记下一个观察位置。
        current.views = [
          ...current.views.filter((item) => item.commandId !== commandId),
          record,
        ].slice(-MAX_VIEWS);
        current.updatedAt = iso(ctx.hooks.now());
      });
    }
    const stored = await captureFrame(ctx, attempt, commandId, command, resultRecord, frame);
    return finishCommand(ctx, commandId, {
      view: record,
      ...await receiptFrame(ctx, attempt.attemptId, stored, parseFrameState(resultRecord["frameState"])),
    });
  }

  const snapshot = parseSnapshot(resultRecord["snapshot"], attempt.lessonId);
  if (
    snapshot.attemptId !== attempt.attemptId ||
    snapshot.sessionId !== attempt.ownerSessionId ||
    snapshot.templateVersion !== attempt.templateVersion
  ) {
    fail(409, "receipt_conflict", "快照身份与本次练习不一致。");
  }
  if (!document.path || !samePath(document.path, attempt.exercisePath)) {
    return rejectWrongDocument(ctx, command, "回执里的文档路径不是这份练习。");
  }

  if (command.type === "open_exercise") {
    await ctx.store.mutate((next) => {
      const record = next.attempts[attempt.attemptId];
      if (!record) return;
      record.initialSnapshot ??= snapshot;
      record.lastSnapshot = snapshot;
      record.problem = null;
      if (record.state !== "submitted") record.state = "created";
      record.updatedAt = iso(ctx.hooks.now());
    });
    await finishCommand(ctx, commandId, { snapshot });
    return;
  }

  if (command.type === "read_scene") {
    const frame = reportedFrame(resultRecord);
    const frameState = parseFrameState(resultRecord["frameState"]);
    await ctx.store.mutate((next) => {
      const record = next.attempts[attempt.attemptId];
      if (!record) return;
      record.lastSnapshot = snapshot;
      record.updatedAt = iso(ctx.hooks.now());
    });
    const creationDigests = resultRecord["creationDigests"];
    const stored = await captureFrame(ctx, attempt, commandId, command, resultRecord, frame);
    if (frame === null) {
      // 没取到实机画面：如实记一条（后台无头、窗口抓不到都走这里），别让网页
      // 以为「有图但没加载出来」。判分照常，学生再点一次检查就是重拍。
      await markAttemptProblem(ctx, attempt.attemptId, {
        code: "frame_unavailable",
        message: `这次检查没能取到实机画面：${frameState?.reason ?? "原因未知"}。判分照常，可再点一次检查重拍。`,
      });
    }
    // Only a student's earlier check in this copy can supply the hard-edge observation.
    const pointShadowCommandId = attempt.lessonId !== "light-04-kinds" ? undefined
      : snapshot.lights?.["key-light"]?.type === "POINT" ? commandId
      : latestPointShadowCommand(ctx.store.read(), attempt);
    await finishCommand(ctx, commandId, {
      snapshot,
      ...(pointShadowCommandId ? { pointShadowCommandId } : {}),
      ...await receiptFrame(ctx, attempt.attemptId, stored, frameState),
      ...(attempt.lessonId === "creation-01" && command.stepId === "submit" ? { creationDigests } : {}),
    });
    return;
  }

  await saveSubmission(ctx, command, attempt, snapshot);
}

/** 已配对的扩展端点；尚未拿到 bearer 的 pair/attach 在路由里单独放行。 */
const extensionRoutes: Readonly<
  Record<string, (ctx: ConnectorContext, body: Record<string, unknown>) => Promise<object | void>>
> = {
  "/extension/poll": poll,
  "/extension/capability-events": receiveCapabilityEvents,
  "/extension/receipts": receiveReceipt,
};

export async function handleExtension(
  ctx: ConnectorContext,
  request: IncomingMessage,
  response: ServerResponse,
  path: string,
  method: string,
): Promise<void> {
  if (method !== "POST")
    fail(405, "invalid_request", "扩展接口只接受 POST。");
  const progressRevision = ctx.progressRevision;

  if (path === "/extension/pair") {
    const body = await readObjectBody(request);
    return sendJson(response, 200, await pairExtension(ctx, body));
  }

  // 「接入此窗口」自带身份、不要旧凭据：它本身就是来换一份新 bearer 的。
  if (path === "/extension/attach") {
    const body = await readObjectBody(request);
    const result = await attachWindow(ctx, body);
    return sendJson(response, result.status, result.body);
  }

  requireExtensionToken(ctx, request);

  const receive = extensionRoutes[path];
  if (!receive) fail(404, "invalid_request", "没有这个扩展接口。");
  const body = await readObjectBody(request);
  const result = await queueProgressWrite(ctx, async () => receive(ctx, body), progressRevision);
  sendJson(response, 200, path === "/extension/receipts" ? { accepted: true } : result);
}
