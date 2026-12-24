/**
 * 连接器测试共用测试夹具与辅助函数。
 */

import { request as httpRequest } from "node:http";
import type { IncomingMessage } from "node:http";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, expect } from "vitest";
import lightUnit from "../../../curriculum/levels/light-unit.levels.json" with { type: "json" };
import type { ClassroomStartup, LaunchedProcess } from "./blender.ts";
import { Connector, type ConnectorOptions } from "./connector.ts";
import type { ErrorCode } from "./protocol.ts";

export const templateBytes = Buffer.from("BLENDER-v405-STUB-template-for-protocol-tests");
export const courseTemplateBytes = Buffer.from("BLENDER-v405-STUB-course-template-shadow-tile");

export function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((done) => {
    resolve = () => done();
  });
  return { promise, resolve };
}

export class Clock {
  current = new Date("2026-11-17T09:00:00.000Z");
  now = (): Date => new Date(this.current);
  advance(ms: number): void {
    this.current = new Date(this.current.getTime() + ms);
  }
}

let globalId = 0;
export function nextId(): string {
  globalId += 1;
  return `00000000-0000-4000-8000-${String(globalId).padStart(12, "0")}`;
}

export interface Result {
  status: number;
  body: Record<string, unknown>;
  headers: Headers;
}

export class HttpClient {
  cookie: string | null = null;
  bearer: string | null = null;
  readonly base: string;
  /**
   * 第 8 节的会话身份。装了 0.2.4 的扩展每个进程发一份，这里模拟成客户端字段，
   * 由 `call` 自动并进扩展请求体；设成 null 就是老插件（不发会话）。
   */
  identity: { session: string; addonVersion: string } | null = null;

  constructor(base: string) {
    this.base = base;
  }

  async call(
    method: string,
    path: string,
    body?: unknown,
    extraHeaders?: Record<string, string>,
  ): Promise<Result> {
    const headers: Record<string, string> = { origin: this.base, ...extraHeaders };
    if (this.cookie) headers["cookie"] = this.cookie;
    if (this.bearer) headers["authorization"] = `Bearer ${this.bearer}`;
    if (body !== undefined) headers["content-type"] = "application/json";
    let payload = body;
    if (
      this.identity !== null &&
      typeof body === "object" &&
      body !== null &&
      !Array.isArray(body) &&
      path.startsWith("/local-blender/v1/extension/")
    ) {
      payload = {
        extensionSession: this.identity.session,
        addonVersion: this.identity.addonVersion,
        ...(body as Record<string, unknown>),
      };
    }
    const response = await fetch(`${this.base}${path}`, {
      method,
      headers,
      ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
    });
    const setCookie = response.headers.get("set-cookie");
    if (setCookie) this.cookie = setCookie.split(";")[0] ?? null;
    const text = await response.text();
    const parsed = text.length > 0 ? JSON.parse(text) : {};
    return { status: response.status, body: parsed, headers: response.headers };
  }

  async bootstrap(): Promise<Result> {
    return this.post("/browser/session", {});
  }

  get(path: string, headers?: Record<string, string>): Promise<Result> {
    return this.call("GET", api + path, undefined, headers);
  }

  post(path: string, body?: unknown, headers?: Record<string, string>): Promise<Result> {
    return this.call("POST", api + path, body, headers);
  }
}


const api = "/local-blender/v1";

export const getStatus = (client: HttpClient) => client.call("GET", api + "/status");

export const createAttempt = (client: HttpClient, details: Record<string, unknown> = {}) =>
  client.call("POST", api + "/attempts", { requestId: nextId(), templateId: "light", ...details });

export const queueCommand = (
  client: HttpClient, attemptId: unknown, commandId: string, type: string, details: Record<string, unknown> = {},
) => client.call("POST", api + "/attempts/" + attemptId + "/commands", { commandId, type, ...details });

export const pollExtension = (
  client: HttpClient, protocolVersion: string, instanceId: string, document: unknown,
) => client.call("POST", api + "/extension/poll", { protocolVersion, instanceId, document });

