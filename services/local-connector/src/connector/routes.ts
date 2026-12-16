/**
 * HTTP 请求分发、浏览器本机 API 路由。
 *
 * 固定路径用 `apiRoutes` 声明表；带练习号的子路由用「方法 + 段数 + 第三段」声明表，
 * 免得每条都重复一遍 `method === … && segments.length === …`。
 */

import { join } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  attemptCapabilityView as viewAttemptCapabilities,
  summarize as summarizeCapabilities,
} from "../capability-ledger.ts";
import {
  PROTOCOL_VERSION,
  type ErrorCode,
  asBody,
  fail,
  isUuid,
  parseAnswerBody,
  reject,
} from "../protocol.ts";
import type { AnswerRecord, AttemptRecord } from "../store.ts";
import type { ViewportMode, ViewportRect, ViewportSlot } from "../viewport-bridge.ts";
import { practiceAccess, showWebResult } from "./native-practice.ts";
import { setActiveGuide } from "./active-guide.ts";
import { createOrReuseAttempt, recordOutcome } from "./attempts.ts";
import { enqueueCommand, enqueueSubmission, sweep } from "./commands.ts";
import { sendCreationFile } from "./creation.ts";
import { handleExtension } from "./extension.ts";
import {
  applyCorsHeaders,
  assertBrowserRequest,
  assertLocal,
  readBody,
  readObjectBody,
  requireSessionId,
  sendFile,
  sendJson,
  serveStatic,
  touchSession,
  writeError,
} from "./http.ts";
import { lessonTemplates } from "./lessons.ts";
import {
  archiveHomework,
  fileInfo,
  frameView,
  homeworkView,
  homeworkViews,
  picture,
  resolveFrameLessonId,
  sendFrameFile,
  sendHomeworkFile,
  sendSubmissionFile,
} from "./media.ts";
import { issuePairingCode, launchClassroomBlender, rescanBlender, startPicker } from "./pairing.ts";
import { updatesDirectory } from "./addon-update.ts";
import { queueProgressWrite, resetStudentProgress } from "./reset.ts";
import {
  activeBlenderPid,
  answerView,
  attemptView,
  commandView,
  statusView,
  submissionList,
  submissionView,
} from "./status.ts";
import {
  API_PREFIX,
  COOKIE_NAME,
  COOKIE_PATH,
  SESSION_TTL_MS,
  type ConnectorContext,
  iso,
} from "./types.ts";

function resource<T>(records: Record<string, T>, id: string | undefined, code: ErrorCode, message: string): T {
  const record = isUuid(id) ? records[id] : undefined;
  if (!record) fail(404, code, message);
  return record;
}

function missingRoute(): never {
  return fail(404, "invalid_request", "没有这个接口。");
}

/** 一条路由要用的全部请求上下文；处理器按需取字段。 */
interface RouteContext {
  ctx: ConnectorContext;
  request: IncomingMessage;
  response: ServerResponse;
  url: URL;
  method: string;
  sessionId: string;
  segments: string[];
  progressRevision: number;
}

