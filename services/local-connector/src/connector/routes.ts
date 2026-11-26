/**
 * HTTP 请求分发、浏览器本机 API 路由与旧版课程入口路由。
 */

import { stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  attemptCapabilityView as viewAttemptCapabilities,
  summarize as summarizeCapabilities,
} from "../capability-ledger.ts";
import {
  PROTOCOL_VERSION,
  asBody,
  fail,
  isUuid,
  parseAnswerBody,
  reject,
} from "../protocol.ts";
import { serveStatic } from "../static.ts";
import type { AnswerRecord, AttemptRecord } from "../store.ts";
import type { ViewportMode, ViewportRect, ViewportSlot } from "../viewport-bridge.ts";
import { createLegacyCopy, createOrReuseAttempt, recordOutcome } from "./attempts.ts";
import { enqueueCommand, enqueueSubmission, sweep } from "./commands.ts";
import { sendCreationFile } from "./creation.ts";
import { handleExtension } from "./extension.ts";
import {
  applyCorsHeaders,
  assertBrowserRequest,
  assertLocal,
  isAllowedRemoteOrigin,
  readBody,
  requireSessionId,
  sendJson,
  touchSession,
  writeError,
} from "./http.ts";
import { knownLessons, lessonTemplates } from "./lessons.ts";
import {
  archiveHomework,
  frameView,
  homeworkView,
  homeworkViews,
  picture,
  resolveFrameLessonId,
  sendFrameFile,
  sendHomeworkFile,
  sendSubmissionFile,
} from "./media.ts";
import { issuePairingCode, launchClassroomBlender, startPicker } from "./pairing.ts";
import { queueProgressWrite, resetStudentProgress } from "./reset.ts";
import {
  activeBlenderPid,
  answerView,
  attemptView,
  commandView,
  statusView,
  submissionList,
} from "./status.ts";
import {
  API_PREFIX,
  COOKIE_NAME,
  COOKIE_PATH,
  SESSION_TTL_MS,
  type ConnectorContext,
  iso,
} from "./types.ts";