export const pairExtension = (
  client: HttpClient, protocolVersion: string, instanceId: string, code: unknown,
) => client.call("POST", api + "/extension/pair", { protocolVersion, instanceId, code, blenderVersion: "4.5.16" });

export const postReceipt = (
  client: HttpClient, protocolVersion: string, instanceId: string,
  sessionId: string, attemptId: string, details: Record<string, unknown>,
) => client.call("POST", api + "/extension/receipts", {
  protocolVersion, instanceId, sessionId, attemptId, templateId: "light", templateVersion: 1, ...details,
});

export async function expectStatus<T extends { status: number }>(request: Promise<T>, status: number): Promise<T> {
  const result = await request;
  expect(result.status).toBe(status);
  return result;
}

export function expectErrorCode(result: Result, code: ErrorCode): void {
  expect((result.body["error"] as Record<string, unknown>)["code"]).toBe(code);
}

export async function pollCommand(test: Harness, version: string, document: unknown) {
  const response = await expectStatus(pollExtension(test.extension, version, test.instanceId, document), 200);
  return response.body["command"] as Record<string, unknown>;
}

export async function pairTestWindow(
  test: Harness,
  protocolVersion = "0.1",
  details: { addonVersion?: string; hostPid?: number } = {},
): Promise<void> {
  const issued = await expectStatus(test.browser.post("/pairing-codes", {}), 200);
  const paired = await expectStatus(test.extension.post("/extension/pair", {
    protocolVersion, instanceId: test.instanceId, code: String(issued.body["code"]),
    blenderVersion: "4.5.16", ...details,
  }), 200);
  test.extension.bearer = String(paired.body["accessToken"]);
}

export function successfulReceipt(
  test: Harness, version: string, attempt: { sessionId: string; attemptId: string },
  command: Record<string, unknown>, type: string, document: unknown, result: unknown,
): Promise<Result> {
  return postReceipt(test.extension, version, test.instanceId, attempt.sessionId, attempt.attemptId, {
    commandId: String(command["commandId"]),
    leaseId: String(command["leaseId"]),
    type, document, outcome: "succeeded", result,
  });
}

export interface Harness {
  connector: Connector;
  base: string;
  clock: Clock;
  dataDir: string;
  webRoot: string;
  templatesDir: string;
  updatesDir: string;
  browser: HttpClient;
  extension: HttpClient;
  instanceId: string;
  blenderPath: string;
  /** 每次启动记下练习路径与交给子进程的三件东西（第 9.2 节）。 */
  launches: { exercisePath?: string; startup?: ClassroomStartup }[];
  registryDir: string;
  holdLaunch(): void;
  releaseLaunch(): void;
  failLaunch(): void;
  stopBlender(): void;
  close(): Promise<void>;
}

export const cleanups: (() => Promise<void>)[] = [];
export const verificationPort = Number(process.env.SKETCH_CONNECTOR_TEST_PORT ?? 0);

afterEach(async () => {
  while (cleanups.length > 0) {
    const cleanup = cleanups.pop();
    if (cleanup) await cleanup();
  }
});