type RouteHandler<Extra = object> = (route: RouteContext & Extra) => void | Promise<void>;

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
    if (request.method !== "GET" && request.method !== "HEAD") {
      reject(405, "该路径只接受读取。");
    }
    const updateFile = url.pathname === "/downloads/sketch_classroom-update.json"
      ? "sketch_classroom-update.json"
      : url.pathname === "/downloads/sketch_classroom.zip" ? "sketch_classroom.zip" : null;
    if (updateFile) {
      assertLocal(ctx, request);
      const root = updatesDirectory(ctx);
      if (await sendFile(root, join(root, updateFile), response)) return;
      response.writeHead(404, { "Cache-Control": "no-store" }).end();
      return;
    }
    const served = await serveStatic(ctx.options.webRoot, url.pathname, response);
    if (!served) {
      response.writeHead(404, { "Cache-Control": "no-store" }).end();
    }
  } catch (error) {
    writeError(response, error);
  }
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
  const origin = request.headers.origin;
  const sameOrigin = origin === `http://${host}`;
  const extensionRequest = path.startsWith("/extension/");
  const remoteAllowed =
    !extensionRequest && origin !== undefined &&
    (ctx.options.allowedOrigins ?? []).includes(origin);

  if (
    !remoteAllowed &&
    (request.headers["sec-fetch-site"] === "cross-site" || (origin !== undefined && !sameOrigin))
  ) {
    fail(403, "origin_forbidden", "请从本机课程页面操作。");
  }

  // 原生扩展可不带 Origin，具体凭据由扩展路由校验。
  if (extensionRequest) {
    return handleExtension(ctx, request, response, path, method);
  }

  if (remoteAllowed) {
    applyCorsHeaders(response, origin, method === "OPTIONS" &&
      ctx.options.allowPrivateNetwork === true &&
      request.headers["access-control-request-private-network"] === "true");
  }
  if (method === "OPTIONS") {
    if (sameOrigin || remoteAllowed) {
      response.writeHead(204).end();
      return;
    }
    fail(403, "origin_forbidden", "请从本机课程页面操作。");
  }

  assertBrowserRequest(request, sameOrigin || remoteAllowed);

  if (path === "/browser/session" && method === "POST") {
    await readBody(request);
    const sessionId = ctx.hooks.newId();
    const now = ctx.hooks.now();
    const expiresAt = iso(new Date(now.getTime() + SESSION_TTL_MS));
    await ctx.store.mutate((state) => {
      state.sessions[sessionId] = { createdAt: iso(now), expiresAt };
    });
    const sameSite = remoteAllowed ? "SameSite=None; Secure" : "SameSite=Strict";
    response.setHeader(
      "Set-Cookie",
      `${COOKIE_NAME}=${sessionId}; HttpOnly; ${sameSite}; Path=${COOKIE_PATH}; Max-Age=${Math.floor(
        SESSION_TTL_MS / 1000,
      )}`,
    );
    if (ctx.options.packageBuild) {
      response.setHeader("X-Sketch-Package-Build", ctx.options.packageBuild);
    }
    return sendJson(response, 200, {
      protocolVersion: PROTOCOL_VERSION,
      expiresAt,
      sessionToken: sessionId,
      ...(sameOrigin ? { dataDir: ctx.store.dir } : {}),
    });
  }

  const sessionId = requireSessionId(ctx, request);
  await touchSession(ctx, sessionId);
  await sweep(ctx);

  const route: RouteContext = {
    ctx, request, response, url, method, sessionId,
    segments: path.split("/").filter((segment) => segment.length > 0),
    progressRevision: ctx.progressRevision,
  };
  const fixed = apiRoutes.find(({ method: expected, path: expectedPath }) =>
    expected === method && expectedPath === path);
  if (fixed) return fixed.run(route);

  const [head, ...rest] = route.segments;
  if (head === "attempts" && rest.length >= 1) return handleAttemptRoutes(route);
  if (head === "submissions" && rest.length >= 1) return handleSubmissionRoutes(route);
  if (head === "homework" && rest.length <= 2 && method === "GET") return handleHomeworkRoutes(route);
  if (head === "answers" && rest.length <= 1) return handleAnswerRoutes(route);

  missingRoute();
}

interface ApiRoute {
  method: string;
  path: string;
  run: RouteHandler;
}

function get(path: string, view: (route: RouteContext) => object): ApiRoute {
  return { method: "GET", path, run: (route) => sendJson(route.response, 200, view(route)) };
}

/**
 * 不带路径参数的浏览器 API。
 * 每个处理器自己读请求体；`POST` 一律先 `readBody`，避免连接被挂住。
 */
