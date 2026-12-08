/**
 * 连接器测试共用测试夹具与辅助函数。
 */

import { request as httpRequest } from "node:http";
import type { IncomingMessage } from "node:http";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect } from "vitest";
import type { ClassroomStartup, LaunchedProcess } from "./blender.ts";
import { Connector } from "./connector.ts";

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
    return this.call("POST", "/local-blender/v1/browser/session", {});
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

export interface Harness {
  connector: Connector;
  base: string;
  clock: Clock;
  dataDir: string;
  webRoot: string;
  templatesDir: string;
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
  withUpdates?: boolean;
  beforeLaunchReturns?: (startup: ClassroomStartup | undefined) => Promise<void>;
  packageBuild?: string;
}): Promise<Harness> {
  const root = await mkdtemp(join(tmpdir(), "sketch-connector-"));
  const dataDir = join(root, "data");
  const webRoot = join(root, "web");
  const templatesDir = join(root, "templates");
  const registryDir = join(root, "registry");
  const updatesDir = join(root, "updates");
  await mkdir(webRoot, { recursive: true });
  await mkdir(templatesDir, { recursive: true });
  await writeFile(join(webRoot, "index.html"), "<!doctype html><title>课程</title>", "utf8");
  await writeFile(join(templatesDir, "light.blend"), templateBytes);
  if (options?.withCourseTemplate === true) {
    await writeFile(join(templatesDir, "light-01-shadow-tile.blend"), courseTemplateBytes);
  }
  if (options?.withCompositionTemplate === true) {
    await writeFile(join(templatesDir, "studio-room-composition.blend"), "共享画室", "utf8");
    await writeFile(join(templatesDir, "studio-room-perspective.blend"), "独立透视画室", "utf8");
  }
  if (options?.withStructureTemplates === true) {
    await writeFile(join(templatesDir, "studio-room-structure.blend"), "预置结构台面", "utf8");
    await writeFile(join(templatesDir, "studio-room-creation.blend"), "创作画室静物柜", "utf8");
  }
  if (options?.withRoomTemplates === true) {
    await writeFile(join(templatesDir, "studio-room-shadow-tile.blend"), "画室光影台", "utf8");
    await writeFile(join(templatesDir, "studio-room-walk-around.blend"), "画室环绕", "utf8");
  }
  if (options?.withUpdates === true) {
    await mkdir(updatesDir, { recursive: true });
    await writeFile(join(updatesDir, "sketch_classroom-update.json"), "{}", "utf8");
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
    ...(options?.withUpdates === true ? { updatesDir } : {}),
    ...(options?.packageBuild === undefined ? {} : { packageBuild: options.packageBuild }),
    ...(options?.profile === undefined ? {} : { profile: options.profile, registryDir }),
    hooks: {
      now: clock.now,
      newId: nextId,
      probeBlender: async () => "4.5.16",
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

/** 走完「建会话 → 配对 → 建练习 → 打开 → 回执」的公共前置。 */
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
  const pairing = await expectStatus(test.browser.call("POST", api + "/pairing-codes", {}), 200);
  const code = String(pairing.body["code"]);

  const paired = await expectStatus(pairExtension(test.extension, "0.1", test.instanceId, code), 200);
  test.extension.bearer = String(paired.body["accessToken"]);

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
  return { exercisePath, document };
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