export async function harness(options?: {
  withBlender?: boolean;
  withCourseTemplate?: boolean;
  withCompositionTemplate?: boolean;
  /** 画室副本：连接器启动时扫模板目录，临时写的文件不算，必须在 open 之前就位。 */
  withRoomTemplates?: boolean;
  withStructureTemplates?: boolean;
  /** 给了才写本机登记（第 9.1 节）；自动化默认不写，免得碰到学生那份。 */
  profile?: string;
  withUpdates?: boolean | { version: string; sha256: string; zip: Buffer };
  withoutWeb?: boolean;
  connectorOptions?: Pick<ConnectorOptions, "allowedOrigins" | "allowPrivateNetwork" | "blenderCandidates">;
  ensureExtension?: NonNullable<ConnectorOptions["hooks"]>["ensureExtension"];
  probeBlender?: NonNullable<ConnectorOptions["hooks"]>["probeBlender"];
  beforeLaunchReturns?: (startup: ClassroomStartup | undefined) => Promise<void>;
  packageBuild?: string;
}): Promise<Harness> {
  const root = await mkdtemp(join(tmpdir(), "sketch-connector-"));
  const dataDir = join(root, "data");
  const webRoot = join(root, "web");
  const templatesDir = join(root, "templates");
  const registryDir = join(root, "registry");
  const updatesDir = join(root, "updates");
  if (!options?.withoutWeb) {
    await mkdir(webRoot, { recursive: true });
    await writeFile(join(webRoot, "index.html"), "<!doctype html><title>课程</title>", "utf8");
  }
  await mkdir(templatesDir, { recursive: true });
  await writeFile(join(templatesDir, "light.blend"), templateBytes);
  const fixtureTemplates = {
    withCourseTemplate: { "light-01-shadow-tile": courseTemplateBytes },
    withCompositionTemplate: {
      "studio-room-composition": "共享画室", "studio-room-perspective": "独立透视画室",
    },
    withStructureTemplates: {
      "studio-room-structure": "预置结构台面", "studio-room-creation": "创作画室静物柜",
    },
    withRoomTemplates: {
      "studio-room-shadow-tile": "画室光影台", "studio-room-walk-around": "画室环绕",
    },
  } as const;
  for (const group of Object.keys(fixtureTemplates) as (keyof typeof fixtureTemplates)[]) {
    if (options?.[group]) {
      for (const [key, contents] of Object.entries(fixtureTemplates[group])) {
        await writeFile(join(templatesDir, `${key}.blend`), contents);
      }
    }
  }
  if (options?.withUpdates) {
    await mkdir(updatesDir, { recursive: true });
    const update = options.withUpdates;
    const declaration = update === true ? {} : { version: update.version, sha256: update.sha256 };
    await writeFile(join(updatesDir, "sketch_classroom-update.json"), JSON.stringify(declaration), "utf8");
    if (update !== true) await writeFile(join(updatesDir, "sketch_classroom.zip"), update.zip);
  }

  const clock = new Clock();
  let launchMode: "immediate" | "pending" | "fail" = "immediate";
  let gate = deferred();
  let exit = deferred();
  const launched: LaunchedProcess[] = [];
  const blenderPath = "C:\\Program Files\\Blender Foundation\\Blender 4.5\\blender.exe";

  const launches: { exercisePath?: string; startup?: ClassroomStartup }[] = [];
  const connector = await Connector.open({
    dataDir,
    webRoot,
    templatesDir,
    ...(options?.withBlender === false ? {} : { blenderPath }),
    ...(options?.withUpdates ? { updatesDir } : {}),
    ...options?.connectorOptions,
    ...(options?.packageBuild === undefined ? {} : { packageBuild: options.packageBuild }),
    ...(options?.profile === undefined ? {} : { profile: options.profile, registryDir }),
    hooks: {
      now: clock.now,
      newId: nextId,
      probeBlender: options?.probeBlender ?? (async () => "4.5.16"),
      ensureExtension: options?.ensureExtension ?? (async () => {}),
      launchBlender: async (
        _executable: string,
        exercisePath?: string,
        startup?: ClassroomStartup,
      ) => {
        if (launchMode === "fail") throw new Error("启动失败");
        if (launchMode === "pending") await gate.promise;
        await options?.beforeLaunchReturns?.(startup);
        launches.push({
          ...(exercisePath ? { exercisePath } : {}),
          ...(startup ? { startup } : {}),
        });
        const process: LaunchedProcess = { pid: 4242, exited: exit.promise };
        launched.push(process);
        return process;
      },
      pickBlender: async () => null,
    },
  });
  const port = await connector.listen(verificationPort);
  const base = `http://127.0.0.1:${port}`;

  const close = async () => {
    await connector.close();
    await rm(root, { recursive: true, force: true });
  };
  cleanups.push(close);

  // 默认模拟装了 0.2.4 的扩展：每个进程一份会话 ID，报自己的插件版本。
  const extension = new HttpClient(base);
  extension.identity = { session: "aaaa0000-0000-4000-8000-00000000000a", addonVersion: "0.2.4" };

  return {
    connector,
    base,
    clock,
    dataDir,
    webRoot,
    templatesDir,
    updatesDir,
    browser: new HttpClient(base),
    extension,
    instanceId: "00000000-0000-4000-8000-00000000ffff",
    blenderPath,
    launches,
    registryDir,
    holdLaunch: () => {
      launchMode = "pending";
      gate = deferred();
    },
    releaseLaunch: () => {
      launchMode = "immediate";
      gate.resolve();
    },
    failLaunch: () => {
      launchMode = "fail";
    },
    stopBlender: () => {
      exit.resolve();
      exit = deferred();
    },
    close,
  };
}