const apiRoutes: readonly ApiRoute[] = [
  get("/status", ({ ctx, sessionId, url }) =>
    statusView(ctx, sessionId, url.searchParams.get("lessonId"))),
  { method: "POST", path: "/active-guide", run: async ({ ctx, request, response, progressRevision }) => {
    const body = await readBody(request);
    await queueProgressWrite(ctx, () => Promise.resolve(setActiveGuide(ctx, body)), progressRevision);
    sendJson(response, 200, { accepted: true });
  } },
  get("/viewport", ({ ctx }) => ctx.viewport.status(activeBlenderPid(ctx))),
  { method: "POST", path: "/viewport", run: handleViewportSync },
  { method: "POST", path: "/setup/blender-picker", run: async ({ ctx, request, response }) => {
    await readBody(request);
    return startPicker(ctx, response);
  } },
  { method: "POST", path: "/setup/blender-launch", run: async ({ ctx, request, response }) => {
    await readBody(request);
    sendJson(response, 200, await launchClassroomBlender(ctx));
  } },
  { method: "POST", path: "/blender/rescan", run: async ({ ctx, request, response, sessionId }) => {
    await readBody(request);
    await rescanBlender(ctx);
    sendJson(response, 200, statusView(ctx, sessionId, null));
  } },
  { method: "POST", path: "/pairing-codes", run: async ({ ctx, request, response, progressRevision }) => {
    await readBody(request);
    sendJson(response, 200, await queueProgressWrite(ctx, () => issuePairingCode(ctx), progressRevision));
  } },
  { method: "POST", path: "/attempts", run: async ({ ctx, request, response, sessionId, progressRevision }) => {
    const body = await readObjectBody(request);
    // Keep the current-attempt comparison and copy creation in one serial operation.
    const view = await queueProgressWrite(
      ctx, () => createOrReuseAttempt(ctx, sessionId, body), progressRevision,
    );
    sendJson(response, 200, view);
  } },
  get("/submissions", ({ ctx, url }) => {
    const lessonId = url.searchParams.get("lessonId");
    if (lessonId !== null && lessonTemplates[lessonId] === undefined) {
      fail(400, "invalid_request", "没有这门课的提交列表。");
    }
    return submissionList(ctx, lessonId);
  }),
  get("/capabilities", ({ ctx, url }) => {
    const state = ctx.store.read();
    if (url.searchParams.get("include") === "album") {
      // Index only. Do not stat every historical screenshot or expose filesystem paths.
      // Graduation always uses the original handler to verify both exported files.
      const album = Object.values(state.homework)
        .filter(row => row.lessonId !== "creation-01")
        .map(({ lessonId, stepId, attemptId, passed, savedAt, homeworkId, imagePath, render }) => ({
          lessonId, stepId, attemptId, passed, savedAt,
          ...(passed && (imagePath || render) ? { preview: `/local-blender/v1/homework/${homeworkId}/image.png` } : {}),
        }));
      return { protocolVersion: PROTOCOL_VERSION, album };
    }
    // The home page needs pass evidence, not a filesystem check for every screenshot.
    // Graduation still goes through homeworkView to verify both exported files.
    const history = url.searchParams.get("include") === "progress" ? Object.values(state.homework) : undefined;
    const access = history && practiceAccess(history);
    const passedSteps = history
      ? history
          .filter((row) => row.lessonId !== "creation-01")
          .map(({ attemptId, lessonId, stepId, passed }) => ({ attemptId, lessonId, stepId, passed }))
      : undefined;
    return {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: summarizeCapabilities(Object.values(state.attempts)),
      ...(access ? { passedSteps, free: access.free, limits: access.limits, cleared: access.cleared } : {}),
    };
  }),
  { method: "POST", path: "/progress/reset", run: async ({ ctx, request, response }) => {
    const body = await readObjectBody(request);
    const requestId = body["requestId"];
    if (requestId !== undefined && !isUuid(requestId)) fail(400, "invalid_request", "重置请求无效。");
    sendJson(response, 200, await resetStudentProgress(ctx, requestId));
  } },
];

function coordinates<const K extends string>(value: unknown, keys: readonly K[]): Record<K, number> {
  const body = asBody(value);
  return Object.fromEntries(keys.map((key) => [key, Number(body[key])])) as Record<K, number>;
}