export async function handleRequest(
  ctx: ConnectorContext,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  try {
    const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "127.0.0.1"}`);
    if (url.pathname === API_PREFIX || url.pathname.startsWith(`${API_PREFIX}/`)) {
      await handleApi(ctx, request, response, url);
      return;
    }
    if (url.pathname.startsWith("/local-blender/")) {
      await handleLegacy(ctx, request, response, url);
      return;
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      reject(405, "该路径只接受读取。");
    }
    const served = await serveStatic(ctx.options.webRoot, url.pathname, response);
    if (!served) {
      response.writeHead(404, { "Cache-Control": "no-store" }).end();
    }
  } catch (error) {
    writeError(response, error);
  }
}

/** 旧课程页仍在用的 `POST /local-blender/:lesson`，只负责把个人副本交给 Blender。 */
async function handleLegacy(
  ctx: ConnectorContext,
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
): Promise<void> {
  const host = assertLocal(ctx, request);
  if (request.method !== "POST")
    fail(405 as unknown as number, "invalid_request", "只接受 POST。");
  assertBrowserRequest(ctx, request, host);
  const lesson = url.pathname.slice("/local-blender/".length);
  if (!knownLessons.has(lesson)) fail(404, "template_not_found", "没有这份练习。");
  await readBody(request);
  const attempt = await createLegacyCopy(ctx, lesson);
  sendJson(response, 202, { lesson, exerciseId: attempt });
}

async function handleApi(
  ctx: ConnectorContext,
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
): Promise<void> {
  const host = assertLocal(ctx, request);
  const path = url.pathname.slice(API_PREFIX.length);
  const method = request.method ?? "GET";
  const progressRevision = ctx.progressRevision;

  // 扩展接口自带 bearer，先于浏览器同源校验。
  if (path.startsWith("/extension/")) {
    return handleExtension(ctx, request, response, path, method);
  }

  applyCorsHeaders(ctx, request, response);
  if (method === "OPTIONS") {
    if (isAllowedRemoteOrigin(ctx, request.headers.origin)) {
      response.writeHead(204).end();
      return;
    }
    fail(403, "origin_forbidden", "请从本机课程页面操作。");
  }

  assertBrowserRequest(ctx, request, host);

  if (path === "/browser/session" && method === "POST") {
    await readBody(request);
    const sessionId = ctx.hooks.newId();
    const now = ctx.hooks.now();
    const expiresAt = iso(new Date(now.getTime() + SESSION_TTL_MS));
    await ctx.store.mutate((state) => {
      state.sessions[sessionId] = { createdAt: iso(now), expiresAt };
    });
    const isHttpsRemote = Boolean(
      request.headers.origin?.startsWith("https://") &&
        isAllowedRemoteOrigin(ctx, request.headers.origin),
    );
    const sameSite = isHttpsRemote ? "SameSite=None; Secure" : "SameSite=Strict";
    response.setHeader(
      "Set-Cookie",
      `${COOKIE_NAME}=${sessionId}; HttpOnly; ${sameSite}; Path=${COOKIE_PATH}; Max-Age=${Math.floor(
        SESSION_TTL_MS / 1000,
      )}`,
    );
    if (ctx.options.packageBuild) {
      response.setHeader("X-Sketch-Package-Build", ctx.options.packageBuild);
    }
    sendJson(response, 200, { protocolVersion: PROTOCOL_VERSION, expiresAt });
    return;
  }

  const sessionId = requireSessionId(ctx, request);
  await sweep(ctx);

  if (path === "/status" && method === "GET") {
    // 不带 `lessonId` 时只看默认模板槽，与 v0.1 一致；带上学区就按关卡找那一份。
    sendJson(response, 200, statusView(ctx, sessionId, url.searchParams.get("lessonId")));
    await touchSession(ctx, sessionId);
    return;
  }

  if (path === "/viewport" && method === "GET") {
    sendJson(response, 200, ctx.viewport.status(activeBlenderPid(ctx)));
    return;
  }

  if (path === "/viewport" && method === "POST") {
    await handleViewportSync(ctx, request, response);
    return;
  }

  if (path === "/setup/blender-picker" && method === "POST") {
    await readBody(request);
    await startPicker(ctx, response);
    return;
  }

  if (path === "/setup/blender-launch" && method === "POST") {
    await readBody(request);
    sendJson(response, 200, await launchClassroomBlender(ctx));
    return;
  }

  if (path === "/pairing-codes" && method === "POST") {
    await readBody(request);
    const code = await queueProgressWrite(ctx, () => issuePairingCode(ctx), progressRevision);
    sendJson(response, 200, code);
    return;
  }

  if (path === "/attempts" && method === "POST") {
    const body = asBody(await readBody(request));
    // Keep the current-attempt comparison and copy creation in one serial operation.
    const view = await queueProgressWrite(ctx, () => createOrReuseAttempt(ctx, sessionId, body), progressRevision);
    sendJson(response, 200, view);
    return;
  }

  if (path === "/submissions" && method === "GET") {
    const lessonId = url.searchParams.get("lessonId");
    if (lessonId !== null && lessonTemplates[lessonId] === undefined) {
      fail(400, "invalid_request", "没有这门课的提交列表。");
    }
    sendJson(response, 200, submissionList(ctx, lessonId));
    return;
  }

  if (path === "/capabilities" && method === "GET") {
    sendJson(response, 200, {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: summarizeCapabilities(Object.values(ctx.store.read().attempts)),
    });
    await touchSession(ctx, sessionId);
    return;
  }

  if (path === "/progress/reset" && method === "POST") {
    const body = asBody(await readBody(request));
    const requestId = body["requestId"];
    if (requestId !== undefined && !isUuid(requestId)) fail(400, "invalid_request", "重置请求无效。");
    const result = await resetStudentProgress(ctx, requestId);
    sendJson(response, 200, result);
    await touchSession(ctx, sessionId);
    return;
  }

  const segments = path.split("/").filter((segment) => segment.length > 0);

  if (segments[0] === "attempts" && segments.length >= 2) {
    await handleAttemptRoutes(ctx, request, response, url, sessionId, method, segments, progressRevision);
    return;
  }

  if (segments[0] === "submissions" && segments.length >= 2) {
    await handleSubmissionRoutes(ctx, response, sessionId, method, segments);
    return;
  }

  if (segments[0] === "homework" && segments.length <= 3 && method === "GET") {
    await handleHomeworkRoutes(ctx, response, url, sessionId, segments);
    return;
  }

  if (segments[0] === "answers" && segments.length <= 2) {
    await handleAnswerRoutes(ctx, request, response, url, sessionId, method, segments, progressRevision);
    return;
  }

  fail(404, "invalid_request", "没有这个接口。");
}

async function handleViewportSync(
  ctx: ConnectorContext,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const body = asBody(await readBody(request));
  const mode = body["mode"];
  if (
    mode !== "inline" &&
    mode !== "fullscreen" &&
    mode !== "hidden" &&
    mode !== "detached" &&
    mode !== "docked"
  ) {
    fail(400, "invalid_request", "字段 mode 必须是 inline、fullscreen、hidden、docked 或 detached。");
  }
  let rect: ViewportRect | undefined;
  if (body["rect"] !== undefined) {
    const rawRect = asBody(body["rect"]);
    const x = Number(rawRect["x"]);
    const y = Number(rawRect["y"]);
    const width = Number(rawRect["width"]);
    const height = Number(rawRect["height"]);
    if (![x, y, width, height].every((item) => Number.isFinite(item))) {
      fail(400, "invalid_request", "视窗坐标 rect 必须是有限数字。");
    }
    rect = { x, y, width, height };
  }
  let slot: ViewportSlot | undefined;
  if (body["slot"] !== undefined) {
    const rawSlot = asBody(body["slot"]);
    const left = Number(rawSlot["left"]);
    const top = Number(rawSlot["top"]);
    const width = Number(rawSlot["width"]);
    const height = Number(rawSlot["height"]);
    if (
      ![left, top, width, height].every((item) => Number.isFinite(item)) ||
      left < 0 ||
      top < 0 ||
      width <= 0 ||
      height <= 0 ||
      left + width > 1.001 ||
      top + height > 1.001
    ) {
      fail(400, "invalid_request", "视窗 slot 必须是客户区内的 0 到 1 比例。");
    }
    slot = { left, top, width, height };
  }
  const hostTitle = typeof body["hostTitle"] === "string" ? body["hostTitle"] : undefined;
  // 缺省和显式 false 要分开：「独立窗口」不带 focus 时按「叫到前面」处理。
  const focus = body["focus"] === undefined ? undefined : body["focus"] === true;
  const status = ctx.viewport.sync(activeBlenderPid(ctx), {
    mode: mode as ViewportMode,
    ...(slot ? { slot } : {}),
    ...(rect ? { rect } : {}),
    ...(hostTitle ? { hostTitle } : {}),
    ...(focus === undefined ? {} : { focus }),
  });
  sendJson(response, 200, status);
}

async function handleAttemptRoutes(
  ctx: ConnectorContext,
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  sessionId: string,
  method: string,
  segments: string[],
  progressRevision: number,
): Promise<void> {
  const attemptId = segments[1];
  if (!isUuid(attemptId)) fail(404, "attempt_not_found", "没有这份练习。");
  const attempt = ctx.store.read().attempts[attemptId];
  if (!attempt) fail(404, "attempt_not_found", "没有这份练习。");

  const writeAttempt = <T>(write: (current: AttemptRecord) => Promise<T>) =>
    queueProgressWrite(ctx, () => {
      const current = ctx.store.read().attempts[attemptId];
      if (!current) fail(404, "attempt_not_found", "没有这份练习。");
      return write(current);
    }, progressRevision);

  if (segments.length === 2 && method === "GET") {
    sendJson(
      response,
      200,
      attemptView(ctx, attempt, sessionId, url.searchParams.get("lessonId")),
    );
    await touchSession(ctx, sessionId);
    return;
  }

  if (segments.length === 3 && segments[2] === "commands" && method === "POST") {
    const body = asBody(await readBody(request));
    const command = await writeAttempt((current) => enqueueCommand(ctx, current, body));
    sendJson(response, 202, commandView(ctx, command));
    return;
  }

  if (segments.length === 3 && segments[2] === "capabilities" && method === "GET") {
    sendJson(response, 200, viewAttemptCapabilities(attempt));
    await touchSession(ctx, sessionId);
    return;
  }

  if (segments.length === 3 && segments[2] === "outcome" && method === "POST") {
    const body = asBody(await readBody(request));
    const view = await writeAttempt((current) => recordOutcome(ctx, current, body));
    sendJson(response, 200, view);
    return;
  }

  if (segments.length === 3 && segments[2] === "frames" && method === "GET") {
    const requestedLessonId = url.searchParams.get("lessonId");
    const matchingFrames = requestedLessonId
      ? attempt.frames.filter(
          (frame) => resolveFrameLessonId(ctx, attempt, frame) === requestedLessonId,
        )
      : attempt.frames;
    sendJson(response, 200, {
      attemptId: attempt.attemptId,
      frames: await Promise.all(
        matchingFrames.map((frame) => frameView(ctx, attempt.attemptId, frame)),
      ),
    });
    await touchSession(ctx, sessionId);
    return;
  }

  if (segments.length === 4 && segments[2] === "frames" && method === "GET") {
    const fileName = segments[3] ?? "";
    const commandId = fileName.endsWith(".png") ? fileName.slice(0, -4) : "";
    const frame = attempt.frames.find((item) => item.commandId === commandId);
    if (!frame) fail(404, "frame_not_found", "没有这张画面。");
    // `image=frame` 固定取「点击检查那一刻的实机原图」，不让随后的正式渲染顶替它。
    if (url.searchParams.get("image") === "frame") {
      const info = await stat(frame.filePath).catch(() => null);
      if (!info?.isFile() || info.size === 0) {
        fail(404, "frame_not_found", "这次检查的实机画面不在本机了，重新点一次检查即可重拍。");
      }
      await sendFrameFile(response, frame.filePath);
      return;
    }
    const pic = await picture(ctx, attemptId, commandId, frame.filePath, frame.render);
    if (!pic.path) fail(404, "frame_not_found", "这张画面仍在生成或已不在本机。");
    await sendFrameFile(response, pic.path);
    return;
  }

  if (segments.length === 3 && segments[2] === "homework" && method === "POST") {
    const body = asBody(await readBody(request));
    const archived = await writeAttempt((current) => archiveHomework(ctx, current, body));
    sendJson(response, archived.status, archived.view);
    return;
  }

  if (segments.length === 3 && segments[2] === "homework" && method === "GET") {
    sendJson(response, 200, {
      attemptId: attempt.attemptId,
      homework: await homeworkViews(
        ctx,
        Object.values(ctx.store.read().homework).filter(
          (homework) => homework.attemptId === attempt.attemptId,
        ),
      ),
    });
    await touchSession(ctx, sessionId);
    return;
  }

  if (segments.length === 3 && segments[2] === "submissions" && method === "POST") {
    const body = asBody(await readBody(request));
    const command = await writeAttempt((current) => enqueueSubmission(ctx, current, body));
    sendJson(response, 202, commandView(ctx, command));
    return;
  }

  if (segments.length === 4 && segments[2] === "commands" && method === "GET") {
    const commandId = segments[3];
    if (!isUuid(commandId)) fail(404, "command_not_found", "没有这条指令。");
    const command = ctx.store.read().commands[commandId];
    if (!command || command.attemptId !== attempt.attemptId) {
      fail(404, "command_not_found", "没有这条指令。");
    }
    sendJson(response, 200, commandView(ctx, command));
    return;
  }

  fail(404, "invalid_request", "没有这个接口。");
}

async function handleSubmissionRoutes(
  ctx: ConnectorContext,
  response: ServerResponse,
  sessionId: string,
  method: string,
  segments: string[],
): Promise<void> {
  const submissionId = segments[1];
  if (!isUuid(submissionId)) fail(404, "submission_not_found", "没有这份提交。");
  const submission = ctx.store.read().submissions[submissionId];
  if (!submission) fail(404, "submission_not_found", "没有这份提交。");

  if (segments.length === 2 && method === "GET") {
    sendJson(response, 200, {
      sessionId,
      attemptId: submission.attemptId,
      templateId: submission.templateId,
      templateVersion: submission.templateVersion,
      submissionId: submission.submissionId,
      savedAt: submission.savedAt,
      explanation: submission.explanation,
      initialSnapshot: submission.initialSnapshot,
      finalSnapshot: submission.finalSnapshot,
    });
    return;
  }

  if (segments.length === 3 && segments[2] === "file" && method === "GET") {
    await sendSubmissionFile(ctx, response, submission.submissionId);
    return;
  }

  fail(404, "invalid_request", "没有这个接口。");
}

async function handleHomeworkRoutes(
  ctx: ConnectorContext,
  response: ServerResponse,
  url: URL,
  sessionId: string,
  segments: string[],
): Promise<void> {
  if (segments.length === 1) {
    const lessonId = url.searchParams.get("lessonId");
    if (lessonId === null) {
      fail(400, "invalid_request", "按关卡查作业要带 lessonId。");
    }
    if (lessonTemplates[lessonId] === undefined) {
      fail(400, "invalid_request", "没有这门课的作业列表。");
    }
    // 按关卡跨练习汇总：学生换过练习、重开过副本，同一关的作业仍是同一条线。
    sendJson(response, 200, {
      lessonId,
      homework: await homeworkViews(
        ctx,
        Object.values(ctx.store.read().homework).filter(
          (homework) => homework.lessonId === lessonId,
        ),
      ),
    });
    await touchSession(ctx, sessionId);
    return;
  }

  const homeworkId = segments[1] ?? "";
  if (!isUuid(homeworkId)) fail(404, "homework_not_found", "没有这条作业。");
  const homework = ctx.store.read().homework[homeworkId];
  if (!homework) fail(404, "homework_not_found", "没有这条作业。");

  if (segments.length === 2) {
    sendJson(response, 200, await homeworkView(ctx, homework));
    await touchSession(ctx, sessionId);
    return;
  }

  if (segments.length === 3 && (segments[2] === "final.png" || segments[2] === "final.blend")) {
    await sendCreationFile(ctx, response, homework, segments[2]);
    return;
  }

  if (segments[2] === "image.png") {
    await sendHomeworkFile(ctx, response, homework);
    return;
  }

  fail(404, "invalid_request", "没有这个接口。");
}

async function handleAnswerRoutes(
  ctx: ConnectorContext,
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  sessionId: string,
  method: string,
  segments: string[],
  progressRevision: number,
): Promise<void> {
  if (method === "POST" && segments.length === 1) {
    const answer = parseAnswerBody(await readBody(request));
    const record = await queueProgressWrite(ctx, () => ctx.store.mutate((next): AnswerRecord => {
      const previous = next.answers[answer.questionId];
      if (previous) {
        if ((previous.kind ?? "look") !== answer.kind) {
          fail(409, "request_conflict", "该题号已有另一种作答记录。");
        }
        if (previous.kind !== "reflect" || answer.kind !== "reflect") return previous;
        if (
          previous.text === answer.text &&
          previous.selfCheck.length === answer.selfCheck.length &&
          previous.selfCheck.every((item, index) => item === answer.selfCheck[index])
        ) {
          return previous;
        }
        next.reflectionHistory ??= {};
        (next.reflectionHistory[answer.questionId] ??= []).push(previous);
      }
      const common = { answeredAt: iso(ctx.hooks.now()) };
      const current =
        "answer" in answer
          ? { ...answer, ...common, passed: answer.choice === answer.answer }
          : { ...answer, ...common };
      next.answers[answer.questionId] = current;
      return current;
    }), progressRevision);
    sendJson(response, 200, answerView(record));
    await touchSession(ctx, sessionId);
    return;
  }

  if (method === "GET") {
    const state = ctx.store.read();
    if (segments.length === 2) {
      const questionId = decodeURIComponent(segments[1] ?? "");
      const found = Object.hasOwn(state.answers, questionId)
        ? state.answers[questionId]
        : undefined;
      if (!found) fail(404, "answer_not_found", "这道题还没有作答记录。");
      const view = answerView(found);
      sendJson(
        response,
        200,
        url.searchParams.get("history") === "true"
          ? { answers: [...(state.reflectionHistory?.[questionId] ?? []), view] }
          : view,
      );
      await touchSession(ctx, sessionId);
      return;
    }
    const answers = Object.values(state.answers).map((item) => answerView(item));
    const unitId = url.searchParams.get("unitId");
    const filtered = unitId === null ? answers : answers.filter((item) => item.unitId === unitId);
    sendJson(response, 200, {
      ...(unitId === null ? {} : { unitId }),
      answers: filtered.sort((left, right) => right.answeredAt.localeCompare(left.answeredAt)),
    });
    await touchSession(ctx, sessionId);
    return;
  }

  fail(404, "invalid_request", "没有这个接口。");
}