export async function reopenBrowser(
  test: Harness,
  options: Partial<Parameters<typeof Connector.open>[0]> = {},
): Promise<HttpClient> {
  const connector = await Connector.open({
    dataDir: test.dataDir,
    webRoot: test.webRoot,
    templatesDir: test.templatesDir,
    ...options,
  });
  cleanups.push(() => connector.close());
  const port = await connector.listen(verificationPort);
  const browser = new HttpClient(`http://127.0.0.1:${port}`);
  await browser.bootstrap();
  return browser;
}

export async function settle(): Promise<void> {
  for (let index = 0; index < 8; index += 1) {
    await new Promise((done) => setImmediate(done));
  }
  // 启动链里还有几次真实落盘（一次性启动码、本机登记），光靠 setImmediate 跑不完；
  // 再给事件循环一个真实时间片，保证「启动完成」的状态已经写出来。
  await new Promise((done) => setTimeout(done, 25));
}

export function snapshotFor(
  sessionId: string,
  attemptId: string,
  keyLightX = -3,
  capturedAt = "2026-11-17T09:00:00.000Z",
): Record<string, unknown> {
  const transform = (location: [number, number, number]) => ({
    location,
    rotationQuaternion: [1, 0, 0, 0],
    scale: [1, 1, 1],
  });
  return {
    sessionId,
    attemptId,
    templateId: "light",
    templateVersion: 1,
    capturedAt,
    objects: {
      "key-light": {
        location: [keyLightX, -3.2, 4.9],
        rotationQuaternion: [0.92387953, 0.38268343, 0, 0],
        scale: [1, 1, 1],
      },
      "camera-main": transform([1.3, -9.4, 4.3]),
      "shape-cube": transform([-2, 0.7, 0.8]),
      "shape-sphere": transform([0.55, 0.15, 1]),
    },
  };
}

/** 走完「建会话 / 配对 / 建练习 / 打开 / 回执」的公共前置。 */
export async function openConnectedExercise(
  test: Harness,
  options?: { lessonId?: string },
): Promise<{
  sessionId: string;
  attemptId: string;
  exercisePath: string;
  lessonId: string | undefined;
}> {
  await test.browser.bootstrap();
  await pairTestWindow(test);

  const created = await expectStatus(createAttempt(test.browser,
    options?.lessonId === undefined ? {} : { lessonId: options.lessonId }), 200);
  const attemptId = String(created.body["attemptId"]);
  const sessionId = String(created.body["sessionId"]);

  // 新插件开练只发给已经在线的选定窗口，不再用开练去拉起 Blender。
  // 先报一次心跳，后面的 open_exercise 才能排队；老插件没有会话，仍走离线拉起。
  if (test.extension.identity !== null) {
    const heartbeat = await expectStatus(pollExtension(test.extension, "0.1", test.instanceId, blankDocument), 200);
    expect(heartbeat.body["command"]).toBeNull();
  }

  const { exercisePath } = await openExercise(test, "0.1", sessionId, attemptId);
  return { sessionId, attemptId, exercisePath, lessonId: options?.lessonId };
}

export function authHeaders(token: string): Record<string, string> {
  return { authorization: `Bearer ${token}` };
}

export function requestWithHost(base: string, path: string, host: string): Promise<number> {
  const port = Number(new URL(base).port);
  return new Promise((resolve) => {
    const outgoing = httpRequest(
      { host: "127.0.0.1", port, path, method: "GET", headers: { host } },
      (response: IncomingMessage) => {
        response.resume();
        resolve(response.statusCode ?? 0);
      },
    );
    outgoing.on("error", () => resolve(0));
    outgoing.end();
  });
}