async function handleViewportSync(
  { ctx, request, response }: RouteContext,
): Promise<void> {
  const body = await readObjectBody(request);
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
  const rect: ViewportRect | undefined = body["rect"] === undefined
    ? undefined : coordinates(body["rect"], ["x", "y", "width", "height"]);
  if (rect && !Object.values(rect).every(Number.isFinite)) {
    fail(400, "invalid_request", "视口区域的 rect 必须是有限数字。");
  }
  const slot: ViewportSlot | undefined = body["slot"] === undefined
    ? undefined : coordinates(body["slot"], ["left", "top", "width", "height"]);
  if (slot) {
    const { left, top, width, height } = slot;
    if (!Object.values(slot).every(Number.isFinite) || left < 0 || top < 0 ||
        width <= 0 || height <= 0 || left + width > 1.001 || top + height > 1.001) {
      fail(400, "invalid_request", "视口区域的 slot 必须在 0 到 1 之间且宽高为正。");
    }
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

type AttemptBodyWriter<T> = (
  ctx: ConnectorContext, attempt: AttemptRecord, body: Record<string, unknown>,
) => Promise<T>;

interface AttemptContext extends RouteContext {
  attemptId: string;
  attempt: AttemptRecord;
  writeAttempt: <T>(write: AttemptBodyWriter<T>) => Promise<T>;
}

/**
 * `/attempts/{id}/…` 子路由：键是「方法 + 段数 + 第三段」。
 * 空第三段代表 `/attempts/{id}` 本身。
 */
const attemptRoutes: Readonly<Record<string, RouteHandler<AttemptContext>>> = {
  "GET 2 ": ({ ctx, response, sessionId, url, attempt }) =>
    sendJson(response, 200, attemptView(ctx, attempt, sessionId, url.searchParams.get("lessonId"))),
  "POST 3 commands": async ({ ctx, response, writeAttempt }) =>
    sendJson(response, 202, commandView(ctx, await writeAttempt(enqueueCommand))),
  "GET 3 capabilities": ({ response, attempt }) =>
    sendJson(response, 200, viewAttemptCapabilities(attempt)),
  "POST 3 outcome": async ({ response, writeAttempt }) =>
    sendJson(response, 200, await writeAttempt(recordOutcome)),
  "GET 3 frames": async ({ ctx, response, url, attempt }) => {
    const requested = url.searchParams.get("lessonId");
    const frames = requested
      ? attempt.frames.filter((frame) => resolveFrameLessonId(ctx, attempt, frame) === requested)
      : attempt.frames;
    sendJson(response, 200, {
      attemptId: attempt.attemptId,
      frames: await Promise.all(
        frames.map((frame) => frameView(ctx, attempt.attemptId, frame)),
      ),
    });
  },
  "GET 4 frames": async ({ ctx, response, url, attempt, attemptId, segments }) => {
    const fileName = segments[3] ?? "";
    const commandId = fileName.endsWith(".png") ? fileName.slice(0, -4) : "";
    const frame = attempt.frames.find((item) => item.commandId === commandId);
    if (!frame) fail(404, "frame_not_found", "没有这张画面。");
    // `image=frame` 固定取「点击检查那一刻的实机原图」，不让随后的正式渲染顶替它。
    if (url.searchParams.get("image") === "frame") {
      if (!await fileInfo(frame.filePath)) {
        fail(404, "frame_not_found", "这次检查的实机画面不在本机了，重新点一次检查即可重拍。");
      }
      return sendFrameFile(response, frame.filePath);
    }
    const pic = await picture(ctx, attemptId, commandId, frame.filePath, frame.render);
    if (!pic.path) fail(404, "frame_not_found", "这张画面仍在生成或已不在本机。");
    return sendFrameFile(response, pic.path);
  },
  "POST 3 homework": async ({ ctx, response, writeAttempt }) => {
    const archived = await writeAttempt(archiveHomework);
    if (archived.record) showWebResult(ctx, archived.record);
    sendJson(response, archived.status, archived.view);
  },
  "GET 3 homework": async ({ ctx, response, attempt }) => {
    const state = ctx.store.read();
    sendJson(response, 200, {
      attemptId: attempt.attemptId,
      homework: await homeworkViews(
        ctx,
        Object.values(state.homework).filter((item) => item.attemptId === attempt.attemptId),
      ),
    });
  },
  "POST 3 submissions": async ({ ctx, response, writeAttempt }) =>
    sendJson(response, 202, commandView(ctx, await writeAttempt(enqueueSubmission))),
  "GET 4 commands": ({ ctx, response, attempt, segments }) => {
    const command = resource(ctx.store.read().commands, segments[3], "command_not_found", "没有这条指令。");
    if (command.attemptId !== attempt.attemptId) {
      fail(404, "command_not_found", "没有这条指令。");
    }
    sendJson(response, 200, commandView(ctx, command));
  },
};

async function handleAttemptRoutes(route: RouteContext): Promise<void> {
  const { ctx, request, segments, progressRevision } = route;
  const attemptId = segments[1] ?? "";
  const readAttempt = () =>
    resource(ctx.store.read().attempts, attemptId, "attempt_not_found", "没有这份练习。");
  const attempt = readAttempt();
  const writeAttempt = async <T>(write: AttemptBodyWriter<T>) => {
    const body = await readObjectBody(request);
    return queueProgressWrite(ctx, () => write(ctx, readAttempt(), body), progressRevision);
  };
  const entry = attemptRoutes[`${route.method} ${segments.length} ${segments[2] ?? ""}`];
  if (!entry) return missingRoute();
  return entry({ ...route, attemptId, attempt, writeAttempt });
}

async function handleSubmissionRoutes(route: RouteContext): Promise<void> {
  const { ctx, response, sessionId, method, segments } = route;
  const submission = resource(
    ctx.store.read().submissions, segments[1], "submission_not_found", "没有这份提交。",
  );

  if (segments.length === 2 && method === "GET") {
    return sendJson(response, 200, submissionView(submission, sessionId));
  }
  if (segments.length === 3 && segments[2] === "file" && method === "GET") {
    return sendSubmissionFile(ctx, response, submission.submissionId);
  }

  missingRoute();
}

async function handleHomeworkRoutes(route: RouteContext): Promise<void> {
  const { ctx, response, url, segments } = route;
  if (segments.length === 1) {
    const lessonId = url.searchParams.get("lessonId");
    if (lessonId === null) {
      fail(400, "invalid_request", "按关卡查作业要带 lessonId。");
    }
    if (lessonTemplates[lessonId] === undefined) {
      fail(400, "invalid_request", "没有这门课的作业列表。");
    }
    // 按关卡跨练习汇总：学生换过练习、重开过副本，同一关的作业仍是同一条线。
    return sendJson(response, 200, {
      lessonId,
      homework: await homeworkViews(
        ctx,
        Object.values(ctx.store.read().homework).filter((item) => item.lessonId === lessonId),
      ),
    });
  }

  const homework = resource(ctx.store.read().homework, segments[1], "homework_not_found", "没有这条作业。");

  if (segments.length === 2) {
    return sendJson(response, 200, await homeworkView(ctx, homework));
  }
  if (segments.length === 3 && (segments[2] === "final.png" || segments[2] === "final.blend")) {
    return sendCreationFile(ctx, response, homework, segments[2]);
  }
  if (segments[2] === "image.png") {
    return sendHomeworkFile(ctx, response, homework, url.searchParams.get("size") === "album");
  }

  missingRoute();
}

async function handleAnswerRoutes(route: RouteContext): Promise<void> {
  const { ctx, request, response, url, method, segments, progressRevision } = route;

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
    return sendJson(response, 200, answerView(record));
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
      return sendJson(
        response,
        200,
        url.searchParams.get("history") === "true"
          ? { answers: [...(state.reflectionHistory?.[questionId] ?? []), view] }
          : view,
      );
    }
    const answers = Object.values(state.answers).map((item) => answerView(item));
    const unitId = url.searchParams.get("unitId");
    const filtered = unitId === null ? answers : answers.filter((item) => item.unitId === unitId);
    return sendJson(response, 200, {
      ...(unitId === null ? {} : { unitId }),
      answers: filtered.sort((left, right) => right.answeredAt.localeCompare(left.answeredAt)),
    });
  }

  fail(404, "invalid_request", "没有这个接口。");
}