export type OpenedLesson = {
  sessionId: string;
  attemptId: string;
  exercisePath: string;
  document: ReturnType<typeof exerciseDocument>;
};

/** 第一关「影子进格」的满分快照。 */
export function solvedShadow(opened: { sessionId: string; attemptId: string }) {
  const level = lightUnit.levels[0]!;
  const initial = snapshotFor(opened.sessionId, opened.attemptId);
  const original = initial["objects"] as Record<string, object>;
  const objects = Object.fromEntries(["key-light", "camera-main", "shape-cube", "shape-sphere"].map((role) => [
    role, { ...original[role], ...Object.entries(level.scene.overrides).find(([id]) => id === role)?.[1] },
  ]));
  return { ...initial, objects: { ...objects, "key-light": { ...objects["key-light"], ...level.solution["key-light"] } } };
}

export const archiveHomework = (test: Harness, attemptId: string, body: Record<string, unknown>) =>
  test.browser.post(`/attempts/${attemptId}/homework`, body);

/** 打开指定关卡的练习副本，录制开练回执；`openAnother` 的共享版本。 */
export async function openLessonExercise(
  test: Harness,
  lessonId: string,
  restartFromAttemptId?: string,
  version = "0.2",
): Promise<OpenedLesson & { command: Record<string, unknown> }> {
  if (test.browser.cookie === null) await test.browser.bootstrap();
  if (test.extension.bearer === null) await pairTestWindow(test);
  const created = await expectStatus(createAttempt(test.browser, {
    lessonId,
    ...(restartFromAttemptId === undefined ? {} : { restartFromAttemptId }),
  }), 200);
  const attemptId = String(created.body["attemptId"]);
  const sessionId = String(created.body["sessionId"]);
  if (test.extension.identity !== null) {
    await expectStatus(pollExtension(test.extension, version, test.instanceId, blankDocument), 200);
  }
  const exercise = await openExercise(test, version, sessionId, attemptId, {
    lessonId, protectsPersonalWork: false,
  });
  return { sessionId, attemptId, ...exercise };
}

export interface CheckSceneOptions {
  width?: number;
  height?: number;
  captureMs?: number;
  withFrame?: boolean;
  lessonId?: string;
  stepId?: string;
  lightType?: "POINT" | "AREA";
  intentId?: string;
  cameraLens?: number;
  snapshot?: Record<string, unknown>;
  regions?: { columns: number; rows: number; tiles: string };
  verifyPaths?: (
    commandId: string, framePath: string, renderPath: string, command: Record<string, unknown>,
  ) => void;
}

/** 一次「检查」：排队 / 取指令 / 写图（可选） / 回执。 */
export async function checkScene(
  test: Harness,
  opened: Pick<OpenedLesson, "sessionId" | "attemptId" | "document">,
  options: CheckSceneOptions = {},
): Promise<{ commandId: string; bytes: number }> {
  const width = options.width ?? 1200;
  const height = options.height ?? 900;
  const captureMs = options.captureMs ?? 180;
  const commandId = nextId();
  await expectStatus(queueCommand(test.browser, opened.attemptId, commandId, "read_scene", {
    ...(options.lessonId ? { lessonId: options.lessonId } : {}),
    ...(options.stepId ? { stepId: options.stepId } : {}),
    ...(options.intentId ? { intentId: options.intentId } : {}),
  }), 202);
  const command = await pollCommand(test, "0.2", opened.document);
  if (options.regions) expect(command["annotationCapture"]).toBe(true);
  options.verifyPaths?.(commandId, String(command["framePath"]), String(command["renderPath"]), command);
  const png = grayPng(width, height);
  let result: Record<string, unknown> = {
    snapshot: {
      ...(options.snapshot ?? snapshotFor(opened.sessionId, opened.attemptId)),
      ...(options.cameraLens ? {
        viewport: "CAMERA", cameras: { "camera-main": { aspect: 1, lens: options.cameraLens, sensorWidth: 36 } },
      } : {}),
      ...(options.lightType ? { lights: { "key-light": {
        type: options.lightType, energy: 40, color: [1, 1, 1], size: options.lightType === "POINT" ? 0.005 : 0.35,
      } } } : {}),
    },
  };
  if (options.withFrame !== false) {
    const { path: framePath } = await writeFrame(command, width, height);
    result = {
      ...result,
      frame: {
        path: framePath, width, height, bytes: png.length, captureMs,
        ...(options.cameraLens ? { source: "viewport_area", status: "ok" } : {}),
        ...(options.regions ? { source: "viewport_area", status: "ok", annotationRegions: options.regions } : {}),
      },
    };
  }
  await expectStatus(successfulReceipt(test, "0.2", opened, command, "read_scene", opened.document, result), 200);
  return { commandId, bytes: png.length };
}

/** 桌面窗口「接入此窗口」并拿到新凭据。 */
export async function attachWindow(
  test: Harness,
  session: string,
  options: { addonVersion?: string; document?: unknown; hostPid?: number; confirm?: boolean } = {},
): Promise<HttpClient> {
  const client = windowClient(test, session, options.addonVersion);
  const attached = await expectStatus(client.post("/extension/attach", attachBody(test, session,
    options.document ?? blankDocument, {
      ...(options.addonVersion ? { addonVersion: options.addonVersion } : {}),
      ...(options.hostPid ? { hostPid: options.hostPid } : {}),
      ...(options.confirm ? { confirm: true } : {}),
    })), 200);
  client.bearer = String(attached.body["accessToken"]);
  return client;
}

/** 改写 state.json 再继续：旧存档兼容测试共用。 */
export async function patchState(
  test: Harness, mutate: (state: Record<string, unknown>) => void,
): Promise<void> {
  const path = join(test.dataDir, "state.json");
  const state = JSON.parse(await readFile(path, "utf8")) as Record<string, unknown>;
  mutate(state);
  await writeFile(path, JSON.stringify(state, null, 2), "utf8");
}

export function submitRequest(
  test: Harness, attemptId: string, explanation: string, commandId = nextId(),
) {
  return test.browser.post(`/attempts/${attemptId}/submissions`, { commandId, explanation });
}

const LEGACY_TIME = "2026-11-17T08:00:00.000Z";

export function attemptRecord(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    attemptId: String(overrides["attemptId"] ?? nextId()),
    ownerSessionId: nextId(),
    templateId: "light",
    templateVersion: 1,
    lessonId: "light-01-shadow-tile",
    state: "created",
    exercisePath: null,
    templateDigest: "legacy-digest",
    artifactPath: null,
    initialSnapshot: null,
    lastSnapshot: null,
    submissionId: null,
    problem: null,
    commands: [],
    capabilityUsage: {},
    capabilityEventIds: [],
    achievedAt: null,
    outcomes: [],
    frames: [],
    views: [],
    createdAt: LEGACY_TIME,
    updatedAt: LEGACY_TIME,
    launchStartedAt: null,
    ...overrides,
  };
}

export function commandRecord(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    commandId: nextId(),
    attemptId: "",
    type: "read_scene",
    composition: null,
    explanation: null,
    state: "succeeded",
    queuedAt: LEGACY_TIME,
    dispatchedAt: null,
    leaseId: null,
    leaseExpiresAt: null,
    result: {},
    error: null,
    submissionId: null,
    ...overrides,
  };
}

export function homeworkRecord(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    homeworkId: nextId(),
    attemptId: "",
    lessonId: "light-01-shadow-tile",
    commandId: nextId(),
    score: 88,
    stars: 4,
    passed: true,
    savedAt: "2026-11-17T08:05:00.000Z",
    terms: null,
    imagePath: "",
    imageWidth: 120,
    imageHeight: 90,
    imageBytes: 45,
    ...overrides,
  };
}

export function frameRecord(commandId: string, filePath: string, bytes: number, capturedAt = LEGACY_TIME) {
  return { commandId, filePath, width: 1, height: 1, bytes, captureMs: 10, capturedAt };
}

/** 再开一份练习（重启当前练习），用于「三个实练才算熟练」的累计。 */
export async function openAnotherExercise(
  test: Harness,
  sessionId: string,
  previousAttemptId: string,
): Promise<{ attemptId: string; exercisePath: string }> {
  const created = await expectStatus(createAttempt(test.browser, { restartFromAttemptId: previousAttemptId }), 200);
  const attemptId = String(created.body["attemptId"]);
  expect(attemptId).not.toBe(previousAttemptId);

  const { exercisePath } = await openExercise(test, "0.2", sessionId, attemptId);
  return { attemptId, exercisePath };
}

export async function openExercise(
  test: Harness, version: string, sessionId: string, attemptId: string,
  { lessonId, protectsPersonalWork = true }: { lessonId?: string; protectsPersonalWork?: boolean } = {},
) {
  const details = lessonId === undefined ? {} : { lessonId };
  await expectStatus(queueCommand(test.browser, attemptId, nextId(), "open_exercise", details), 202);
  await settle();
  const polled = await expectStatus(pollExtension(test.extension, version, test.instanceId, blankDocument), 200);
  const command = polled.body["command"] as Record<string, unknown>;
  const exercisePath = String(command["exercisePath"]);
  const document = exerciseDocument(exercisePath, protectsPersonalWork);
  await expectStatus(postReceipt(test.extension, version, test.instanceId, sessionId, attemptId, {
    commandId: String(command["commandId"]),
    leaseId: String(command["leaseId"]),
    type: "open_exercise", document, outcome: "succeeded",
    result: { snapshot: snapshotFor(sessionId, attemptId) },
  }), 200);
  return { exercisePath, document, command };
}

export function grayPng(width: number, height: number): Buffer {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(25);
  ihdr.writeUInt32BE(13, 0);
  ihdr.write("IHDR", 4, "ascii");
  ihdr.writeUInt32BE(width, 8);
  ihdr.writeUInt32BE(height, 12);
  ihdr[16] = 8; // 位深
  ihdr[17] = 0; // 灰度
  const iend = Buffer.alloc(12);
  iend.write("IEND", 4, "ascii");
  return Buffer.concat([signature, ihdr, iend]);
}

/** 把一张灰度 PNG 写到指令给的 `framePath` 上，返回路径与字节。 */
export async function writeFrame(
  command: Record<string, unknown>,
  width = 1200,
  height = 900,
): Promise<{ path: string; png: Buffer }> {
  const path = String(command["framePath"]);
  const png = grayPng(width, height);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, png);
  return { path, png };
}

/** `GET /status` 的扩展段与选定窗口摘要。 */
export function extensionOf(status: Result): Record<string, unknown> {
  return status.body["extension"] as Record<string, unknown>;
}

export function selectionOf(status: Result): Record<string, unknown> {
  return extensionOf(status)["selection"] as Record<string, unknown>;
}

export async function readState<T = Record<string, unknown>>(test: Harness): Promise<T> {
  return JSON.parse(await readFile(join(test.dataDir, "state.json"), "utf8")) as T;
}

export const DESKTOP_SESSION = "ccccccc3-0000-4000-8000-000000000003";
export const QA_SESSION = "ddddddd4-0000-4000-8000-000000000004";
export const PAIRED_SESSION = "aaaa0000-0000-4000-8000-00000000000a";

export const blankDocument = { path: null, template: null, protectsPersonalWork: true };
export const exerciseDocument = (path: string, protectsPersonalWork = true) => ({
  ...(protectsPersonalWork ? { protectsPersonalWork: true } : {}),
  path,
  template: { templateId: "light", templateVersion: 1 },
});

/** 一扇只有会话身份的窗口：模拟桌面上已经开着的 Blender。 */
export function windowClient(test: Harness, session: string, addonVersion = "0.2.6"): HttpClient {
  const client = new HttpClient(test.base);
  client.identity = { session, addonVersion };
  return client;
}

export function attachBody(
  test: Harness,
  session: string,
  document: unknown,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    protocolVersion: "0.2",
    instanceId: test.instanceId,
    extensionSession: session,
    addonVersion: "0.2.6",
    blenderVersion: "4.5.16",
    document,
    ...extra,
  };
}
