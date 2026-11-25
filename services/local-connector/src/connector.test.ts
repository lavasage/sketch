/**
 * 连接器行为测试。
 *
 * 覆盖 P0-23 验收的四条：断网可开课、进程启动与练习打开状态分离、
 * 关闭／切项目能被识别、跨站与未配对请求被拒；另外覆盖去重、白名单、
 * 路径不可被网页指定、租约过期与重启恢复。
 *
 * 真实 Blender 与真实课程构建产物不在单测里跑，见 docs/local-blender/README.md 的实测命令。
 */

import { spawn } from "node:child_process";
import { once } from "node:events";
import { request as httpRequest } from "node:http";
import type { IncomingMessage } from "node:http";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ClassroomStartup, LaunchedProcess } from "./blender.ts";
import { Connector } from "./connector.ts";
import { StateStore } from "./store.ts";
import { registryPath, removeOwnRegistry, writeRegistry } from "./registry.ts";

const templateBytes = Buffer.from("BLENDER-v405-STUB-template-for-protocol-tests");
const courseTemplateBytes = Buffer.from("BLENDER-v405-STUB-course-template-shadow-tile");

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((done) => {
    resolve = () => done();
  });
  return { promise, resolve };
}

class Clock {
  current = new Date("2026-11-17T09:00:00.000Z");
  now = (): Date => new Date(this.current);
  advance(ms: number): void {
    this.current = new Date(this.current.getTime() + ms);
  }
}

let globalId = 0;
function nextId(): string {
  globalId += 1;
  return `00000000-0000-4000-8000-${String(globalId).padStart(12, "0")}`;
}

interface Result {
  status: number;
  body: Record<string, unknown>;
  headers: Headers;
}

class HttpClient {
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

interface Harness {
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

const cleanups: (() => Promise<void>)[] = [];
const verificationPort = Number(process.env.SKETCH_CONNECTOR_TEST_PORT ?? 0);

afterEach(async () => {
  while (cleanups.length > 0) {
    const cleanup = cleanups.pop();
    if (cleanup) await cleanup();
  }
});

async function harness(options?: {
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
  }
  if (options?.withStructureTemplates === true) {
    await writeFile(join(templatesDir, "studio-room-structure.blend"), "预置结构台面", "utf8");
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

async function settle(): Promise<void> {
  for (let index = 0; index < 8; index += 1) {
    await new Promise((done) => setImmediate(done));
  }
  // 启动链里还有几次真实落盘（一次性启动码、本机登记），光靠 setImmediate 跑不完；
  // 再给事件循环一个真实时间片，保证「启动完成」的状态已经写出来。
  await new Promise((done) => setTimeout(done, 25));
}

function snapshotFor(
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
async function openConnectedExercise(
  test: Harness,
  options?: { lessonId?: string },
): Promise<{
  sessionId: string;
  attemptId: string;
  exercisePath: string;
  lessonId: string | undefined;
}> {
  await test.browser.bootstrap();
  const pairing = await test.browser.call("POST", "/local-blender/v1/pairing-codes", {});
  expect(pairing.status).toBe(200);
  const code = String(pairing.body["code"]);

  const paired = await test.extension.call("POST", "/local-blender/v1/extension/pair", {
    protocolVersion: "0.1",
    instanceId: test.instanceId,
    code,
    blenderVersion: "4.5.16",
  });
  expect(paired.status).toBe(200);
  test.extension.bearer = String(paired.body["accessToken"]);

  const created = await test.browser.call("POST", "/local-blender/v1/attempts", {
    requestId: nextId(),
    templateId: "light",
    ...(options?.lessonId === undefined ? {} : { lessonId: options.lessonId }),
  });
  expect(created.status).toBe(200);
  const attemptId = String(created.body["attemptId"]);
  const sessionId = String(created.body["sessionId"]);

  // 新插件开练只发给已经在线的选定窗口，不再用开练去拉起 Blender。
  // 先报一次心跳，后面的 open_exercise 才能排队；老插件没有会话，仍走离线拉起。
  if (test.extension.identity !== null) {
    const heartbeat = await test.extension.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.1",
      instanceId: test.instanceId,
      document: { path: null, template: null },
    });
    expect(heartbeat.status).toBe(200);
    expect(heartbeat.body["command"]).toBeNull();
  }

  const queued = await test.browser.call(
    "POST",
    `/local-blender/v1/attempts/${attemptId}/commands`,
    { commandId: nextId(), type: "open_exercise" },
  );
  expect(queued.status).toBe(202);
  await settle();

  const polled = await test.extension.call("POST", "/local-blender/v1/extension/poll", {
    protocolVersion: "0.1",
    instanceId: test.instanceId,
    document: { path: null, template: null },
  });
  expect(polled.status).toBe(200);
  const command = polled.body["command"] as Record<string, unknown>;
  const exercisePath = String(command["exercisePath"]);

  const receipt = await test.extension.call("POST", "/local-blender/v1/extension/receipts", {
    protocolVersion: "0.1",
    instanceId: test.instanceId,
    sessionId,
    attemptId,
    templateId: "light",
    templateVersion: 1,
    commandId: String(command["commandId"]),
    leaseId: String(command["leaseId"]),
    type: "open_exercise",
    document: { path: exercisePath, template: { templateId: "light", templateVersion: 1 } },
    outcome: "succeeded",
    result: { snapshot: snapshotFor(sessionId, attemptId) },
  });
  expect(receipt.status).toBe(200);
  return { sessionId, attemptId, exercisePath, lessonId: options?.lessonId };
}

function authHeaders(token: string): Record<string, string> {
  return { authorization: `Bearer ${token}` };
}

describe("断网可开课", () => {
  it("同一端口托管课程页，无需外网与 Vite", async () => {
    const test = await harness();
    const page = await fetch(`${test.base}/blender`);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("课程");

    const root = await fetch(`${test.base}/`);
    expect(root.status).toBe(200);

    const assets = await fetch(`${test.base}/assets/missing.js`);
    expect(assets.status).toBe(404);
  });

  it("部署影子进格练习后用新版副本，同时保留旧练习和原请求的返回值", async () => {
    const test = await harness();
    await test.browser.bootstrap();
    const formerRequest = { requestId: nextId(), templateId: "light" };
    const former = await test.browser.call("POST", "/local-blender/v1/attempts", formerRequest);
    const formerId = former.body["attemptId"];
    expect(former.status).toBe(200);
    await test.connector.close();

    const templatesDir = join(test.dataDir, "..", "templates");
    const courseBytes = Buffer.from("影子进格专用模板");
    await writeFile(join(templatesDir, "light-01-shadow-tile.blend"), courseBytes);
    const updated = await Connector.open({
      dataDir: test.dataDir,
      webRoot: test.webRoot,
      templatesDir,
      hooks: { now: test.clock.now, newId: nextId },
    });
    cleanups.push(async () => {
      await updated.close();
    });

    const port = await updated.listen(verificationPort);
    const client = new HttpClient(`http://127.0.0.1:${port}`);
    await client.bootstrap();
    const retry = await client.call("POST", "/local-blender/v1/attempts", formerRequest);
    expect(retry.body["attemptId"]).toBe(formerId);
    const before = await client.call("GET", "/local-blender/v1/status");
    expect(before.body["attempt"]).toBeNull();
    const current = await client.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
    });
    expect(current.status).toBe(200);
    const currentId = current.body["attemptId"] as string;
    expect(currentId).not.toBe(formerId);
    expect(await readFile(join(test.dataDir, "attempts", currentId, "exercise.blend"))).toEqual(
      courseBytes,
    );
    const original = await client.call("GET", `/local-blender/v1/attempts/${formerId}`);
    expect(original.status).toBe(200);
    expect(
      await readFile(join(test.dataDir, "attempts", String(formerId), "exercise.blend")),
    ).toEqual(templateBytes);
  });

  it("发布画室版本后两关创建新的正式副本，旧练习可按 ID 读回", async () => {
    const test = await harness();
    const studio = "studio-01-walk-around";
    const shadow = "light-01-shadow-tile";
    const work = [
      { lessonId: studio, legacy: "unit-studio", room: "studio-room-walk-around" },
      { lessonId: shadow, legacy: shadow, room: "studio-room-shadow-tile" },
    ];
    await test.browser.bootstrap();
    const oldIds = new Map<string, string>();
    for (const { lessonId, legacy } of work) {
      await writeFile(join(test.templatesDir, `${legacy}.blend`), legacy);
      const response = await test.browser.call("POST", "/local-blender/v1/attempts", {
        requestId: nextId(),
        templateId: "light",
        lessonId,
      });
      expect(response.status).toBe(200);
      oldIds.set(lessonId, response.body["attemptId"] as string);
    }
    await test.connector.close();
    for (const { room } of work) await writeFile(join(test.templatesDir, `${room}.blend`), room);
    const updated = await Connector.open({
      dataDir: test.dataDir,
      webRoot: test.webRoot,
      templatesDir: test.templatesDir,
      hooks: { now: test.clock.now, newId: nextId },
    });
    cleanups.push(() => updated.close());
    const port = await updated.listen(verificationPort);
    const client = new HttpClient(`http://127.0.0.1:${port}`);
    await client.bootstrap();
    for (const { lessonId, room } of work) {
      const response = await client.call("POST", "/local-blender/v1/attempts", {
        requestId: nextId(),
        templateId: "light",
        lessonId,
      });
      expect(response.status).toBe(200);
      const newId = response.body["attemptId"] as string;
      const oldId = oldIds.get(lessonId);
      expect(newId).not.toBe(oldId);
      expect(await readFile(join(test.dataDir, "attempts", newId, "exercise.blend"), "utf8")).toBe(
        room,
      );
      expect((await client.call("GET", `/local-blender/v1/attempts/${oldId}`)).status).toBe(200);
      if (lessonId === shadow) {
        const legacyEntry = await client.call("POST", "/local-blender/v1/attempts", {
          requestId: nextId(),
          templateId: "light",
        });
        expect(legacyEntry.body["attemptId"]).toBe(newId);
      }
    }
  });

  it("两个窗口只有一个能重开当前练习，重试原请求不会创建第三份", async () => {
    const test = await harness();
    await test.browser.bootstrap();
    const other = new HttpClient(test.base);
    await other.bootstrap();
    const first = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
    });
    const restartFromAttemptId = first.body["attemptId"] as string;
    const left = { requestId: nextId(), templateId: "light", restartFromAttemptId };
    const right = { ...left, requestId: nextId() };
    const [a, b] = await Promise.all([
      test.browser.call("POST", "/local-blender/v1/attempts", left),
      other.call("POST", "/local-blender/v1/attempts", right),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const newId = (a.status === 200 ? a.body["attemptId"] : b.body["attemptId"]) as string;
    expect(newId).not.toBe(restartFromAttemptId);
    expect(await readFile(join(test.dataDir, "attempts", newId, "exercise.blend"))).toEqual(
      templateBytes,
    );
    const recovered = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
    });
    expect(recovered.body["attemptId"]).toBe(newId);
    const retry = a.status === 200 ? left : right;
    const repeated = await test.browser.call("POST", "/local-blender/v1/attempts", retry);
    expect(repeated.status).toBe(200);
    expect(repeated.body["attemptId"]).toBe(newId);
    const conflict = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: retry.requestId,
      templateId: "light",
    });
    expect(conflict.status).toBe(409);
  });

  it("按 lessonId 打开对应单元的副本，省略时仍走默认模板", async () => {
    const test = await harness();
    await test.browser.bootstrap();
    const templatesDir = join(test.dataDir, "..", "templates");
    const studioBytes = Buffer.from("走进画室副本");
    const howBigBytes = Buffer.from("构图·主体多大副本");
    const whereBytes = Buffer.from("构图·放在哪里副本");
    await writeFile(join(templatesDir, "unit-studio.blend"), studioBytes);
    await writeFile(join(templatesDir, "unit-composition-how-big.blend"), howBigBytes);
    await writeFile(join(templatesDir, "unit-composition-where.blend"), whereBytes);

    const studio = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
      lessonId: "studio-01-walk-around",
    });
    expect(studio.status).toBe(200);
    expect(studio.body["unit"]).toBe("studio");
    expect(studio.body["lessonId"]).toBe("studio-01-walk-around");
    const studioId = studio.body["attemptId"] as string;
    expect(await readFile(join(test.dataDir, "attempts", studioId, "exercise.blend"))).toEqual(
      studioBytes,
    );

    // 三个单元各占一个模板槽，互相不顶掉。
    const composition = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
      lessonId: "composition-01-how-big",
    });
    expect(composition.body["unit"]).toBe("composition");
    expect(composition.body["attemptId"]).not.toBe(studioId);

    // 同一关卡再要一次拿到同一份，不重复建。
    const again = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
      lessonId: "studio-01-walk-around",
    });
    expect(again.body["attemptId"]).toBe(studioId);

    // 按关卡查状态，拿到的是那一槽的练习。
    const status = await test.browser.call(
      "GET",
      "/local-blender/v1/status?lessonId=studio-01-walk-around",
    );
    const attempt = status.body["attempt"] as Record<string, unknown>;
    expect(attempt["attemptId"]).toBe(studioId);
    expect(attempt["unit"]).toBe("studio");

    // 不认的关卡直接拒，不拿别的单元的副本顶替。
    const unknown = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
      lessonId: "composition-99-nope",
    });
    expect(unknown.status).toBe(404);
    expect((unknown.body["error"] as Record<string, unknown>)["code"]).toBe("template_not_found");
  });

  it("两个构图关共用基础场景也各占一槽，重开不串关", async () => {
    const test = await harness();
    await test.browser.bootstrap();
    const templatesDir = join(test.dataDir, "..", "templates");
    const howBigBytes = Buffer.from("构图·主体多大副本");
    const whereBytes = Buffer.from("构图·放在哪里副本");
    await writeFile(join(templatesDir, "unit-composition-how-big.blend"), howBigBytes);
    await writeFile(join(templatesDir, "unit-composition-where.blend"), whereBytes);

    const first = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
      lessonId: "composition-01-how-big",
    });
    expect(first.status).toBe(200);
    expect(first.body["unit"]).toBe("composition");
    const firstId = String(first.body["attemptId"]);

    // 第二关拿到的是它自己的尝试与副本，不是第一关的。
    const second = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
      lessonId: "composition-02-where",
    });
    expect(second.status).toBe(200);
    const secondId = String(second.body["attemptId"]);
    expect(secondId).not.toBe(firstId);
    expect(second.body["lessonId"]).toBe("composition-02-where");
    expect(await readFile(join(test.dataDir, "attempts", secondId, "exercise.blend"))).toEqual(
      whereBytes,
    );
    expect(await readFile(join(test.dataDir, "attempts", firstId, "exercise.blend"))).toEqual(
      howBigBytes,
    );

    // 按关卡查状态各回各的，不会串。
    const firstStatus = await test.browser.call(
      "GET",
      "/local-blender/v1/status?lessonId=composition-01-how-big",
    );
    expect((firstStatus.body["attempt"] as Record<string, unknown>)["attemptId"]).toBe(firstId);
    const secondStatus = await test.browser.call(
      "GET",
      "/local-blender/v1/status?lessonId=composition-02-where",
    );
    expect((secondStatus.body["attempt"] as Record<string, unknown>)["attemptId"]).toBe(secondId);

    // 同一关再要一次还是同一份。
    const again = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
      lessonId: "composition-01-how-big",
    });
    expect(again.body["attemptId"]).toBe(firstId);

    // 重开第二关换新尝试，第一关保持不动。
    const restarted = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
      lessonId: "composition-02-where",
      restartFromAttemptId: secondId,
    });
    expect(restarted.status).toBe(200);
    const restartedId = String(restarted.body["attemptId"]);
    expect(restartedId).not.toBe(secondId);
    expect(await readFile(join(test.dataDir, "attempts", restartedId, "exercise.blend"))).toEqual(
      whereBytes,
    );
    const afterRestart = await test.browser.call(
      "GET",
      "/local-blender/v1/status?lessonId=composition-01-how-big",
    );
    expect((afterRestart.body["attempt"] as Record<string, unknown>)["attemptId"]).toBe(firstId);

    // 省略 lessonId 的明暗老入口仍走默认模板槽，不受两关影响。
    const legacy = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
    });
    expect(legacy.status).toBe(200);
    expect(legacy.body["attemptId"]).not.toBe(firstId);
  });

  it("拒绝越出静态目录的路径", async () => {
    const test = await harness();
    const response = await fetch(`${test.base}/..%2f..%2fpackage.json`);
    expect(response.status).toBe(404);
  });
});

describe("作答记录 v0.3（P0-48）", () => {
  it("旧请求仍可按题目与单元读回，同题重答保留首答和时间", async () => {
    const test = await harness();
    await test.browser.bootstrap();

    const first = await test.browser.call("POST", "/local-blender/v1/answers", {
      questionId: "light:look",
      choice: 1,
      answer: 2,
    });
    expect(first.status).toBe(200);
    expect(first.body["questionId"]).toBe("light:look");
    expect(first.body["unitId"]).toBe("light");
    expect(first.body["kind"]).toBe("look");
    expect(first.body["choice"]).toBe(1);
    expect(first.body["answer"]).toBe(2);
    // 对错由连接器按 choice === answer 算，不收网页报的 passed。
    expect(first.body["passed"]).toBe(false);

    // 同题重答返回第一次作答，包含原时间与对错。
    test.clock.advance(1_000);
    const second = await test.browser.call("POST", "/local-blender/v1/answers", {
      questionId: "light:look",
      choice: 2,
      answer: 2,
    });
    expect(second.status).toBe(200);
    expect(second.body).toEqual(first.body);

    const list = await test.browser.call("GET", "/local-blender/v1/answers");
    expect(list.status).toBe(200);
    const items = list.body["answers"] as Record<string, unknown>[];
    expect(items).toHaveLength(1);
    expect(items[0]?.["choice"]).toBe(1);
    expect(items[0]?.["passed"]).toBe(false);

    // 按题目 ID 读回：换浏览器（清缓存）后仍能从那一条恢复。
    await test.browser.bootstrap();
    const single = await test.browser.call("GET", "/local-blender/v1/answers/light%3Alook");
    expect(single.status).toBe(200);
    expect(single.body["choice"]).toBe(1);
    expect(single.body["passed"]).toBe(false);

    // 换个单元再答一题，按 unitId 过滤只回那一个单元。
    const other = await test.browser.call("POST", "/local-blender/v1/answers", {
      questionId: "studio:look",
      choice: 0,
      answer: 0,
    });
    expect(other.status).toBe(200);
    expect(other.body["unitId"]).toBe("studio");

    const lightOnly = await test.browser.call("GET", "/local-blender/v1/answers?unitId=light");
    expect((lightOnly.body["answers"] as unknown[]).length).toBe(1);
    const studioOnly = await test.browser.call("GET", "/local-blender/v1/answers?unitId=studio");
    expect((studioOnly.body["answers"] as unknown[]).length).toBe(1);
  });

  it("并发预测保留一个首答，新图检验由连接器判定且重答不改", async () => {
    const test = await harness();
    await test.browser.bootstrap();
    const path = "/local-blender/v1/answers";
    const predict = { questionId: "studio:predict", kind: "predict" };
    const responses = await Promise.all(
      [1, 2].map((choice) => test.browser.call("POST", path, { ...predict, choice })),
    );
    expect(responses.map((response) => response.status)).toEqual([200, 200]);
    expect(responses[0]?.body).toEqual(responses[1]?.body);
    expect(responses[0]?.body).not.toHaveProperty("passed");

    const transfer = { questionId: "studio:transfer", kind: "transfer", answer: 1 };
    const first = await test.browser.call("POST", path, { ...transfer, choice: 0 });
    const repeated = await test.browser.call("POST", path, { ...transfer, choice: 1 });
    expect(first.body["passed"]).toBe(false);
    expect(repeated.body).toEqual(first.body);
    const wrongUnit = await test.browser.call("POST", path, {
      ...transfer,
      unitId: "light",
      choice: 1,
    });
    expect(wrongUnit.status).toBe(400);
    const wrongKind = await test.browser.call("POST", path, {
      ...transfer,
      kind: "look",
      choice: 1,
    });
    expect(wrongKind.status).toBe(400);
  });

  it("反思保留各版，按题读最新版，重试不会重复存版", async () => {
    const test = await harness();
    await test.browser.bootstrap();
    const path = "/local-blender/v1/answers";
    const reflect = { questionId: "studio:reflect", kind: "reflect" };
    const first = await test.browser.call("POST", path, {
      ...reflect,
      text: " 第一版 ",
      selfCheck: [],
    });
    expect(first.body).toMatchObject({ kind: "reflect", text: "第一版", selfCheck: [] });
    expect(first.body).not.toHaveProperty("passed");
    test.clock.advance(1000);
    const second = await test.browser.call("POST", path, {
      ...reflect,
      text: "第二版",
      selfCheck: [2, 0, 2],
    });
    expect(second.body["selfCheck"]).toEqual([0, 2]);
    test.clock.advance(1000);
    const repeat = await test.browser.call("POST", path, {
      ...reflect,
      text: "第二版",
      selfCheck: [0, 2],
    });
    expect(repeat.body).toEqual(second.body);
    const question = `${path}/studio%3Areflect`;
    expect((await test.browser.call("GET", question)).body).toEqual(second.body);
    expect((await test.browser.call("GET", `${question}?history=true`)).body).toEqual({
      answers: [first.body, second.body],
    });
    const invalid = await test.browser.call("POST", path, {
      ...reflect,
      text: "字".repeat(201),
      selfCheck: [],
    });
    const badIndex = await test.browser.call("POST", path, {
      ...reflect,
      text: "第三版",
      selfCheck: [-1],
    });
    expect([invalid.status, badIndex.status]).toEqual([400, 400]);
    const state = JSON.parse(await readFile(join(test.dataDir, "state.json"), "utf8")) as {
      reflectionHistory: Record<string, unknown[]>;
    };
    expect(state.reflectionHistory[reflect.questionId]).toEqual([first.body]);
  });

  it("作答不合法就拒收：题目 ID 形状、选项越界、缺正确答案", async () => {
    const test = await harness();
    await test.browser.bootstrap();

    const badId = await test.browser.call("POST", "/local-blender/v1/answers", {
      questionId: "light",
      choice: 0,
      answer: 0,
    });
    expect(badId.status).toBe(400);

    const outOfRange = await test.browser.call("POST", "/local-blender/v1/answers", {
      questionId: "light:look",
      choice: 99,
      answer: 0,
    });
    expect(outOfRange.status).toBe(400);

    const missingAnswer = await test.browser.call("POST", "/local-blender/v1/answers", {
      questionId: "light:look",
      choice: 0,
    });
    expect(missingAnswer.status).toBe(400);

    // 被拒的请求不留残档。
    const list = await test.browser.call("GET", "/local-blender/v1/answers");
    expect((list.body["answers"] as unknown[]).length).toBe(0);
  });

  it("没有作答记录的题目回 404，老状态文件升级后仍有 answers 表", async () => {
    const test = await harness();
    await test.browser.bootstrap();
    const missing = await test.browser.call("GET", "/local-blender/v1/answers/light%3Alook");
    expect(missing.status).toBe(404);
    expect((missing.body["error"] as Record<string, unknown>)["code"]).toBe("answer_not_found");

    // 状态文件里没有 answers 字段（升级前写入的）也要能读能写。
    await test.connector.close();
    const statePath = join(test.dataDir, "state.json");
    const raw = JSON.parse(await readFile(statePath, "utf8")) as Record<string, unknown>;
    delete raw["answers"];
    await writeFile(statePath, JSON.stringify(raw), "utf8");
    const reopened = await Connector.open({
      dataDir: test.dataDir,
      webRoot: join(test.dataDir, "..", "web"),
      templatesDir: join(test.dataDir, "..", "templates"),
    });
    const port = await reopened.listen(verificationPort);
    const base = `http://127.0.0.1:${port}`;
    const browser = new HttpClient(base);
    await browser.bootstrap();
    const posted = await browser.call("POST", "/local-blender/v1/answers", {
      questionId: "composition:look",
      choice: 1,
      answer: 1,
    });
    expect(posted.status).toBe(200);
    expect(posted.body["passed"]).toBe(true);
    await reopened.close();
  });
});

describe("请求来源校验", () => {
  it("跨站请求被拒，且不留下会话与练习", async () => {
    const test = await harness();
    const crossOrigin = await test.browser.call(
      "POST",
      "/local-blender/v1/attempts",
      { requestId: nextId(), templateId: "light" },
      { origin: "http://evil.example" },
    );
    expect(crossOrigin.status).toBe(403);
    expect((crossOrigin.body["error"] as Record<string, unknown>)["code"]).toBe("origin_forbidden");

    await test.browser.bootstrap();
    const status = await test.browser.call("GET", "/local-blender/v1/status");
    expect(status.status).toBe(200);
    expect(status.body["attempt"]).toBeNull();
  });

  it("伪造 Host 的请求被拒", async () => {
    const test = await harness();
    const status = await requestWithHost(test.base, "/local-blender/v1/status", "evil.example");
    expect(status).toBe(403);
  });

  it("未建立会话的浏览器请求被拒", async () => {
    const test = await harness();
    const response = await new HttpClient(test.base).call("GET", "/local-blender/v1/status");
    expect(response.status).toBe(401);
    expect((response.body["error"] as Record<string, unknown>)["code"]).toBe("session_required");
  });

  it("未配对与错误凭据的扩展请求被拒", async () => {
    const test = await harness();
    const poll = await test.extension.call(
      "POST",
      "/local-blender/v1/extension/poll",
      {
        protocolVersion: "0.1",
        instanceId: test.instanceId,
        document: { path: null, template: null },
      },
      authHeaders("not-the-token-but-long-enough-to-look-real-1234"),
    );
    expect(poll.status).toBe(401);
    expect((poll.body["error"] as Record<string, unknown>)["code"]).toBe("extension_unpaired");
  });

  it("错误短码有次数上限", async () => {
    const test = await harness();
    await test.browser.bootstrap();
    await test.browser.call("POST", "/local-blender/v1/pairing-codes", {});
    let last = 0;
    for (let index = 0; index < 5; index += 1) {
      const wrong = await test.extension.call("POST", "/local-blender/v1/extension/pair", {
        protocolVersion: "0.1",
        instanceId: test.instanceId,
        code: "000000",
        blenderVersion: "4.5.16",
      });
      last = wrong.status;
    }
    expect(last).toBe(429);
  });
});

describe("进程启动与练习打开是两种状态", () => {
  it("进程启动中仍不算已连接，收到扩展回执后才变成 connected", async () => {
    const test = await harness();
    // 旧插件单窗口才允许开练拉起进程；新插件必须先选定在线窗口。
    test.extension.identity = null;
    await test.browser.bootstrap();
    const pairing = await test.browser.call("POST", "/local-blender/v1/pairing-codes", {});
    const paired = await test.extension.call("POST", "/local-blender/v1/extension/pair", {
      protocolVersion: "0.1",
      instanceId: test.instanceId,
      code: String(pairing.body["code"]),
      blenderVersion: "4.5.16",
    });
    test.extension.bearer = String(paired.body["accessToken"]);

    const created = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
    });
    expect(created.body["state"]).toBe("created");
    const attemptId = String(created.body["attemptId"]);
    const sessionId = String(created.body["sessionId"]);

    // 个人副本必须真的落在数据目录里，且与模板字节一致。
    const exercisePath = join(test.dataDir, "attempts", attemptId, "exercise.blend");
    expect(await readFile(exercisePath)).toEqual(templateBytes);

    test.holdLaunch();
    const queued = await test.browser.call(
      "POST",
      `/local-blender/v1/attempts/${attemptId}/commands`,
      { commandId: nextId(), type: "open_exercise" },
    );
    expect(queued.status).toBe(202);
    expect(queued.body["state"]).toBe("queued");
    await settle();

    const starting = await test.browser.call("GET", "/local-blender/v1/status");
    expect((starting.body["blender"] as Record<string, unknown>)["state"]).toBe("starting");
    const openingAttempt = starting.body["attempt"] as Record<string, unknown>;
    expect(openingAttempt["state"]).toBe("opening");
    expect(openingAttempt["initialSnapshot"]).toBeNull();

    test.releaseLaunch();
    await settle();
    const running = await test.browser.call("GET", "/local-blender/v1/status");
    expect((running.body["blender"] as Record<string, unknown>)["state"]).toBe("running");
    // 进程起来了，但扩展还没回执：依旧是 opening，不是 connected。
    expect((running.body["attempt"] as Record<string, unknown>)["state"]).toBe("opening");

    const polled = await test.extension.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.1",
      instanceId: test.instanceId,
      document: { path: null, template: null },
    });
    const command = polled.body["command"] as Record<string, unknown>;
    expect(command["type"]).toBe("open_exercise");
    expect(command["exercisePath"]).toBe(exercisePath);

    const beforeReceipt = await test.browser.call("GET", "/local-blender/v1/status");
    expect((beforeReceipt.body["attempt"] as Record<string, unknown>)["state"]).toBe("opening");

    await test.extension.call("POST", "/local-blender/v1/extension/receipts", {
      protocolVersion: "0.1",
      instanceId: test.instanceId,
      sessionId,
      attemptId,
      templateId: "light",
      templateVersion: 1,
      commandId: String(command["commandId"]),
      leaseId: String(command["leaseId"]),
      type: "open_exercise",
      document: { path: exercisePath, template: { templateId: "light", templateVersion: 1 } },
      outcome: "succeeded",
      result: { snapshot: snapshotFor(sessionId, attemptId) },
    });

    const connected = await test.browser.call("GET", "/local-blender/v1/status");
    const attempt = connected.body["attempt"] as Record<string, unknown>;
    expect(attempt["state"]).toBe("connected");
    expect(attempt["initialSnapshot"]).not.toBeNull();
    expect((connected.body["extension"] as Record<string, unknown>)["state"]).toBe("online");
  });

  it("Blender 启动失败给出可恢复状态", async () => {
    const test = await harness();
    test.extension.identity = null;
    await test.browser.bootstrap();
    const pairing = await test.browser.call("POST", "/local-blender/v1/pairing-codes", {});
    const paired = await test.extension.call("POST", "/local-blender/v1/extension/pair", {
      protocolVersion: "0.1",
      instanceId: test.instanceId,
      code: String(pairing.body["code"]),
      blenderVersion: "4.5.16",
    });
    test.extension.bearer = String(paired.body["accessToken"]);
    const created = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
    });
    const attemptId = String(created.body["attemptId"]);
    test.failLaunch();
    const queued = await test.browser.call(
      "POST",
      `/local-blender/v1/attempts/${attemptId}/commands`,
      { commandId: nextId(), type: "open_exercise" },
    );
    expect(queued.status).toBe(202);
    await settle();

    const status = await test.browser.call("GET", "/local-blender/v1/status");
    const attempt = status.body["attempt"] as Record<string, unknown>;
    expect(attempt["state"]).toBe("error");
    expect((attempt["problem"] as Record<string, unknown>)["code"]).toBe("blender_unavailable");
    // 路径本身仍然有效，学生重试时不必重选。
    expect((status.body["blender"] as Record<string, unknown>)["state"]).toBe("ready");
  });
});

describe("关闭 Blender 与切换项目", () => {
  it("心跳中断后降级为 disconnected，重新轮询后恢复 connected", async () => {
    const test = await harness();
    const { attemptId } = await openConnectedExercise(test);

    const connected = await test.browser.call("GET", "/local-blender/v1/status");
    expect((connected.body["attempt"] as Record<string, unknown>)["state"]).toBe("connected");

    test.clock.advance(9_000);
    const stale = await test.browser.call("GET", "/local-blender/v1/status");
    expect((stale.body["extension"] as Record<string, unknown>)["state"]).toBe("offline");
    expect((stale.body["attempt"] as Record<string, unknown>)["state"]).toBe("disconnected");

    const exercisePath = join(test.dataDir, "attempts", attemptId, "exercise.blend");
    await test.extension.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.1",
      instanceId: test.instanceId,
      document: { path: exercisePath, template: { templateId: "light", templateVersion: 1 } },
    });
    const recovered = await test.browser.call("GET", "/local-blender/v1/status");
    expect((recovered.body["attempt"] as Record<string, unknown>)["state"]).toBe("connected");
  });

  it("切到其他工程识别为 different_project，并拒绝读回", async () => {
    const test = await harness();
    const { attemptId } = await openConnectedExercise(test);

    await test.extension.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.1",
      instanceId: test.instanceId,
      document: { path: "D:\\学生作业\\other.blend", template: null },
    });
    const status = await test.browser.call("GET", "/local-blender/v1/status");
    expect((status.body["attempt"] as Record<string, unknown>)["state"]).toBe("different_project");

    const read = await test.browser.call(
      "POST",
      `/local-blender/v1/attempts/${attemptId}/commands`,
      { commandId: nextId(), type: "read_scene" },
    );
    expect(read.status).toBe(409);
    expect((read.body["error"] as Record<string, unknown>)["code"]).toBe("attempt_not_connected");
  });
});

describe("指令白名单、去重与路径", () => {
  it("非白名单命令被拒", async () => {
    const test = await harness();
    const { attemptId } = await openConnectedExercise(test);
    const response = await test.browser.call(
      "POST",
      `/local-blender/v1/attempts/${attemptId}/commands`,
      { commandId: nextId(), type: "delete_all_objects" },
    );
    expect(response.status).toBe(400);
    expect((response.body["error"] as Record<string, unknown>)["code"]).toBe("unsupported_command");
  });

  it("同一 commandId 同参数复用，不同参数报冲突", async () => {
    const test = await harness();
    const { attemptId } = await openConnectedExercise(test);
    const commandId = nextId();
    const first = await test.browser.call(
      "POST",
      `/local-blender/v1/attempts/${attemptId}/commands`,
      { commandId, type: "read_scene" },
    );
    expect(first.status).toBe(202);

    const again = await test.browser.call(
      "POST",
      `/local-blender/v1/attempts/${attemptId}/commands`,
      { commandId, type: "read_scene" },
    );
    expect(again.status).toBe(202);
    expect(again.body["commandId"]).toBe(commandId);

    const conflicting = await test.browser.call(
      "POST",
      `/local-blender/v1/attempts/${attemptId}/commands`,
      { commandId, type: "select_key_light" },
    );
    expect(conflicting.status).toBe(409);
    expect((conflicting.body["error"] as Record<string, unknown>)["code"]).toBe("request_conflict");
  });

  it("网页无法指定提交文件路径", async () => {
    const test = await harness();
    const { attemptId, exercisePath } = await openConnectedExercise(test);
    const queued = await test.browser.call(
      "POST",
      `/local-blender/v1/attempts/${attemptId}/submissions`,
      {
        commandId: nextId(),
        explanation: "主光移到右侧，投影向左侧延伸。",
        artifactPath: "C:\\Windows\\System32\\evil.blend",
      },
    );
    expect(queued.status).toBe(202);

    const polled = await test.extension.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.1",
      instanceId: test.instanceId,
      document: { path: exercisePath, template: { templateId: "light", templateVersion: 1 } },
    });
    const command = polled.body["command"] as Record<string, unknown>;
    const artifactPath = String(command["artifactPath"]);
    expect(artifactPath).not.toContain("Windows");
    expect(artifactPath.startsWith(join(test.dataDir, "submissions") + sep)).toBe(true);
  });

  it("租约过期不重派写指令，按执行未知收尾", async () => {
    const test = await harness();
    const { attemptId, exercisePath } = await openConnectedExercise(test);
    const commandId = nextId();
    await test.browser.call("POST", `/local-blender/v1/attempts/${attemptId}/commands`, {
      commandId,
      type: "read_scene",
    });
    await test.extension.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.1",
      instanceId: test.instanceId,
      document: { path: exercisePath, template: { templateId: "light", templateVersion: 1 } },
    });

    test.clock.advance(16_000);
    const stalePoll = await test.extension.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.1",
      instanceId: test.instanceId,
      document: { path: exercisePath, template: { templateId: "light", templateVersion: 1 } },
    });
    expect(stalePoll.body["command"]).toBeNull();

    const command = await test.browser.call(
      "GET",
      `/local-blender/v1/attempts/${attemptId}/commands/${commandId}`,
    );
    expect(command.body["state"]).toBe("failed");
    expect((command.body["error"] as Record<string, unknown>)["code"]).toBe("execution_unknown");
  });
});

describe("提交与重启恢复", () => {
  it("提交需要文件真的落盘，重启后仍能读回", async () => {
    const test = await harness();
    const { attemptId, exercisePath, sessionId } = await openConnectedExercise(test);

    const submissionCommandId = nextId();
    await test.browser.call("POST", `/local-blender/v1/attempts/${attemptId}/submissions`, {
      commandId: submissionCommandId,
      explanation: "主光移到右侧，投影向左侧延伸。",
    });
    const polled = await test.extension.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.1",
      instanceId: test.instanceId,
      document: { path: exercisePath, template: { templateId: "light", templateVersion: 1 } },
    });
    const command = polled.body["command"] as Record<string, unknown>;
    const artifactPath = String(command["artifactPath"]);
    expect(artifactPath.startsWith(join(test.dataDir, "submissions") + sep)).toBe(true);
    expect(await stat(artifactPath).catch(() => null)).toBeNull();

    // 先在没有文件时回执：必须拒绝成为正式提交。
    await test.extension.call("POST", "/local-blender/v1/extension/receipts", {
      protocolVersion: "0.1",
      instanceId: test.instanceId,
      sessionId,
      attemptId,
      templateId: "light",
      templateVersion: 1,
      commandId: String(command["commandId"]),
      leaseId: String(command["leaseId"]),
      type: "save_submission",
      document: { path: exercisePath, template: { templateId: "light", templateVersion: 1 } },
      outcome: "succeeded",
      result: { snapshot: snapshotFor(sessionId, attemptId, 2, "2026-11-17T09:00:12.000Z") },
    });
    const failedList = await test.browser.call("GET", "/local-blender/v1/submissions");
    expect((failedList.body["submissions"] as unknown[]).length).toBe(0);

    const failedCommand = await test.browser.call(
      "GET",
      `/local-blender/v1/attempts/${attemptId}/commands/${submissionCommandId}`,
    );
    expect(failedCommand.body["state"]).toBe("failed");
    expect((failedCommand.body["error"] as Record<string, unknown>)["code"]).toBe("save_failed");
  });

  it("成功提交可列出、可下载，且重启后恢复", async () => {
    const test = await harness();
    const { attemptId, exercisePath, sessionId } = await openConnectedExercise(test);

    await test.browser.call("POST", `/local-blender/v1/attempts/${attemptId}/submissions`, {
      commandId: nextId(),
      explanation: "主光移到右侧，投影向左侧延伸。",
    });
    const polled = await test.extension.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.1",
      instanceId: test.instanceId,
      document: { path: exercisePath, template: { templateId: "light", templateVersion: 1 } },
    });
    const command = polled.body["command"] as Record<string, unknown>;
    const artifactPath = String(command["artifactPath"]);
    await writeFile(artifactPath, "saved-by-blender");

    const receipt = await test.extension.call("POST", "/local-blender/v1/extension/receipts", {
      protocolVersion: "0.1",
      instanceId: test.instanceId,
      sessionId,
      attemptId,
      templateId: "light",
      templateVersion: 1,
      commandId: String(command["commandId"]),
      leaseId: String(command["leaseId"]),
      type: "save_submission",
      document: { path: exercisePath, template: { templateId: "light", templateVersion: 1 } },
      outcome: "succeeded",
      result: { snapshot: snapshotFor(sessionId, attemptId, 2, "2026-11-17T09:00:12.000Z") },
    });
    expect(receipt.status).toBe(200);

    const listed = await test.browser.call("GET", "/local-blender/v1/submissions");
    const submissions = listed.body["submissions"] as Record<string, unknown>[];
    expect(submissions.length).toBe(1);
    const submissionId = String(submissions[0]?.["submissionId"]);

    const file = await fetch(`${test.base}/local-blender/v1/submissions/${submissionId}/file`, {
      headers: { cookie: test.browser.cookie ?? "", origin: test.base },
    });
    expect(file.status).toBe(200);
    expect(file.headers.get("content-disposition")).toContain("attachment");

    const submitted = await test.browser.call("GET", `/local-blender/v1/attempts/${attemptId}`);
    expect(submitted.body["state"]).toBe("submitted");

    const all = await test.browser.call("GET", "/local-blender/v1/submissions");
    expect(all.body["submissions"]).toHaveLength(1);
    const firstLesson = await test.browser.call(
      "GET",
      "/local-blender/v1/submissions?lessonId=light-01-shadow-tile",
    );
    expect(firstLesson.status).toBe(200);
    expect(firstLesson.body["submissions"]).toEqual([]);
    const unknown = await test.browser.call(
      "GET",
      "/local-blender/v1/submissions?lessonId=unknown",
    );
    expect(unknown.status).toBe(400);

    const replay = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
      restartFromAttemptId: attemptId,
    });
    expect(replay.status).toBe(200);
    expect(replay.body["attemptId"]).not.toBe(attemptId);

    // 重启连接器：同一数据目录，新会话仍能读到提交与练习副本。
    const base = test.base;
    await test.connector.close();
    const reopened = await Connector.open({
      dataDir: test.dataDir,
      webRoot: test.webRoot,
      templatesDir: join(test.dataDir, "..", "templates"),
      hooks: { now: test.clock.now, newId: nextId },
    });
    cleanups.push(async () => {
      await reopened.close();
    });
    const port = await reopened.listen(verificationPort);
    const client = new HttpClient(`http://127.0.0.1:${port}`);
    await client.bootstrap();
    const restored = await client.call("GET", `/local-blender/v1/submissions/${submissionId}`);
    expect(restored.status).toBe(200);
    expect(restored.body["explanation"]).toBe("主光移到右侧，投影向左侧延伸。");
    expect((await stat(join(test.dataDir, "attempts", attemptId, "exercise.blend"))).isFile()).toBe(
      true,
    );
    expect(base.length).toBeGreaterThan(0);
  });

  it("第一关专用槽复制专用模板，提交可按 lessonId 过滤", async () => {
    const test = await harness({ withCourseTemplate: true });
    const { attemptId, exercisePath, sessionId } = await openConnectedExercise(test);
    // 课程包里有专用装配文件时，个人副本必须来自它而不是通用模板。
    expect(await readFile(exercisePath)).toEqual(courseTemplateBytes);

    await test.browser.call("POST", `/local-blender/v1/attempts/${attemptId}/submissions`, {
      commandId: nextId(),
      explanation: "影子进了红格。",
    });
    const polled = await test.extension.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.1",
      instanceId: test.instanceId,
      document: { path: exercisePath, template: { templateId: "light", templateVersion: 1 } },
    });
    const command = polled.body["command"] as Record<string, unknown>;
    await writeFile(String(command["artifactPath"]), "saved-by-blender");
    const receipt = await test.extension.call("POST", "/local-blender/v1/extension/receipts", {
      protocolVersion: "0.1",
      instanceId: test.instanceId,
      sessionId,
      attemptId,
      templateId: "light",
      templateVersion: 1,
      commandId: String(command["commandId"]),
      leaseId: String(command["leaseId"]),
      type: "save_submission",
      document: { path: exercisePath, template: { templateId: "light", templateVersion: 1 } },
      outcome: "succeeded",
      result: { snapshot: snapshotFor(sessionId, attemptId, 2, "2026-11-17T09:00:12.000Z") },
    });
    expect(receipt.status).toBe(200);

    const byLesson = await test.browser.call(
      "GET",
      "/local-blender/v1/submissions?lessonId=light-01-shadow-tile",
    );
    expect(byLesson.status).toBe(200);
    expect((byLesson.body["submissions"] as unknown[]).length).toBe(1);

    const all = await test.browser.call("GET", "/local-blender/v1/submissions");
    expect((all.body["submissions"] as unknown[]).length).toBe(1);

    // 只认已开课的关卡；资料库里那份通用模板不属于任何 lessonId。
    const generic = await test.browser.call("GET", "/local-blender/v1/submissions?lessonId=light");
    expect(generic.status).toBe(400);
    expect((generic.body["error"] as Record<string, unknown>)["code"]).toBe("invalid_request");
  });
});

/** 用原始 socket 伪造 Host，fetch 不允许改这个头。 */
function requestWithHost(base: string, path: string, host: string): Promise<number> {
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

// ------------------------------------------------------------------ v0.2 能力账本

/** 再开一份练习（重启当前练习），用于「三个实练才算熟练」的累计。 */
async function openAnotherExercise(
  test: Harness,
  sessionId: string,
  previousAttemptId: string,
): Promise<{ attemptId: string; exercisePath: string }> {
  const created = await test.browser.call("POST", "/local-blender/v1/attempts", {
    requestId: nextId(),
    templateId: "light",
    restartFromAttemptId: previousAttemptId,
  });
  expect(created.status).toBe(200);
  const attemptId = String(created.body["attemptId"]);
  expect(attemptId).not.toBe(previousAttemptId);

  const queued = await test.browser.call(
    "POST",
    `/local-blender/v1/attempts/${attemptId}/commands`,
    { commandId: nextId(), type: "open_exercise" },
  );
  expect(queued.status).toBe(202);
  await settle();

  const polled = await test.extension.call("POST", "/local-blender/v1/extension/poll", {
    protocolVersion: "0.2",
    instanceId: test.instanceId,
    document: { path: null, template: null },
  });
  expect(polled.status).toBe(200);
  const command = polled.body["command"] as Record<string, unknown>;
  const exercisePath = String(command["exercisePath"]);

  const receipt = await test.extension.call("POST", "/local-blender/v1/extension/receipts", {
    protocolVersion: "0.2",
    instanceId: test.instanceId,
    sessionId,
    attemptId,
    templateId: "light",
    templateVersion: 1,
    commandId: String(command["commandId"]),
    leaseId: String(command["leaseId"]),
    type: "open_exercise",
    document: { path: exercisePath, template: { templateId: "light", templateVersion: 1 } },
    outcome: "succeeded",
    result: { snapshot: snapshotFor(sessionId, attemptId) },
  });
  expect(receipt.status).toBe(200);
  return { attemptId, exercisePath };
}

function capabilityEvent(
  capabilityId: string,
  at: string,
  startsStep: boolean,
): Record<string, unknown> {
  return { eventId: nextId(), capabilityId, at, startsStep };
}

async function postEvents(
  test: Harness,
  attemptId: string,
  events: Record<string, unknown>[],
  protocolVersion = "0.2",
): Promise<Result> {
  return test.extension.call("POST", "/local-blender/v1/extension/capability-events", {
    protocolVersion,
    instanceId: test.instanceId,
    attemptId,
    events,
  });
}

describe("能力账本 v0.2", () => {
  it("能力事件按操作段计步，限定词不单独计一步", async () => {
    const test = await harness();
    const { attemptId } = await openConnectedExercise(test);

    // 真人拖一次主光：移动开启一段，Y 轴约束是限定词，同一段里的后续移动不再开段。
    const events = [
      capabilityEvent("transform.move", "2026-11-17T09:00:01.000Z", true),
      capabilityEvent("transform.axisY", "2026-11-17T09:00:01.000Z", false),
      capabilityEvent("transform.move", "2026-11-17T09:00:01.250Z", false),
      capabilityEvent("transform.move", "2026-11-17T09:00:01.500Z", false),
    ];
    const posted = await postEvents(test, attemptId, events);
    expect(posted.status).toBe(200);
    expect(posted.body["accepted"]).toBe(4);
    expect(posted.body["duplicates"]).toBe(0);

    const view = await test.browser.call(
      "GET",
      `/local-blender/v1/attempts/${attemptId}/capabilities`,
    );
    expect(view.status).toBe(200);
    expect(view.body["steps"]).toBe(1);
    const capabilities = view.body["capabilities"] as Record<string, unknown>[];
    expect(capabilities.map((item) => item["capabilityId"])).toEqual([
      "transform.move",
      "transform.axisY",
    ]);
    const move = capabilities.find((item) => item["capabilityId"] === "transform.move");
    expect(move?.["steps"]).toBe(1);
    expect(move?.["events"]).toBe(3);
  });

  it("重发同一批事件不重复计数", async () => {
    const test = await harness();
    const { attemptId } = await openConnectedExercise(test);
    const events = [capabilityEvent("view.orbit", "2026-11-17T09:00:02.000Z", true)];

    const first = await postEvents(test, attemptId, events);
    expect(first.body["accepted"]).toBe(1);
    const second = await postEvents(test, attemptId, events);
    expect(second.status).toBe(200);
    expect(second.body["accepted"]).toBe(0);
    expect(second.body["duplicates"]).toBe(1);
    expect(second.body["steps"]).toBe(1);
  });

  it("只看工具卡没动手时账本不出现该能力", async () => {
    const test = await harness();
    const { attemptId } = await openConnectedExercise(test);
    // 空批被拒：没有事件就不该写账本。
    const empty = await postEvents(test, attemptId, []);
    expect(empty.status).toBe(400);

    const view = await test.browser.call(
      "GET",
      `/local-blender/v1/attempts/${attemptId}/capabilities`,
    );
    expect((view.body["capabilities"] as unknown[]).length).toBe(0);
    const ledger = await test.browser.call("GET", "/local-blender/v1/capabilities");
    expect((ledger.body["capabilities"] as unknown[]).length).toBe(0);
  });

  it("未达成画面目标的实练只算用过，回填达标才算掌握", async () => {
    const test = await harness();
    const { attemptId } = await openConnectedExercise(test);
    await postEvents(test, attemptId, [
      capabilityEvent("transform.move", "2026-11-17T09:00:03.000Z", true),
    ]);

    const before = await test.browser.call("GET", "/local-blender/v1/capabilities");
    const [seen] = before.body["capabilities"] as Record<string, unknown>[];
    expect(seen?.["status"]).toBe("seen");
    expect(seen?.["achievedAttempts"]).toBe(0);

    const outcome = await test.browser.call(
      "POST",
      `/local-blender/v1/attempts/${attemptId}/outcome`,
      { achieved: true, score: 3 },
    );
    expect(outcome.status).toBe(200);
    expect(outcome.body["achieved"]).toBe(true);

    const after = await test.browser.call("GET", "/local-blender/v1/capabilities");
    const [mastered] = after.body["capabilities"] as Record<string, unknown>[];
    expect(mastered?.["status"]).toBe("mastered");
    expect(mastered?.["achievedAttempts"]).toBe(1);
  });

  it("三个达成目标的实练才记熟练", async () => {
    const test = await harness();
    const first = await openConnectedExercise(test);
    const attempts: { attemptId: string; exercisePath: string }[] = [
      { attemptId: first.attemptId, exercisePath: first.exercisePath },
    ];
    let previous = first.attemptId;
    for (let index = 0; index < 2; index += 1) {
      const next = await openAnotherExercise(test, first.sessionId, previous);
      attempts.push(next);
      previous = next.attemptId;
    }
    expect(new Set(attempts.map((item) => item.attemptId)).size).toBe(3);

    for (const attempt of attempts) {
      // 扩展的当前文档要指向这份练习，事件才会被收下。
      await test.extension.call("POST", "/local-blender/v1/extension/poll", {
        protocolVersion: "0.2",
        instanceId: test.instanceId,
        document: {
          path: attempt.exercisePath,
          template: { templateId: "light", templateVersion: 1 },
        },
      });
      const posted = await postEvents(test, attempt.attemptId, [
        capabilityEvent("select.light", "2026-11-17T09:00:04.000Z", true),
      ]);
      expect(posted.status).toBe(200);
      const outcome = await test.browser.call(
        "POST",
        `/local-blender/v1/attempts/${attempt.attemptId}/outcome`,
        { achieved: true, score: 3 },
      );
      expect(outcome.status).toBe(200);
    }

    const ledger = await test.browser.call("GET", "/local-blender/v1/capabilities");
    const entry = (ledger.body["capabilities"] as Record<string, unknown>[]).find(
      (item) => item["capabilityId"] === "select.light",
    );
    expect(entry?.["status"]).toBe("proficient");
    expect(entry?.["achievedAttempts"]).toBe(3);
  });

  it("别的练习不能替当前练习记账", async () => {
    const test = await harness();
    const first = await openConnectedExercise(test);
    await openAnotherExercise(test, first.sessionId, first.attemptId);

    // 当前文档已经是第二份练习，拿第一份的 attemptId 记账要被拒。
    const rejected = await postEvents(test, first.attemptId, [
      capabilityEvent("transform.move", "2026-11-17T09:00:05.000Z", true),
    ]);
    expect(rejected.status).toBe(409);
    expect((rejected.body["error"] as Record<string, unknown>)["code"]).toBe(
      "attempt_not_connected",
    );
  });

  it("v0.1 扩展照旧可用，能力事件也接受 0.1 客户端", async () => {
    const test = await harness();
    const { attemptId } = await openConnectedExercise(test);
    const legacy = await postEvents(
      test,
      attemptId,
      [capabilityEvent("view.pan", "2026-11-17T09:00:06.000Z", true)],
      "0.1",
    );
    expect(legacy.status).toBe(200);
    expect(legacy.body["accepted"]).toBe(1);

    const polled = await test.extension.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.1",
      instanceId: test.instanceId,
      document: { path: null, template: null },
    });
    expect(polled.status).toBe(200);

    const wrong = await test.extension.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "9.9",
      instanceId: test.instanceId,
      document: { path: null, template: null },
    });
    expect(wrong.status).toBe(426);
  });
});

/** 造一个结构上成立的灰度 PNG：连接器只读 IHDR 尺寸，不解码内容。 */
function grayPng(width: number, height: number): Buffer {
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

describe("检查画面回传 v0.2", () => {
  it("给使用新版插件的明暗检查保留 50 秒出图租约", async () => {
    const test = await harness();
    test.extension.identity!.addonVersion = "0.2.7";
    const { attemptId, exercisePath } = await openConnectedExercise(test);
    const queued = await test.browser.call(
      "POST",
      `/local-blender/v1/attempts/${attemptId}/commands`,
      { commandId: nextId(), type: "read_scene" },
    );
    expect(queued.status).toBe(202);
    const polled = await test.extension.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      document: { path: exercisePath, template: { templateId: "light", templateVersion: 1 } },
    });
    const command = polled.body["command"] as Record<string, unknown>;
    expect(Date.parse(String(command["leaseExpiresAt"])) - test.clock.current.getTime()).toBe(
      50_000,
    );
  });

  it("检查指令带上落盘路径，回执的图能被网页取回", async () => {
    const test = await harness();
    const { sessionId, attemptId, exercisePath } = await openConnectedExercise(test);

    const queued = await test.browser.call(
      "POST",
      `/local-blender/v1/attempts/${attemptId}/commands`,
      { commandId: nextId(), type: "read_scene" },
    );
    expect(queued.status).toBe(202);

    const polled = await test.extension.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      document: { path: exercisePath, template: { templateId: "light", templateVersion: 1 } },
    });
    expect(polled.status).toBe(200);
    const command = polled.body["command"] as Record<string, unknown>;
    const framePath = String(command["framePath"]);
    expect(framePath.endsWith(".png")).toBe(true);

    const png = grayPng(1200, 900);
    await mkdir(join(test.dataDir, "frames", attemptId), { recursive: true });
    await writeFile(framePath, png);

    const receipt = await test.extension.call("POST", "/local-blender/v1/extension/receipts", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      sessionId,
      attemptId,
      templateId: "light",
      templateVersion: 1,
      commandId: String(command["commandId"]),
      leaseId: String(command["leaseId"]),
      type: "read_scene",
      document: { path: exercisePath, template: { templateId: "light", templateVersion: 1 } },
      outcome: "succeeded",
      result: {
        snapshot: snapshotFor(sessionId, attemptId),
        frame: { path: framePath, width: 1200, height: 900, bytes: png.length, captureMs: 240 },
      },
    });
    expect(receipt.status).toBe(200);

    const listed = await test.browser.call("GET", `/local-blender/v1/attempts/${attemptId}/frames`);
    expect(listed.status).toBe(200);
    const frames = listed.body["frames"] as Record<string, unknown>[];
    expect(frames).toHaveLength(1);
    expect(frames[0]?.["width"]).toBe(1200);
    expect(frames[0]?.["height"]).toBe(900);

    const image = await fetch(`${test.base}${String(frames[0]?.["url"])}`, {
      headers: { cookie: test.browser.cookie ?? "" },
    });
    expect(image.status).toBe(200);
    expect(image.headers.get("content-type")).toBe("image/png");
    expect((await image.arrayBuffer()).byteLength).toBe(png.length);
  });

  it("「拍一张」回执带本次视口状态与同一次的画面，重发同一回执只留一条", async () => {
    const test = await harness();
    const { sessionId, attemptId, exercisePath } = await openConnectedExercise(test);
    const document = { path: exercisePath, template: { templateId: "light", templateVersion: 1 } };

    async function capture(view: Record<string, unknown>): Promise<Record<string, unknown>> {
      const queued = await test.browser.call(
        "POST",
        `/local-blender/v1/attempts/${attemptId}/commands`,
        { commandId: nextId(), type: "capture_view" },
      );
      expect(queued.status).toBe(202);
      const polled = await test.extension.call("POST", "/local-blender/v1/extension/poll", {
        protocolVersion: "0.2",
        instanceId: test.instanceId,
        document,
      });
      const command = polled.body["command"] as Record<string, unknown>;
      const framePath = String(command["framePath"]);
      const png = grayPng(1200, 900);
      await mkdir(join(test.dataDir, "frames", attemptId), { recursive: true });
      await writeFile(framePath, png);
      const receipt = await test.extension.call("POST", "/local-blender/v1/extension/receipts", {
        protocolVersion: "0.2",
        instanceId: test.instanceId,
        sessionId,
        attemptId,
        templateId: "light",
        templateVersion: 1,
        commandId: String(command["commandId"]),
        leaseId: String(command["leaseId"]),
        type: "capture_view",
        document,
        outcome: "succeeded",
        result: {
          view,
          frame: { path: framePath, width: 1200, height: 900, bytes: png.length, captureMs: 180 },
        },
      });
      expect(receipt.status).toBe(200);
      return { commandId: String(command["commandId"]), receipt };
    }

    const front = await capture({
      viewRotation: [0.80229, 0.59693, 0, 0],
      viewLocation: [-0.725, 0.425, 0.9],
      viewDistance: 7.3082,
      viewPerspective: "PERSP",
    });

    const attempt = await test.browser.call("GET", `/local-blender/v1/attempts/${attemptId}`);
    expect(attempt.status).toBe(200);
    const views = attempt.body["views"] as Record<string, unknown>[];
    expect(views).toHaveLength(1);
    expect(views[0]?.["commandId"]).toBe(front.commandId);
    expect(views[0]?.["viewDistance"]).toBe(7.3082);
    expect(views[0]?.["viewRotation"]).toEqual([0.80229, 0.59693, 0, 0]);

    // 回执里带回这一张画面的可取地址，网页不用再猜是哪一张。
    const command = await test.browser.call(
      "GET",
      `/local-blender/v1/attempts/${attemptId}/commands/${front.commandId}`,
    );
    const frame = (command.body["result"] as Record<string, unknown>)["frame"] as Record<
      string,
      unknown
    >;
    expect(frame["commandId"]).toBe(front.commandId);
    expect(String(frame["url"]).endsWith(`/frames/${front.commandId}.png`)).toBe(true);
    expect(frame["width"]).toBe(1200);

    // 同一条回执重发不新增观察位置：一遍「拍一张」只算一个位置。
    const again = await test.extension.call("POST", "/local-blender/v1/extension/receipts", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      sessionId,
      attemptId,
      templateId: "light",
      templateVersion: 1,
      commandId: front.commandId,
      leaseId: nextId(),
      type: "capture_view",
      document,
      outcome: "succeeded",
      result: {
        view: { viewRotation: [0.5, 0.5, 0.5, 0.5], viewLocation: [0, 0, 0], viewDistance: 5 },
      },
    });
    expect(again.status).toBe(200);
    const after = await test.browser.call("GET", `/local-blender/v1/attempts/${attemptId}`);
    expect((after.body["views"] as unknown[]).length).toBe(1);

    // 第二个位置另记一条，画面按回执可取。
    await capture({
      viewRotation: [0.56731, 0.42209, 0.42209, 0.56731],
      viewLocation: [-0.725, 0.425, 0.9],
      viewDistance: 7.3082,
    });
    const listed = await test.browser.call("GET", `/local-blender/v1/attempts/${attemptId}/frames`);
    const frames = listed.body["frames"] as Record<string, unknown>[];
    expect(frames).toHaveLength(2);
    const image = await fetch(`${test.base}${String(frames[1]?.["url"])}`, {
      headers: { cookie: test.browser.cookie ?? "" },
    });
    expect(image.status).toBe(200);
    expect(image.headers.get("content-type")).toBe("image/png");
    const status = await test.browser.call("GET", "/local-blender/v1/status");
    const statusAttempt = status.body["attempt"] as Record<string, unknown>;
    expect((statusAttempt["views"] as unknown[]).length).toBe(2);
  });

  it("视口图不在给定路径上就拒收", async () => {
    const test = await harness();
    const { sessionId, attemptId, exercisePath } = await openConnectedExercise(test);
    await test.browser.call("POST", `/local-blender/v1/attempts/${attemptId}/commands`, {
      commandId: nextId(),
      type: "read_scene",
    });
    const polled = await test.extension.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      document: { path: exercisePath, template: { templateId: "light", templateVersion: 1 } },
    });
    const command = polled.body["command"] as Record<string, unknown>;
    const elsewhere = join(test.dataDir, "elsewhere.png");
    await writeFile(elsewhere, grayPng(1200, 900));

    const receipt = await test.extension.call("POST", "/local-blender/v1/extension/receipts", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      sessionId,
      attemptId,
      templateId: "light",
      templateVersion: 1,
      commandId: String(command["commandId"]),
      leaseId: String(command["leaseId"]),
      type: "read_scene",
      document: { path: exercisePath, template: { templateId: "light", templateVersion: 1 } },
      outcome: "succeeded",
      result: {
        snapshot: snapshotFor(sessionId, attemptId),
        frame: { path: elsewhere, width: 1200, height: 900, bytes: 45, captureMs: 200 },
      },
    });
    expect(receipt.status).toBe(400);
    expect((receipt.body["error"] as Record<string, unknown>)["code"]).toBe("invalid_request");
  });
});

/**
 * 作业归档（协议 v0.2 第 7 节）。
 *
 * 五条对应 Leader 的裁决：旧提交不并入、不另存统计、按关卡跨 attemptId 倒序、
 * 先认回执再找图、错练习或错关卡的回执拒绝。
 */
describe("作业归档 v0.2", () => {
  interface Opened {
    sessionId: string;
    attemptId: string;
    exercisePath: string;
    document: { path: string; template: { templateId: string; templateVersion: number } };
  }

  /** 在同一台连接器上另开一份练习（可指定关卡、可从上一份重开）。 */
  async function openAnother(
    test: Harness,
    lessonId: string,
    restartFromAttemptId?: string,
  ): Promise<Opened> {
    if (test.browser.cookie === null) await test.browser.bootstrap();
    if (test.extension.bearer === null) {
      const pairing = await test.browser.call("POST", "/local-blender/v1/pairing-codes", {});
      expect(pairing.status).toBe(200);
      const paired = await test.extension.call("POST", "/local-blender/v1/extension/pair", {
        protocolVersion: "0.1",
        instanceId: test.instanceId,
        code: String(pairing.body["code"]),
        blenderVersion: "4.5.16",
      });
      expect(paired.status).toBe(200);
      test.extension.bearer = String(paired.body["accessToken"]);
    }

    const created = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
      lessonId,
      ...(restartFromAttemptId === undefined ? {} : { restartFromAttemptId }),
    });
    expect(created.status).toBe(200);
    const attemptId = String(created.body["attemptId"]);
    const sessionId = String(created.body["sessionId"]);

    if (test.extension.identity !== null) {
      const heartbeat = await test.extension.call("POST", "/local-blender/v1/extension/poll", {
        protocolVersion: "0.2",
        instanceId: test.instanceId,
        document: { path: null, template: null },
      });
      expect(heartbeat.status).toBe(200);
    }

    const queued = await test.browser.call(
      "POST",
      `/local-blender/v1/attempts/${attemptId}/commands`,
      { commandId: nextId(), type: "open_exercise" },
    );
    expect(queued.status).toBe(202);
    await settle();
    const polled = await test.extension.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      document: { path: null, template: null },
    });
    expect(polled.status).toBe(200);
    const command = polled.body["command"] as Record<string, unknown>;
    const exercisePath = String(command["exercisePath"]);
    const document = {
      path: exercisePath,
      template: { templateId: "light", templateVersion: 1 },
    };
    const receipt = await test.extension.call("POST", "/local-blender/v1/extension/receipts", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      sessionId,
      attemptId,
      templateId: "light",
      templateVersion: 1,
      commandId: String(command["commandId"]),
      leaseId: String(command["leaseId"]),
      type: "open_exercise",
      document,
      outcome: "succeeded",
      result: { snapshot: snapshotFor(sessionId, attemptId) },
    });
    expect(receipt.status).toBe(200);
    return { sessionId, attemptId, exercisePath, document };
  }

  /** 一次「检查」：排队 → 取指令 → 写图（可选）→ 回执。 */
  async function check(
    test: Harness,
    opened: Opened,
    options?: { withFrame?: boolean; height?: number },
  ): Promise<{ commandId: string; bytes: number }> {
    const commandId = nextId();
    const queued = await test.browser.call(
      "POST",
      `/local-blender/v1/attempts/${opened.attemptId}/commands`,
      { commandId, type: "read_scene" },
    );
    expect(queued.status).toBe(202);
    const polled = await test.extension.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      document: opened.document,
    });
    expect(polled.status).toBe(200);
    const command = polled.body["command"] as Record<string, unknown>;
    const png = grayPng(1200, options?.height ?? 900);
    let result: Record<string, unknown> = {
      snapshot: snapshotFor(opened.sessionId, opened.attemptId),
    };
    if (options?.withFrame !== false) {
      const framePath = String(command["framePath"]);
      await mkdir(join(test.dataDir, "frames", opened.attemptId), { recursive: true });
      await writeFile(framePath, png);
      result = {
        ...result,
        frame: {
          path: framePath,
          width: 1200,
          height: options?.height ?? 900,
          bytes: png.length,
          captureMs: 180,
        },
      };
    }
    const receipt = await test.extension.call("POST", "/local-blender/v1/extension/receipts", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      sessionId: opened.sessionId,
      attemptId: opened.attemptId,
      templateId: "light",
      templateVersion: 1,
      commandId: String(command["commandId"]),
      leaseId: String(command["leaseId"]),
      type: "read_scene",
      document: opened.document,
      outcome: "succeeded",
      result,
    });
    expect(receipt.status).toBe(200);
    return { commandId, bytes: png.length };
  }

  function archive(test: Harness, attemptId: string, body: Record<string, unknown>) {
    return test.browser.call("POST", `/local-blender/v1/attempts/${attemptId}/homework`, body);
  }

  /** 把扩展的「当前文档」切回某一份练习（不取指令，只报文档）。 */
  async function switchTo(test: Harness, opened: Opened): Promise<void> {
    const polled = await test.extension.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      document: opened.document,
    });
    expect(polled.status).toBe(200);
  }

  it("检查拿到分数就存成一条作业，图另存一份并能取回", async () => {
    const test = await harness({ withCourseTemplate: true });
    const opened = await openAnother(test, "light-01-shadow-tile");
    const first = await check(test, opened);

    const archived = await archive(test, opened.attemptId, {
      homeworkId: nextId(),
      commandId: first.commandId,
      lessonId: "light-01-shadow-tile",
      score: 0.87,
      stars: 2,
      passed: true,
    });
    expect(archived.status).toBe(201);
    expect(archived.body["attemptId"]).toBe(opened.attemptId);
    expect(archived.body["lessonId"]).toBe("light-01-shadow-tile");
    expect(archived.body["commandId"]).toBe(first.commandId);
    expect(archived.body["score"]).toBe(0.87);
    expect(archived.body["stars"]).toBe(2);
    expect(archived.body["passed"]).toBe(true);
    expect(archived.body["imageState"]).toBe("ready");
    const image = archived.body["image"] as Record<string, unknown>;
    expect(image["width"]).toBe(1200);
    expect(image["height"]).toBe(900);
    expect(image["bytes"]).toBe(first.bytes);

    const fetched = await fetch(`${test.base}${String(image["url"])}`, {
      headers: { cookie: test.browser.cookie ?? "" },
    });
    expect(fetched.status).toBe(200);
    expect(fetched.headers.get("content-type")).toBe("image/png");
    expect((await fetched.arrayBuffer()).byteLength).toBe(first.bytes);

    const list = await test.browser.call(
      "GET",
      `/local-blender/v1/attempts/${opened.attemptId}/homework`,
    );
    expect(list.status).toBe(200);
    const items = list.body["homework"] as Record<string, unknown>[];
    expect(items).toHaveLength(1);
    expect(items[0]?.["homeworkId"]).toBe(archived.body["homeworkId"]);

    const byLesson = await test.browser.call(
      "GET",
      "/local-blender/v1/homework?lessonId=light-01-shadow-tile",
    );
    expect(byLesson.status).toBe(200);
    expect(byLesson.body["lessonId"]).toBe("light-01-shadow-tile");
    expect((byLesson.body["homework"] as unknown[]).length).toBe(1);

    const detail = await test.browser.call(
      "GET",
      `/local-blender/v1/homework/${String(archived.body["homeworkId"])}`,
    );
    expect(detail.status).toBe(200);
    expect(detail.body["homeworkId"]).toBe(archived.body["homeworkId"]);
  });

  it("同一次检查只归档一次，同一作业号重试是幂等的", async () => {
    const test = await harness({ withCourseTemplate: true });
    const opened = await openAnother(test, "light-01-shadow-tile");
    const first = await check(test, opened);
    const homeworkId = nextId();
    const body = {
      homeworkId,
      commandId: first.commandId,
      lessonId: "light-01-shadow-tile",
      score: 0.5,
      passed: false,
    };

    const created = await archive(test, opened.attemptId, body);
    expect(created.status).toBe(201);
    const replayed = await archive(test, opened.attemptId, { ...body, score: 0.5 });
    expect(replayed.status).toBe(201);
    expect(replayed.body["savedAt"]).toBe(created.body["savedAt"]);
    expect(replayed.body["homeworkId"]).toBe(homeworkId);

    const list = await test.browser.call(
      "GET",
      `/local-blender/v1/homework?lessonId=light-01-shadow-tile`,
    );
    expect((list.body["homework"] as unknown[]).length).toBe(1);

    // 换一个作业号再来一次，就是重复归档同一次检查。
    const again = await archive(test, opened.attemptId, { ...body, homeworkId: nextId() });
    expect(again.status).toBe(409);
    expect((again.body["error"] as Record<string, unknown>)["code"]).toBe("request_conflict");
  });

  it("合法缺图仍保留成绩并标 missing，旧提交不并入我的作业", async () => {
    const test = await harness({ withCourseTemplate: true });
    const opened = await openAnother(test, "light-01-shadow-tile");
    const noImage = await check(test, opened, { withFrame: false });

    const archived = await archive(test, opened.attemptId, {
      homeworkId: nextId(),
      commandId: noImage.commandId,
      lessonId: "light-01-shadow-tile",
      score: 0.33,
      passed: false,
    });
    expect(archived.status).toBe(201);
    expect(archived.body["imageState"]).toBe("missing");
    expect(archived.body["image"]).toBeNull();
    expect(archived.body["score"]).toBe(0.33);

    const image = await fetch(
      `${test.base}/local-blender/v1/homework/${String(archived.body["homeworkId"])}/image.png`,
      { headers: { cookie: test.browser.cookie ?? "" } },
    );
    expect(image.status).toBe(404);

    // 旧提交走原接口，不往作业列表里塞一条。
    const submitted = await test.browser.call(
      "POST",
      `/local-blender/v1/attempts/${opened.attemptId}/submissions`,
      { commandId: nextId(), explanation: "主光移到右侧。" },
    );
    expect(submitted.status).toBe(202);
    const polled = await test.extension.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      document: opened.document,
    });
    const command = polled.body["command"] as Record<string, unknown>;
    await writeFile(String(command["artifactPath"]), "saved");
    const receipt = await test.extension.call("POST", "/local-blender/v1/extension/receipts", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      sessionId: opened.sessionId,
      attemptId: opened.attemptId,
      templateId: "light",
      templateVersion: 1,
      commandId: String(command["commandId"]),
      leaseId: String(command["leaseId"]),
      type: "save_submission",
      document: opened.document,
      outcome: "succeeded",
      result: { snapshot: snapshotFor(opened.sessionId, opened.attemptId) },
    });
    expect(receipt.status).toBe(200);
    const submissions = await test.browser.call("GET", "/local-blender/v1/submissions");
    expect((submissions.body["submissions"] as unknown[]).length).toBe(1);
    const homework = await test.browser.call(
      "GET",
      "/local-blender/v1/homework?lessonId=light-01-shadow-tile",
    );
    expect((homework.body["homework"] as unknown[]).length).toBe(1);
  });

  it("错练习、错关卡与没成功的回执都拒绝归档", async () => {
    const test = await harness({ withCourseTemplate: true });
    await writeFile(join(test.templatesDir, "unit-studio.blend"), courseTemplateBytes);
    const light = await openAnother(test, "light-01-shadow-tile");
    const lightCheck = await check(test, light);
    // 扩展同一时间只开着一份副本：打开画室后再滚回明暗，轮询会把当前文档切回来。
    const studio = await openAnother(test, "studio-01-walk-around");
    const studioCheck = await check(test, studio);
    await switchTo(test, light);

    // 关卡对不上：这份练习是第一关，作业却说走画室。
    const wrongLesson = await archive(test, light.attemptId, {
      homeworkId: nextId(),
      commandId: lightCheck.commandId,
      lessonId: "studio-01-walk-around",
      score: 1,
      passed: true,
    });
    expect(wrongLesson.status).toBe(409);
    expect((wrongLesson.body["error"] as Record<string, unknown>)["code"]).toBe("receipt_conflict");

    // 练习对不上：拿着画室的检查回执来存第一关的作业。
    const wrongExercise = await archive(test, light.attemptId, {
      homeworkId: nextId(),
      commandId: studioCheck.commandId,
      lessonId: "light-01-shadow-tile",
      score: 1,
      passed: true,
    });
    expect(wrongExercise.status).toBe(409);
    expect((wrongExercise.body["error"] as Record<string, unknown>)["code"]).toBe(
      "receipt_conflict",
    );

    // 没成功的回执：指令还在排队，不归档。
    const pendingId = nextId();
    await test.browser.call("POST", `/local-blender/v1/attempts/${light.attemptId}/commands`, {
      commandId: pendingId,
      type: "read_scene",
    });
    const pending = await archive(test, light.attemptId, {
      homeworkId: nextId(),
      commandId: pendingId,
      lessonId: "light-01-shadow-tile",
      score: 1,
      passed: true,
    });
    expect(pending.status).toBe(409);

    // 不认识的指令与关卡。
    const unknownCommand = await archive(test, light.attemptId, {
      homeworkId: nextId(),
      commandId: nextId(),
      lessonId: "light-01-shadow-tile",
      score: 1,
      passed: true,
    });
    expect(unknownCommand.status).toBe(404);
    expect((unknownCommand.body["error"] as Record<string, unknown>)["code"]).toBe(
      "command_not_found",
    );

    const unknownLesson = await archive(test, light.attemptId, {
      homeworkId: nextId(),
      commandId: lightCheck.commandId,
      lessonId: "volume",
      score: 1,
      passed: true,
    });
    expect(unknownLesson.status).toBe(400);
    expect((unknownLesson.body["error"] as Record<string, unknown>)["code"]).toBe(
      "invalid_request",
    );

    const byLesson = await test.browser.call("GET", "/local-blender/v1/homework?lessonId=volume");
    expect(byLesson.status).toBe(400);
  });

  it("按关卡跨练习倒序，检查图轮转后作业图仍在", async () => {
    const test = await harness({ withCourseTemplate: true });
    const first = await openAnother(test, "light-01-shadow-tile");
    const early = await check(test, first, { height: 700 });
    const earlyHome = await archive(test, first.attemptId, {
      homeworkId: nextId(),
      commandId: early.commandId,
      lessonId: "light-01-shadow-tile",
      score: 0.2,
      passed: false,
    });
    expect(earlyHome.status).toBe(201);

    // 再查 12 次，检查图配额（12 张）把最早那张挤掉。
    for (let index = 0; index < 12; index += 1) {
      test.clock.advance(1_000);
      await check(test, first, { height: 800 + index });
    }
    const rotated = await fetch(
      `${test.base}/local-blender/v1/attempts/${first.attemptId}/frames/${early.commandId}.png`,
      { headers: { cookie: test.browser.cookie ?? "" } },
    );
    expect(rotated.status).toBe(404);
    const kept = await fetch(
      `${test.base}${String((earlyHome.body["image"] as Record<string, unknown>)["url"])}`,
      { headers: { cookie: test.browser.cookie ?? "" } },
    );
    expect(kept.status).toBe(200);
    expect((await kept.arrayBuffer()).byteLength).toBe(early.bytes);

    // 同一关重开一份练习，作业要跨 attemptId 汇总并按时间倒序。
    test.clock.advance(1_000);
    const restarted = await openAnother(test, "light-01-shadow-tile", first.attemptId);
    expect(restarted.attemptId).not.toBe(first.attemptId);
    const later = await check(test, restarted);
    const laterHome = await archive(test, restarted.attemptId, {
      homeworkId: nextId(),
      commandId: later.commandId,
      lessonId: "light-01-shadow-tile",
      score: 1,
      stars: 3,
      passed: true,
    });
    expect(laterHome.status).toBe(201);

    const byLesson = await test.browser.call(
      "GET",
      "/local-blender/v1/homework?lessonId=light-01-shadow-tile",
    );
    const items = byLesson.body["homework"] as Record<string, unknown>[];
    expect(items).toHaveLength(2);
    expect(items[0]?.["homeworkId"]).toBe(laterHome.body["homeworkId"]);
    expect(items[0]?.["attemptId"]).toBe(restarted.attemptId);
    expect(items[1]?.["homeworkId"]).toBe(earlyHome.body["homeworkId"]);

    const studio = await test.browser.call(
      "GET",
      "/local-blender/v1/homework?lessonId=studio-01-walk-around",
    );
    expect((studio.body["homework"] as unknown[]).length).toBe(0);
  });

  it("判分项明细落库并原样读回，旧作业读 null", async () => {
    const test = await harness({ withCourseTemplate: true });
    const opened = await openAnother(test, "light-01-shadow-tile");
    const first = await check(test, opened);

    const withTerms = await archive(test, opened.attemptId, {
      homeworkId: nextId(),
      commandId: first.commandId,
      lessonId: "light-01-shadow-tile",
      score: 0.87,
      stars: 2,
      passed: true,
      terms: [
        { id: "cover", hit: 1, weight: 0.6 },
        { id: "tip-band", hit: 0.675, weight: 0.4 },
      ],
    });
    expect(withTerms.status).toBe(201);
    expect(withTerms.body["terms"]).toEqual([
      { id: "cover", hit: 1, weight: 0.6 },
      { id: "tip-band", hit: 0.675, weight: 0.4 },
    ]);

    // weight 是可选展示信息：只给 id 与 hit 也要能存。
    test.clock.advance(1_000);
    const second = await check(test, opened);
    const withoutWeight = await archive(test, opened.attemptId, {
      homeworkId: nextId(),
      commandId: second.commandId,
      lessonId: "light-01-shadow-tile",
      score: 0.5,
      passed: false,
      terms: [{ id: "cover", hit: 0.5 }],
    });
    expect(withoutWeight.status).toBe(201);
    expect(withoutWeight.body["terms"]).toEqual([{ id: "cover", hit: 0.5 }]);

    // 旧作业口径：省略 terms 就读回 null，不补写、不推测。
    test.clock.advance(1_000);
    const third = await check(test, opened);
    const legacy = await archive(test, opened.attemptId, {
      homeworkId: nextId(),
      commandId: third.commandId,
      lessonId: "light-01-shadow-tile",
      score: 0.2,
      passed: false,
    });
    expect(legacy.status).toBe(201);
    expect(legacy.body["terms"]).toBeNull();

    // 列表与详情都带明细，顺序按 savedAt 倒序。
    const list = await test.browser.call(
      "GET",
      "/local-blender/v1/homework?lessonId=light-01-shadow-tile",
    );
    const items = list.body["homework"] as Record<string, unknown>[];
    expect(items).toHaveLength(3);
    expect(items[0]?.["terms"]).toBeNull();
    expect(items[1]?.["terms"]).toEqual([{ id: "cover", hit: 0.5 }]);
    expect(items[2]?.["terms"]).toHaveLength(2);

    // 刷新、换会话都不影响：读的是连接器，不是浏览器存储。
    await test.browser.bootstrap();
    const reread = await test.browser.call(
      "GET",
      `/local-blender/v1/homework/${String(withTerms.body["homeworkId"])}`,
    );
    expect(reread.status).toBe(200);
    expect(reread.body["terms"]).toEqual([
      { id: "cover", hit: 1, weight: 0.6 },
      { id: "tip-band", hit: 0.675, weight: 0.4 },
    ]);
  });

  it("判分项明细不合法就拒收：重复 id、越界 hit、空数组与未知字段", async () => {
    const test = await harness({ withCourseTemplate: true });
    const opened = await openAnother(test, "light-01-shadow-tile");
    const first = await check(test, opened);

    const base = {
      commandId: first.commandId,
      lessonId: "light-01-shadow-tile",
      score: 0.8,
      passed: true,
    };

    const duplicated = await archive(test, opened.attemptId, {
      ...base,
      homeworkId: nextId(),
      terms: [
        { id: "cover", hit: 1 },
        { id: "cover", hit: 0.4 },
      ],
    });
    expect(duplicated.status).toBe(400);
    expect((duplicated.body["error"] as Record<string, unknown>)["code"]).toBe("invalid_request");

    const outOfRange = await archive(test, opened.attemptId, {
      ...base,
      homeworkId: nextId(),
      terms: [{ id: "cover", hit: 1.4 }],
    });
    expect(outOfRange.status).toBe(400);

    const notFinite = await archive(test, opened.attemptId, {
      ...base,
      homeworkId: nextId(),
      terms: [{ id: "cover", hit: Number.POSITIVE_INFINITY }],
    });
    expect(notFinite.status).toBe(400);

    const empty = await archive(test, opened.attemptId, {
      ...base,
      homeworkId: nextId(),
      terms: [],
    });
    expect(empty.status).toBe(400);

    const badId = await archive(test, opened.attemptId, {
      ...base,
      homeworkId: nextId(),
      terms: [{ id: "Cover", hit: 1 }],
    });
    expect(badId.status).toBe(400);

    const negativeWeight = await archive(test, opened.attemptId, {
      ...base,
      homeworkId: nextId(),
      terms: [{ id: "cover", hit: 1, weight: -0.5 }],
    });
    expect(negativeWeight.status).toBe(400);

    // 被拒的请求不留残档。
    const list = await test.browser.call(
      "GET",
      "/local-blender/v1/attempts/" + opened.attemptId + "/homework",
    );
    expect((list.body["homework"] as unknown[]).length).toBe(0);
  });

  it("同一 homeworkId 重试时明细不重复追加，明细缺失不覆盖已有值", async () => {
    const test = await harness({ withCourseTemplate: true });
    const opened = await openAnother(test, "light-01-shadow-tile");
    const first = await check(test, opened);
    const homeworkId = nextId();
    const terms = [
      { id: "cover", hit: 1, weight: 0.6 },
      { id: "tip-band", hit: 0.9, weight: 0.4 },
    ];

    const created = await archive(test, opened.attemptId, {
      homeworkId,
      commandId: first.commandId,
      lessonId: "light-01-shadow-tile",
      score: 0.93,
      stars: 3,
      passed: true,
      terms,
    });
    expect(created.status).toBe(201);

    // 幂等重试：即使这次不带 terms，也要原样回第一次那条。
    const retried = await archive(test, opened.attemptId, {
      homeworkId,
      commandId: first.commandId,
      lessonId: "light-01-shadow-tile",
      score: 0.93,
      stars: 3,
      passed: true,
    });
    expect(retried.status).toBe(201);
    expect(retried.body["terms"]).toEqual(terms);
    expect(retried.body["savedAt"]).toBe(created.body["savedAt"]);

    const list = await test.browser.call(
      "GET",
      "/local-blender/v1/homework?lessonId=light-01-shadow-tile",
    );
    expect((list.body["homework"] as unknown[]).length).toBe(1);
    expect((list.body["homework"] as Record<string, unknown>[])[0]?.["terms"]).toEqual(terms);
  });
});

/**
 * 第 8 节：会话归属与显式重配。
 *
 * 对应 [P0-38](../../../../../Workspace/Tasks/SKETCH-P0-38.md)：两扇窗口共用一份配对凭据时，
 * 指令只发给配对的**目标窗口**；别的心跳不覆盖目标状态，别处的回执与能力记录不写进来；
 * 在线也能重配，重配一次切换撤销旧凭据并作废旧排队指令。
 */
describe("会话归属与重配 v0.2 第 8 节", () => {
  const OTHER_SESSION = "bbbb0000-0000-4000-8000-00000000000b";

  function sibling(test: Harness, session: string, addonVersion = "0.2.4"): HttpClient {
    const client = new HttpClient(test.base);
    client.bearer = test.extension.bearer;
    client.identity = { session, addonVersion };
    return client;
  }

  async function connect(
    test: Harness,
  ): Promise<{ sessionId: string; attemptId: string; exercisePath: string }> {
    const opened = await openConnectedExercise(test);
    return opened;
  }

  it("两扇窗口同时在线时，指令只发给配对的目标窗口", async () => {
    const test = await harness();
    const { sessionId, attemptId, exercisePath } = await connect(test);
    const document = { path: exercisePath, template: { templateId: "light", templateVersion: 1 } };
    const other = sibling(test, OTHER_SESSION);

    const queued = await test.browser.call(
      "POST",
      `/local-blender/v1/attempts/${attemptId}/commands`,
      { commandId: nextId(), type: "read_scene" },
    );
    expect(queued.status).toBe(202);

    // 非目标窗口先来：什么也拿不到，还被告知已被接管。
    const stolen = await other.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      document,
    });
    expect(stolen.status).toBe(200);
    expect(stolen.body["command"]).toBeNull();
    expect(stolen.body["superseded"]).toBe(true);

    // 目标窗口来取：指令在。
    const taken = await test.extension.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      document,
    });
    expect((taken.body["command"] as Record<string, unknown>)["type"]).toBe("read_scene");

    const status = await test.browser.call("GET", "/local-blender/v1/status");
    const extension = status.body["extension"] as Record<string, unknown>;
    expect((extension["target"] as Record<string, unknown>)["sessionId"]).toBe(
      "aaaa0000-0000-4000-8000-00000000000a",
    );
    expect((extension["conflict"] as Record<string, unknown>)["activeSessions"]).toBe(2);
    expect(status.body["commands"]).toContain("capture_view");

    // 回执同样只认目标窗口。
    const command = taken.body["command"] as Record<string, unknown>;
    const fromOther = await other.call("POST", "/local-blender/v1/extension/receipts", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      sessionId,
      attemptId,
      templateId: "light",
      templateVersion: 1,
      commandId: String(command["commandId"]),
      leaseId: String(command["leaseId"]),
      type: "read_scene",
      document,
      outcome: "succeeded",
      result: { snapshot: snapshotFor(sessionId, attemptId) },
    });
    expect(fromOther.status).toBe(409);
    expect((fromOther.body["error"] as Record<string, unknown>)["code"]).toBe("session_not_target");
  });

  it("非目标窗口的心跳不会把目标点亮成在线", async () => {
    const test = await harness();
    const { attemptId, exercisePath } = await connect(test);
    const document = { path: exercisePath, template: { templateId: "light", templateVersion: 1 } };
    const other = sibling(test, OTHER_SESSION);

    // 目标不再轮询，另一扇窗口一直轮询。
    test.clock.advance(9_000);
    const polled = await other.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      document,
    });
    expect(polled.body["superseded"]).toBe(true);

    const status = await test.browser.call("GET", "/local-blender/v1/status");
    const extension = status.body["extension"] as Record<string, unknown>;
    expect(extension["state"]).toBe("offline");
    expect((extension["target"] as Record<string, unknown>)["online"]).toBe(false);

    // 目标掉线后再排指令会被挡住：要么「练习未连接」，要么「目标不在线」，
    // 都不会悄悄发给另一扇窗口。
    const queued = await test.browser.call(
      "POST",
      `/local-blender/v1/attempts/${attemptId}/commands`,
      { commandId: nextId(), type: "read_scene" },
    );
    expect(queued.status).toBe(409);
    expect(["target_offline", "attempt_not_connected"]).toContain(
      (queued.body["error"] as Record<string, unknown>)["code"],
    );
  });

  it("在线发起重配：旧凭据立刻失效、旧指令作废，新窗口接管", async () => {
    const test = await harness();
    const { attemptId, exercisePath } = await connect(test);
    const document = { path: exercisePath, template: { templateId: "light", templateVersion: 1 } };
    const oldToken = test.extension.bearer as string;

    // 先排一条指令，重配时应当作废。
    const queued = await test.browser.call(
      "POST",
      `/local-blender/v1/attempts/${attemptId}/commands`,
      { commandId: nextId(), type: "read_scene" },
    );
    expect(queued.status).toBe(202);

    const code = await test.browser.call("POST", "/local-blender/v1/pairing-codes", {});
    expect(code.status).toBe(200);
    expect(code.body["rotated"]).toBe(true);

    // 旧凭据当场失效。
    const stale = await test.extension.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      document,
    });
    expect(stale.status).toBe(401);

    // 旧排队指令已作废，不会在新窗口里自动执行。
    const failed = await test.browser.call(
      "GET",
      `/local-blender/v1/attempts/${attemptId}/commands/${String((queued.body as Record<string, unknown>)["commandId"])}`,
    );
    expect((failed.body["error"] as Record<string, unknown>)["code"]).toBe("execution_unknown");

    // 新窗口兑换短码，成为新的目标。
    const other = sibling(test, OTHER_SESSION);
    const paired = await other.call("POST", "/local-blender/v1/extension/pair", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      code: String(code.body["code"]),
      blenderVersion: "4.5.16",
    });
    expect(paired.status).toBe(200);
    other.bearer = String(paired.body["accessToken"]);

    const polled = await other.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      document,
    });
    expect(polled.body["superseded"]).toBe(false);

    const status = await test.browser.call("GET", "/local-blender/v1/status");
    const target = (status.body["extension"] as Record<string, unknown>)["target"] as Record<
      string,
      unknown
    >;
    expect(target["sessionId"]).toBe(OTHER_SESSION);

    // 旧窗口拿着旧令牌再来也不收。
    const late = await fetch(`${test.base}/local-blender/v1/extension/poll`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${oldToken}`,
      },
      body: JSON.stringify({
        protocolVersion: "0.2",
        instanceId: test.instanceId,
        extensionSession: "aaaa0000-0000-4000-8000-00000000000a",
        addonVersion: "0.2.4",
        document,
      }),
    });
    expect(late.status).toBe(401);
  });

  it("拍一张要求目标上报过可核对的插件版本", async () => {
    const test = await harness();
    const { attemptId, exercisePath } = await connect(test);
    const document = { path: exercisePath, template: { templateId: "light", templateVersion: 1 } };

    // 目标窗口报的是 0.2.1：不许拍，提示升级。
    test.extension.identity = {
      session: "aaaa0000-0000-4000-8000-00000000000a",
      addonVersion: "0.2.1",
    };
    await test.extension.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      document,
    });
    const outdated = await test.browser.call(
      "POST",
      `/local-blender/v1/attempts/${attemptId}/commands`,
      { commandId: nextId(), type: "capture_view" },
    );
    expect(outdated.status).toBe(409);
    expect((outdated.body["error"] as Record<string, unknown>)["code"]).toBe("extension_outdated");

    const status = await test.browser.call("GET", "/local-blender/v1/status");
    const target = (status.body["extension"] as Record<string, unknown>)["target"] as Record<
      string,
      unknown
    >;
    expect(target["addonVersion"]).toBe("0.2.1");
    expect(target["captureView"]).toBe(false);
  });

  it("老插件不发会话：旧单窗口流程照常，但「拍一张」不认", async () => {
    const test = await harness();
    test.extension.identity = null;
    const { attemptId } = await openConnectedExercise(test);

    const status = await test.browser.call("GET", "/local-blender/v1/status");
    const extension = status.body["extension"] as Record<string, unknown>;
    expect(extension["legacy"]).toBe(true);
    expect(extension["state"]).toBe("online");
    expect((extension["target"] as Record<string, unknown>)["captureView"] as boolean).toBe(false);

    // 旧流程：读场景照常。
    const read = await test.browser.call(
      "POST",
      `/local-blender/v1/attempts/${attemptId}/commands`,
      { commandId: nextId(), type: "read_scene" },
    );
    expect(read.status).toBe(202);

    // 拍摄不认，提示升级并重配。
    const capture = await test.browser.call(
      "POST",
      `/local-blender/v1/attempts/${attemptId}/commands`,
      { commandId: nextId(), type: "capture_view" },
    );
    expect(capture.status).toBe(409);
    expect((capture.body["error"] as Record<string, unknown>)["code"]).toBe("extension_outdated");
    expect(String((capture.body["error"] as Record<string, unknown>)["message"])).toContain(
      "0.2.4",
    );
  });
});

describe("选定窗口与本机登记 v0.2 第 9 节", () => {
  const DESKTOP = "ccccccc3-0000-4000-8000-000000000003";
  const QA = "ddddddd4-0000-4000-8000-000000000004";
  const PAIRED_SESSION = "aaaa0000-0000-4000-8000-00000000000a";

  const blankDocument = { path: null, template: null };
  const exerciseDocument = (path: string) => ({
    path,
    template: { templateId: "light", templateVersion: 1 },
  });

  /** 一扇只有会话身份的窗口：模拟桌面上已经开着的 Blender。 */
  function windowClient(test: Harness, session: string, addonVersion = "0.2.6"): HttpClient {
    const client = new HttpClient(test.base);
    client.identity = { session, addonVersion };
    return client;
  }

  function attachBody(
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

  it("桌面上已开的窗口点「接入此窗口」即选定，不用配对码", async () => {
    const test = await harness();
    await test.browser.bootstrap();
    const desktop = windowClient(test, DESKTOP);

    const attached = await desktop.call(
      "POST",
      "/local-blender/v1/extension/attach",
      attachBody(test, DESKTOP, blankDocument),
    );
    expect(attached.status).toBe(200);
    expect(attached.body["protocolVersion"]).toBe("0.2");
    const token = String(attached.body["accessToken"]);
    // bearer 是 32 字节 base64url：够长且只在这一份响应里出现。
    expect(token.length).toBeGreaterThanOrEqual(43);
    const selected = attached.body["selected"] as Record<string, unknown>;
    expect(selected["state"]).toBe("selected_online");
    expect(selected["sessionId"]).toBe(DESKTOP);
    expect(selected["addonVersion"]).toBe("0.2.6");
    expect(selected["document"]).toEqual({ name: null, exerciseOpen: false });
    expect(selected["captureView"]).toBe(true);

    desktop.bearer = token;
    const status = await test.browser.call("GET", "/local-blender/v1/status");
    const extension = status.body["extension"] as Record<string, unknown>;
    expect(extension["legacy"]).toBe(false);
    expect((extension["selection"] as Record<string, unknown>)["sessionId"]).toBe(DESKTOP);
    expect((extension["selection"] as Record<string, unknown>)["state"]).toBe("selected_online");
    expect(extension["candidates"]).toEqual([]);

    // 接入后这扇窗口就是唯一目标：能领到指令、回执也被认。
    const attempt = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
    });
    const attemptId = String(attempt.body["attemptId"]);
    const sessionId = String(attempt.body["sessionId"]);
    const queued = await test.browser.call(
      "POST",
      `/local-blender/v1/attempts/${attemptId}/commands`,
      { commandId: nextId(), type: "open_exercise" },
    );
    expect(queued.status).toBe(202);

    const polled = await desktop.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      document: blankDocument,
    });
    expect(polled.body["superseded"]).toBe(false);
    const command = polled.body["command"] as Record<string, unknown>;
    expect(command["type"]).toBe("open_exercise");

    const receipt = await desktop.call("POST", "/local-blender/v1/extension/receipts", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      sessionId,
      attemptId,
      templateId: "light",
      templateVersion: 1,
      commandId: String(command["commandId"]),
      leaseId: String(command["leaseId"]),
      type: "open_exercise",
      document: exerciseDocument(String(command["exercisePath"])),
      outcome: "succeeded",
      result: { snapshot: snapshotFor(sessionId, attemptId) },
    });
    expect(receipt.status).toBe(200);
  });

  it("构图共享副本，意图和成图能归档，光影沿用过关作品", async () => {
    // 画室副本要在连接器启动前就位（它扫一次模板目录），事后补写不算。
    const test = await harness({ withCompositionTemplate: true, withRoomTemplates: true });
    await test.browser.bootstrap();
    const desktop = windowClient(test, DESKTOP, "0.2.12");
    const attached = await desktop.call(
      "POST",
      "/local-blender/v1/extension/attach",
      attachBody(test, DESKTOP, blankDocument, { addonVersion: "0.2.12" }),
    );
    expect(attached.status).toBe(200);
    desktop.bearer = String(attached.body["accessToken"]);

    const createShadow = () =>
      test.browser.call("POST", "/local-blender/v1/attempts", {
        requestId: nextId(),
        templateId: "light",
        lessonId: "light-01-shadow-tile",
      });
    const preset = await createShadow();
    expect(preset.status).toBe(200);

    const lessons = ["composition-00-place", "composition-01-how-big", "composition-02-where"];
    const attempts = [];
    for (const lessonId of lessons) {
      const response = await test.browser.call("POST", "/local-blender/v1/attempts", {
        requestId: nextId(),
        templateId: "light",
        lessonId,
      });
      expect(response.status).toBe(200);
      expect(response.body["lessonId"]).toBe(lessonId);
      attempts.push(response.body);
    }
    expect(new Set(attempts.map((attempt) => attempt["attemptId"])).size).toBe(1);
    const attemptId = String(attempts[0]?.["attemptId"]);
    const sessionId = String(attempts[0]?.["sessionId"]);
    const url = `/local-blender/v1/attempts/${attemptId}`;
    let document = blankDocument as unknown;
    const renderPaths = new Map<string, string>();
    const stillLife = [
      {
        name: "学生方体",
        role: "subject-cube",
        primitive: "cube",
        location: [-0.1625, 0, 0.125],
        dimensions: [0.25, 0.25, 0.25],
        rotationDeg: [0, 0, 0],
      },
      {
        name: "学生球体",
        role: "subject-sphere",
        primitive: "uv_sphere",
        location: [0.0875, -0.0625, 0.1],
        dimensions: [0.2, 0.2, 0.2],
        rotationDeg: [0, 0, 0],
      },
    ];
    async function run(type: string, lessonId: string, options: Record<string, unknown> = {}) {
      const commandId = nextId();
      const queued = await test.browser.call("POST", `${url}/commands`, {
        commandId,
        type,
        lessonId,
        ...options,
      });
      expect(queued.status).toBe(202);
      const poll = await desktop.call("POST", "/local-blender/v1/extension/poll", {
        protocolVersion: "0.2",
        instanceId: test.instanceId,
        document,
      });
      const command = poll.body["command"] as Record<string, unknown>;
      expect(command["lessonId"]).toBe(lessonId);
      if (options["goalGhost"]) expect(command["goalGhost"]).toEqual(options["goalGhost"]);
      document = exerciseDocument(String(command["exercisePath"]));
      const result: Record<string, unknown> = { snapshot: snapshotFor(sessionId, attemptId) };
      if (type === "read_scene") {
        result["snapshot"] = { ...snapshotFor(sessionId, attemptId), added: stillLife };
        const checkpointPath = String(command["checkpointPath"]);
        await mkdir(join(test.dataDir, "attempts", attemptId, "composition-checks"), {
          recursive: true,
        });
        await writeFile(checkpointPath, commandId);
        const path = String(command["framePath"]);
        const preview = grayPng(1200, 900);
        await mkdir(join(test.dataDir, "frames", attemptId), { recursive: true });
        await writeFile(path, preview);
        renderPaths.set(commandId, String(command["renderPath"]));
        result["renderState"] = "rendering";
        result["frame"] = { path, width: 1200, height: 900, bytes: preview.length, captureMs: 100 };
      }
      const receipt = await desktop.call("POST", "/local-blender/v1/extension/receipts", {
        protocolVersion: "0.2",
        instanceId: test.instanceId,
        attemptId,
        sessionId,
        templateId: "light",
        templateVersion: 1,
        commandId,
        leaseId: command["leaseId"],
        type,
        document,
        outcome: "succeeded",
        result,
      });
      expect(receipt.status).toBe(200);
      return commandId;
    }
    await run("open_exercise", "composition-00-place");
    const previewId = await run("read_scene", "composition-00-place", {
      goalGhost: { roles: ["subject-cube"] },
    });
    await run("open_exercise", "composition-02-where");
    const commandId = await run("read_scene", "composition-02-where", {
      intentId: ["left", "top-loose"],
    });
    const ack = await test.browser.call("GET", `${url}/commands/${commandId}`);
    expect(ack.body["intentId"]).toEqual(["left", "top-loose"]);
    const homework = { homeworkId: nextId(), commandId, score: 1, passed: true };
    const wrong = await test.browser.call("POST", `${url}/homework`, {
      ...homework,
      lessonId: "composition-01-how-big",
    });
    expect(wrong.status).toBe(409);
    const saved = await test.browser.call("POST", `${url}/homework`, homework);
    expect(saved.status).toBe(201);
    expect(saved.body["lessonId"]).toBe("composition-02-where");
    expect(saved.body["intentId"]).toEqual(["left", "top-loose"]);
    expect(saved.body["imageState"]).toBe("rendering");
    await mkdir(join(test.dataDir, "renders", attemptId), { recursive: true });
    await writeFile(renderPaths.get(commandId) ?? "", grayPng(1200, 900));
    test.clock.advance(20_001);
    const frames = await test.browser.call("GET", `${url}/frames`);
    expect(frames.body["frames"]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ commandId: previewId, imageState: "preview" }),
        expect.objectContaining({ commandId, imageState: "ready" }),
      ]),
    );

    const another = new HttpClient(test.base);
    await another.bootstrap();
    const list = await another.call(
      "GET",
      "/local-blender/v1/homework?lessonId=composition-02-where",
    );
    expect(list.body["homework"]).toMatchObject([
      {
        homeworkId: homework.homeworkId,
        intentId: ["left", "top-loose"],
        imageState: "ready",
        score: 1,
      },
    ]);
    // 真实窗口每秒轮询一次；这里为了看渲染状态把时钟推快过，先补一次心跳再开练。
    await desktop.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      document,
    });
    const carried = await createShadow();
    expect(carried.status).toBe(200);
    expect(carried.body["attemptId"]).not.toBe(preset.body["attemptId"]);
    const shadowId = String(carried.body["attemptId"]);
    const opened = await test.browser.call(
      "POST",
      `/local-blender/v1/attempts/${shadowId}/commands`,
      {
        commandId: nextId(),
        type: "open_exercise",
      },
    );
    expect(opened.status).toBe(202);
    const carryPoll = await desktop.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      document,
    });
    const carryCommand = carryPoll.body["command"] as Record<string, unknown>;
    const source = carryCommand["compositionSource"] as Record<string, unknown>;
    expect(source["sourceId"]).toBe(commandId);
    expect(source["objects"]).toEqual(
      stillLife.map(({ name, role, location, dimensions }) => ({
        name,
        role,
        location,
        dimensions,
      })),
    );
    expect(await readFile(String(source["path"]), "utf8")).toBe(commandId);
    await desktop.call("POST", "/local-blender/v1/extension/receipts", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      attemptId: shadowId,
      sessionId,
      templateId: "light",
      templateVersion: 1,
      commandId: carryCommand["commandId"],
      leaseId: carryCommand["leaseId"],
      type: "open_exercise",
      document,
      outcome: "succeeded",
      result: { snapshot: snapshotFor(sessionId, shadowId) },
    });

    // 后到的单步通过不能顶掉已经完整通过的作业。
    const stepCommand = await run("read_scene", "composition-02-where", {
      intentId: ["left", "top-loose"],
    });
    const stepSaved = await test.browser.call("POST", `${url}/homework`, {
      homeworkId: nextId(),
      commandId: stepCommand,
      score: 1,
      passed: true,
      stepId: "framing",
    });
    expect(stepSaved.status).toBe(201);
    expect(stepSaved.body["stepId"]).toBe("framing");
    await desktop.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      document,
    });
    const afterStep = await createShadow();
    const afterId = String(afterStep.body["attemptId"]);
    const afterOpen = await test.browser.call(
      "POST",
      `/local-blender/v1/attempts/${afterId}/commands`,
      {
        commandId: nextId(),
        type: "open_exercise",
      },
    );
    expect(afterOpen.status).toBe(202);
    const afterPoll = await desktop.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      document,
    });
    const afterSource = (afterPoll.body["command"] as Record<string, unknown>)[
      "compositionSource"
    ] as Record<string, unknown>;
    expect(afterSource["sourceId"]).toBe(commandId);
  });

  it("结构单元第 2 关接着第 1 关的副本练，角色表换成本关的", async () => {
    const test = await harness({ withStructureTemplates: true });
    await test.browser.bootstrap();
    const desktop = windowClient(test, DESKTOP, "0.2.12");
    const attached = await desktop.call(
      "POST",
      "/local-blender/v1/extension/attach",
      attachBody(test, DESKTOP, blankDocument, { addonVersion: "0.2.12" }),
    );
    expect(attached.status).toBe(200);
    desktop.bearer = String(attached.body["accessToken"]);

    const first = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
      lessonId: "structure-01-lamp-frame",
    });
    expect(first.status).toBe(200);
    expect(first.body["practiceSource"]).toBe("preset");
    const firstId = String(first.body["attemptId"]);
    // 第一关学生做出来的东西：直接写进副本，模拟他保存过的状态。
    await writeFile(join(test.dataDir, "attempts", firstId, "exercise.blend"), "学生做好的台灯");

    const second = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
      lessonId: "structure-02-jar",
    });
    expect(second.status).toBe(200);
    expect(second.body["practiceSource"]).toBe("previous-lesson");
    const secondId = String(second.body["attemptId"]);
    expect(secondId).not.toBe(firstId);

    const carried = await readFile(
      join(test.dataDir, "attempts", secondId, "exercise.blend"),
      "utf8",
    );
    expect(carried).toBe("学生做好的台灯");
    const setup = JSON.parse(
      await readFile(join(test.dataDir, "attempts", secondId, "setup.json"), "utf8"),
    ) as { objects: { role: string }[] };
    expect(setup.objects.map((item) => item.role)).toEqual(["jar"]);
  });

  it("透视下一关接着观察副本，光的种类只藏住方盒以外的学生物体", async () => {
    const test = await harness({
      withCompositionTemplate: true,
      withStructureTemplates: true,
      withRoomTemplates: true,
    });
    await test.browser.bootstrap();
    const face = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
      lessonId: "perspective-01-face",
    });
    expect(face.status).toBe(200);
    expect(face.body["practiceSource"]).toBe("preset");
    const faceId = String(face.body["attemptId"]);
    await writeFile(join(test.dataDir, "attempts", faceId, "exercise.blend"), "方盒正对");

    const corner = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
      lessonId: "perspective-02-corner",
    });
    expect(corner.status).toBe(200);
    expect(corner.body["practiceSource"]).toBe("previous-lesson");
    const cornerId = String(corner.body["attemptId"]);
    expect(cornerId).not.toBe(faceId);
    expect(await readFile(join(test.dataDir, "attempts", faceId, "exercise.blend"), "utf8")).toBe(
      "方盒正对",
    );
    expect(await readFile(join(test.dataDir, "attempts", cornerId, "exercise.blend"), "utf8")).toBe(
      "方盒正对",
    );

    const kinds = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
      lessonId: "light-04-kinds",
    });
    expect(kinds.status).toBe(200);
    expect(kinds.body["practiceSource"]).toBe("preset");
    const kindsId = String(kinds.body["attemptId"]);
    const isolate = JSON.parse(
      await readFile(join(test.dataDir, "attempts", kindsId, "setup.json"), "utf8"),
    ) as { isolate: string[] };
    expect(isolate.isolate).toEqual(["subject-cube"]);

    const planes = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
      lessonId: "light-04-three-planes",
    });
    expect(planes.status).toBe(200);
    expect(planes.body["practiceSource"]).toBe("preset");
    const planesSetup = JSON.parse(
      await readFile(join(test.dataDir, "attempts", String(planes.body["attemptId"]), "setup.json"), "utf8"),
    ) as { objects: { role: string }[]; isolate: string[] };
    expect(planesSetup.objects.map((item) => item.role)).toEqual(["subject-cube"]);
    expect(planesSetup.isolate).toEqual(["subject-cube"]);

    const source = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
      lessonId: "light-06-real-source",
    });
    expect(source.body["practiceSource"]).toBe("preset");
    const sourceSetup = JSON.parse(
      await readFile(join(test.dataDir, "attempts", String(source.body["attemptId"]), "setup.json"), "utf8"),
    ) as { objects: { role: string }[] };
    expect(sourceSetup.objects.map((item) => item.role)).toEqual(["subject-cube"]);

    const glass = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
      lessonId: "material-04-glass",
    });
    expect(glass.status).toBe(200);
    expect(glass.body["unit"]).toBe("material");
    expect(glass.body["practiceSource"]).toBe("preset");
    const glassSetup = JSON.parse(
      await readFile(
        join(test.dataDir, "attempts", String(glass.body["attemptId"]), "setup.json"),
        "utf8",
      ),
    ) as { isolate: string[] };
    expect(glassSetup.isolate).toEqual(["jar", "cup"]);

    const space = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
      lessonId: "space-01-layers",
    });
    expect(space.status).toBe(200);
    expect(space.body["unit"]).toBe("space");
    const spaceSetup = JSON.parse(
      await readFile(
        join(test.dataDir, "attempts", String(space.body["attemptId"]), "setup.json"),
        "utf8",
      ),
    ) as { objects: { role: string }[] };
    expect(spaceSetup.objects.map((item) => item.role)).toEqual(["front", "middle", "back"]);
  });

  it("认物用预置画室，空间没有已归档的通过作品时跳讲用预置起点", async () => {
    const test = await harness({ withRoomTemplates: true, withStructureTemplates: true });
    await test.browser.bootstrap();
    async function begin(lessonId: string) {
      const response = await test.browser.call("POST", "/local-blender/v1/attempts", {
        requestId: nextId(),
        templateId: "light",
        lessonId,
      });
      expect(response.status).toBe(200);
      return response.body;
    }
    const observe = await begin("studio-02-identify");
    expect(observe["practiceSource"]).toBe("preset");

    const layers = await begin("space-01-layers");
    const layersPath = join(test.dataDir, "attempts", String(layers["attemptId"]));
    await writeFile(join(layersPath, "exercise.blend"), "未归档的临时摆位");
    const overlap = await begin("space-02-overlap");
    expect(overlap["practiceSource"]).toBe("preset");
    const overlapPath = join(test.dataDir, "attempts", String(overlap["attemptId"]));
    const setup = JSON.parse(await readFile(join(overlapPath, "setup.json"), "utf8")) as {
      objects: Array<{ role: string; allowAssets: boolean }>;
    };
    expect(setup.objects.map(({ role, allowAssets }) => [role, allowAssets])).toEqual([
      ["front", true],
      ["middle", true],
      ["back", true],
    ]);
    expect(await readFile(join(overlapPath, "exercise.blend"), "utf8")).not.toBe(
      "未归档的临时摆位",
    );
  });

  it("空间关提前打开的空预置，在上游整关通过后改接检查点", async () => {
    const test = await harness({ withStructureTemplates: true });
    await test.browser.bootstrap();
    const desktop = windowClient(test, DESKTOP, "0.2.27");
    const attached = await desktop.call(
      "POST",
      "/local-blender/v1/extension/attach",
      attachBody(test, DESKTOP, { path: null, template: null }, { addonVersion: "0.2.27" }),
    );
    expect(attached.status).toBe(200);
    desktop.bearer = String(attached.body["accessToken"]);

    const early = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
      lessonId: "space-04-mark-layers",
    });
    expect(early.status).toBe(200);
    expect(early.body["practiceSource"]).toBe("preset");
    const earlyId = String(early.body["attemptId"]);

    const upstream = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
      lessonId: "space-03-depth-of-field",
    });
    expect(upstream.status).toBe(200);
    const upstreamId = String(upstream.body["attemptId"]);
    const sessionId = String(upstream.body["sessionId"]);
    const opened = await test.browser.call(
      "POST",
      `/local-blender/v1/attempts/${upstreamId}/commands`,
      { commandId: nextId(), type: "open_exercise" },
    );
    expect(opened.status).toBe(202);
    const openPoll = await desktop.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      document: { path: null, template: null },
    });
    const openCommand = openPoll.body["command"] as Record<string, unknown>;
    expect(openCommand["type"]).toBe("open_exercise");
    const exercisePath = String(openCommand["exercisePath"]);
    const openReceipt = await desktop.call("POST", "/local-blender/v1/extension/receipts", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      sessionId,
      attemptId: upstreamId,
      templateId: "light",
      templateVersion: 1,
      commandId: String(openCommand["commandId"]),
      leaseId: String(openCommand["leaseId"]),
      type: "open_exercise",
      document: { path: exercisePath, template: { templateId: "light", templateVersion: 1 } },
      outcome: "succeeded",
      result: { snapshot: snapshotFor(sessionId, upstreamId) },
    });
    expect(openReceipt.status).toBe(200);
    const queued = await test.browser.call(
      "POST",
      `/local-blender/v1/attempts/${upstreamId}/commands`,
      { commandId: nextId(), type: "read_scene" },
    );
    expect(queued.status).toBe(202);
    const polled = await desktop.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      document: {
        path: exercisePath,
        template: { templateId: "light", templateVersion: 1 },
      },
    });
    const command = polled.body["command"] as Record<string, unknown>;
    expect(command["type"]).toBe("read_scene");
    expect(typeof command["spaceCheckpointPath"]).toBe("string");
    const checkpointPath = String(command["spaceCheckpointPath"]);
    await mkdir(join(test.dataDir, "attempts", upstreamId, "space-checks"), { recursive: true });
    await writeFile(checkpointPath, "上游空间", "utf8");
    const receipt = await desktop.call("POST", "/local-blender/v1/extension/receipts", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      sessionId,
      attemptId: upstreamId,
      templateId: "light",
      templateVersion: 1,
      commandId: String(command["commandId"]),
      leaseId: String(command["leaseId"]),
      type: "read_scene",
      document: { path: exercisePath, template: { templateId: "light", templateVersion: 1 } },
      outcome: "succeeded",
      result: { snapshot: snapshotFor(sessionId, upstreamId) },
    });
    expect(receipt.status).toBe(200);
    const saved = await test.browser.call("POST", `/local-blender/v1/attempts/${upstreamId}/homework`, {
      homeworkId: nextId(),
      commandId: String(command["commandId"]),
      score: 1,
      passed: true,
    });
    expect(saved.status).toBe(201);

    const recovered = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
      lessonId: "space-04-mark-layers",
    });
    expect(recovered.status).toBe(200);
    expect(recovered.body["practiceSource"]).toBe("previous-lesson");
    expect(recovered.body["attemptId"]).not.toBe(earlyId);
    expect(
      await readFile(join(test.dataDir, "attempts", String(recovered.body["attemptId"]), "exercise.blend"), "utf8"),
    ).toBe("上游空间");
  });

  it("摆静物整关合格才承接给光影，后到的坏方体不能盖住合格作品", async () => {
    const test = await harness({ withCompositionTemplate: true, withRoomTemplates: true });
    await test.browser.bootstrap();
    const desktop = windowClient(test, DESKTOP, "0.2.27");
    const attached = await desktop.call(
      "POST",
      "/local-blender/v1/extension/attach",
      attachBody(test, DESKTOP, { path: null, template: null }, { addonVersion: "0.2.27" }),
    );
    expect(attached.status).toBe(200);
    desktop.bearer = String(attached.body["accessToken"]);

    const placed = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
      lessonId: "composition-00-place",
    });
    expect(placed.status).toBe(200);
    const attemptId = String(placed.body["attemptId"]);
    const sessionId = String(placed.body["sessionId"]);
    let exercisePath = "";
    const still = (cubeX: number) => [
      {
        name: "立方体",
        primitive: "cube",
        role: "subject-cube",
        location: [cubeX, 0, 0.125],
        tableLocation: [cubeX, 0, 0.125],
        rotationDeg: [0, 0, 0],
        dimensions: [0.25, 0.25, 0.25],
      },
      {
        name: "球体",
        primitive: "uv_sphere",
        role: "subject-sphere",
        location: [0.0875, -0.0625, 0.1],
        tableLocation: [0.0875, -0.0625, 0.1],
        rotationDeg: [0, 0, 0],
        dimensions: [0.2, 0.2, 0.2],
      },
    ];
    async function check(cubeX: number, fileText: string) {
      const opened = await test.browser.call("POST", `/local-blender/v1/attempts/${attemptId}/commands`, {
        commandId: nextId(),
        type: "open_exercise",
        lessonId: "composition-00-place",
      });
      if (opened.status === 202) {
        const openPoll = await desktop.call("POST", "/local-blender/v1/extension/poll", {
          protocolVersion: "0.2",
          instanceId: test.instanceId,
          document: { path: null, template: null },
        });
        const openCommand = openPoll.body["command"] as Record<string, unknown>;
        exercisePath = String(openCommand["exercisePath"]);
        const openReceipt = await desktop.call("POST", "/local-blender/v1/extension/receipts", {
          protocolVersion: "0.2",
          instanceId: test.instanceId,
          sessionId,
          attemptId,
          templateId: "light",
          templateVersion: 1,
          commandId: String(openCommand["commandId"]),
          leaseId: String(openCommand["leaseId"]),
          type: "open_exercise",
          document: {
            path: String(openCommand["exercisePath"]),
            template: { templateId: "light", templateVersion: 1 },
          },
          outcome: "succeeded",
          result: { snapshot: snapshotFor(sessionId, attemptId) },
        });
        expect(openReceipt.status).toBe(200);
      }
      const queued = await test.browser.call("POST", `/local-blender/v1/attempts/${attemptId}/commands`, {
        commandId: nextId(),
        type: "read_scene",
        lessonId: "composition-00-place",
      });
      expect(queued.status).toBe(202);
      const polled = await desktop.call("POST", "/local-blender/v1/extension/poll", {
        protocolVersion: "0.2",
        instanceId: test.instanceId,
        document: {
          path: exercisePath,
          template: { templateId: "light", templateVersion: 1 },
        },
      });
      const command = polled.body["command"] as Record<string, unknown>;
      expect(command["type"]).toBe("read_scene");
      const checkpoint = String(command["checkpointPath"]);
      await mkdir(join(test.dataDir, "attempts", attemptId, "composition-checks"), { recursive: true });
      await writeFile(checkpoint, fileText, "utf8");
      const receipt = await desktop.call("POST", "/local-blender/v1/extension/receipts", {
        protocolVersion: "0.2",
        instanceId: test.instanceId,
        sessionId,
        attemptId,
        templateId: "light",
        templateVersion: 1,
        commandId: String(command["commandId"]),
        leaseId: String(command["leaseId"]),
        type: "read_scene",
        document: {
          path: String(command["exercisePath"]),
          template: { templateId: "light", templateVersion: 1 },
        },
        outcome: "succeeded",
        result: { snapshot: { ...snapshotFor(sessionId, attemptId), added: still(cubeX) } },
      });
      expect(receipt.status).toBe(200);
      const saved = await test.browser.call("POST", `/local-blender/v1/attempts/${attemptId}/homework`, {
        homeworkId: nextId(),
        commandId: String(command["commandId"]),
        lessonId: "composition-00-place",
        score: 1,
        passed: true,
      });
      expect(saved.status).toBe(201);
    }

    await check(-0.1625, "合格构图");
    test.clock.advance(1000);
    await check(-0.4, "坏构图");

    const light = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
      lessonId: "light-04-three-planes",
    });
    expect(light.status).toBe(200);
    expect(light.body["practiceSource"]).toBe("composition");
    expect(
      await readFile(join(test.dataDir, "attempts", String(light.body["attemptId"]), "exercise.blend"), "utf8"),
    ).toBe("合格构图");
  });

  it("只有改坏的方体整关时，光影不承接这幅构图", async () => {
    const test = await harness({ withCompositionTemplate: true, withRoomTemplates: true });
    await test.browser.bootstrap();
    const desktop = windowClient(test, DESKTOP, "0.2.27");
    const attached = await desktop.call(
      "POST",
      "/local-blender/v1/extension/attach",
      attachBody(test, DESKTOP, { path: null, template: null }, { addonVersion: "0.2.27" }),
    );
    expect(attached.status).toBe(200);
    desktop.bearer = String(attached.body["accessToken"]);
    const placed = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
      lessonId: "composition-00-place",
    });
    const attemptId = String(placed.body["attemptId"]);
    const sessionId = String(placed.body["sessionId"]);
    const opened = await test.browser.call("POST", `/local-blender/v1/attempts/${attemptId}/commands`, {
      commandId: nextId(),
      type: "open_exercise",
      lessonId: "composition-00-place",
    });
    expect(opened.status).toBe(202);
    const openPoll = await desktop.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      document: { path: null, template: null },
    });
    const openCommand = openPoll.body["command"] as Record<string, unknown>;
    expect(
      (
        await desktop.call("POST", "/local-blender/v1/extension/receipts", {
          protocolVersion: "0.2",
          instanceId: test.instanceId,
          sessionId,
          attemptId,
          templateId: "light",
          templateVersion: 1,
          commandId: String(openCommand["commandId"]),
          leaseId: String(openCommand["leaseId"]),
          type: "open_exercise",
          document: {
            path: String(openCommand["exercisePath"]),
            template: { templateId: "light", templateVersion: 1 },
          },
          outcome: "succeeded",
          result: { snapshot: snapshotFor(sessionId, attemptId) },
        })
      ).status,
    ).toBe(200);
    const queued = await test.browser.call("POST", `/local-blender/v1/attempts/${attemptId}/commands`, {
      commandId: nextId(),
      type: "read_scene",
      lessonId: "composition-00-place",
    });
    expect(queued.status).toBe(202);
    const polled = await desktop.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      document: {
        path: String(openCommand["exercisePath"]),
        template: { templateId: "light", templateVersion: 1 },
      },
    });
    const command = polled.body["command"] as Record<string, unknown>;
    const checkpoint = String(command["checkpointPath"]);
    await mkdir(join(test.dataDir, "attempts", attemptId, "composition-checks"), { recursive: true });
    await writeFile(checkpoint, "坏构图", "utf8");
    expect(
      (
        await desktop.call("POST", "/local-blender/v1/extension/receipts", {
          protocolVersion: "0.2",
          instanceId: test.instanceId,
          sessionId,
          attemptId,
          templateId: "light",
          templateVersion: 1,
          commandId: String(command["commandId"]),
          leaseId: String(command["leaseId"]),
          type: "read_scene",
          document: {
            path: String(command["exercisePath"]),
            template: { templateId: "light", templateVersion: 1 },
          },
          outcome: "succeeded",
          result: {
            snapshot: {
              ...snapshotFor(sessionId, attemptId),
              added: [
                {
                  name: "立方体",
                  primitive: "cube",
                  role: "subject-cube",
                  location: [-0.4, 0, 0.125],
                  tableLocation: [-0.4, 0, 0.125],
                  rotationDeg: [0, 0, 0],
                  dimensions: [0.25, 0.25, 0.25],
                },
                {
                  name: "球体",
                  primitive: "uv_sphere",
                  role: "subject-sphere",
                  location: [0.0875, -0.0625, 0.1],
                  tableLocation: [0.0875, -0.0625, 0.1],
                  rotationDeg: [0, 0, 0],
                  dimensions: [0.2, 0.2, 0.2],
                },
              ],
            },
          },
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await test.browser.call("POST", `/local-blender/v1/attempts/${attemptId}/homework`, {
          homeworkId: nextId(),
          commandId: String(command["commandId"]),
          lessonId: "composition-00-place",
          score: 1,
          passed: true,
        })
      ).status,
    ).toBe(201);
    const light = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
      lessonId: "light-04-three-planes",
    });
    expect(light.status).toBe(200);
    expect(light.body["practiceSource"]).toBe("preset");
    expect(
      await readFile(join(test.dataDir, "attempts", String(light.body["attemptId"]), "exercise.blend"), "utf8"),
    ).toBe("画室光影台");
  });

  it("已有别的选定窗口时换窗要 confirm：旧窗口保留、只掉出选定", async () => {
    const test = await harness();
    const { exercisePath } = await openConnectedExercise(test);
    const desktop = windowClient(test, DESKTOP);

    // 不带 confirm：拒绝，并把当前选定摘要交回去给面板显示。
    const blocked = await desktop.call(
      "POST",
      "/local-blender/v1/extension/attach",
      attachBody(test, DESKTOP, exerciseDocument(exercisePath)),
    );
    expect(blocked.status).toBe(409);
    const error = blocked.body["error"] as Record<string, unknown>;
    expect(error["code"]).toBe("selection_in_use");
    const current = blocked.body["selection"] as Record<string, unknown>;
    expect(current["sessionId"]).toBe(PAIRED_SESSION);
    expect(current["state"]).toBe("selected_online");

    // 确认换窗：归属切到桌面窗口。
    const switched = await desktop.call(
      "POST",
      "/local-blender/v1/extension/attach",
      attachBody(test, DESKTOP, exerciseDocument(exercisePath), { confirm: true }),
    );
    expect(switched.status).toBe(200);
    const selected = switched.body["selected"] as Record<string, unknown>;
    expect(selected["sessionId"]).toBe(DESKTOP);
    expect((selected["document"] as Record<string, unknown>)["name"]).toBe("exercise.blend");
    expect((selected["document"] as Record<string, unknown>)["exerciseOpen"]).toBe(true);
    desktop.bearer = String(switched.body["accessToken"]);

    // 旧窗口没有被踢下线：凭据照旧有效，只是收 superseded、领不到指令。
    const oldWindow = await test.extension.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      document: exerciseDocument(exercisePath),
    });
    expect(oldWindow.status).toBe(200);
    expect(oldWindow.body["superseded"]).toBe(true);
    expect(oldWindow.body["command"]).toBeNull();

    // 旧窗口迟到的东西一律被拒。
    const late = await test.extension.call(
      "POST",
      "/local-blender/v1/extension/capability-events",
      {
        protocolVersion: "0.2",
        instanceId: test.instanceId,
        attemptId: "00000000-0000-4000-8000-000000000999",
        events: [
          {
            eventId: nextId(),
            capabilityId: "transform.move",
            at: new Date().toISOString(),
            startsStep: true,
          },
        ],
      },
    );
    expect(late.status).toBe(409);
    expect((late.body["error"] as Record<string, unknown>)["code"]).toBe("session_not_target");

    // 状态里旧窗口降级成候选，选定只剩桌面窗口。
    const status = await test.browser.call("GET", "/local-blender/v1/status");
    const extension = status.body["extension"] as Record<string, unknown>;
    expect((extension["selection"] as Record<string, unknown>)["sessionId"]).toBe(DESKTOP);
    const candidates = extension["candidates"] as Record<string, unknown>[];
    expect(candidates).toHaveLength(1);
    expect(candidates[0]?.["sessionId"]).toBe(PAIRED_SESSION);
    expect(candidates[0]?.["documentName"]).toBe("exercise.blend");
  });

  it("两扇窗口都在轮询也不替学生选：状态是 waiting，候选不接管", async () => {
    const test = await harness();
    const { attemptId, exercisePath } = await openConnectedExercise(test);
    // 显式启动让旧选定让位：之后谁先报到都不算选窗口。
    const launched = await test.browser.call("POST", "/local-blender/v1/setup/blender-launch", {});
    expect(launched.status).toBe(200);
    await settle();

    const sibling = windowClient(test, QA);
    sibling.bearer = test.extension.bearer;
    const document = exerciseDocument(exercisePath);

    const first = await test.extension.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      document,
    });
    expect(first.status).toBe(200);
    expect(first.body["superseded"]).toBe(false);
    expect(first.body["command"]).toBeNull();
    const second = await sibling.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      document,
    });
    expect(second.body["command"]).toBeNull();

    const status = await test.browser.call("GET", "/local-blender/v1/status");
    const extension = status.body["extension"] as Record<string, unknown>;
    const selection = extension["selection"] as Record<string, unknown>;
    expect(selection["state"]).toBe("waiting");
    expect(selection["sessionId"]).toBeNull();
    expect(selection["captureView"]).toBe(false);
    const candidates = extension["candidates"] as Record<string, unknown>[];
    expect(candidates.map((item) => item["sessionId"]).sort()).toEqual([PAIRED_SESSION, QA].sort());

    // 没选窗口就点拍摄：不猜目标，直接要求先选窗口。
    const capture = await test.browser.call(
      "POST",
      `/local-blender/v1/attempts/${attemptId}/commands`,
      { commandId: nextId(), type: "capture_view" },
    );
    expect(capture.status).toBe(409);
    expect((capture.body["error"] as Record<string, unknown>)["code"]).toBe("selection_required");
  });

  it("新窗口在启动请求完成之前兑换，启动收尾仍保留该窗口", async () => {
    let redeem: (startup: ClassroomStartup | undefined) => Promise<void> = async () => {};
    const test = await harness({ beforeLaunchReturns: (startup) => redeem(startup) });
    const { exercisePath } = await openConnectedExercise(test);
    const nextWindow = windowClient(test, QA);
    redeem = async (startup) => {
      const paired = await nextWindow.call("POST", "/local-blender/v1/extension/pair", {
        protocolVersion: "0.2",
        instanceId: test.instanceId,
        code: startup?.pairingCode,
        blenderVersion: "4.5.16",
      });
      expect(paired.status).toBe(200);
      nextWindow.bearer = String(paired.body["accessToken"]);
      const heartbeat = await nextWindow.call("POST", "/local-blender/v1/extension/poll", {
        protocolVersion: "0.2",
        instanceId: test.instanceId,
        document: exerciseDocument(exercisePath),
      });
      expect(heartbeat.status).toBe(200);
    };
    expect(
      (await test.browser.call("POST", "/local-blender/v1/setup/blender-launch", {})).status,
    ).toBe(200);
    const { body } = await test.browser.call("GET", "/local-blender/v1/status");
    expect(body["extension"]).toMatchObject({
      selection: { state: "selected_online", sessionId: QA },
    });
  });

  it("离线课堂包在浏览器会话响应中提供精确的包标识", async () => {
    const packageBuild = "ab".repeat(32);
    const packaged = await harness({ packageBuild });
    const ordinary = await harness();
    expect((await packaged.browser.bootstrap()).headers.get("x-sketch-package-build")).toBe(
      packageBuild,
    );
    expect((await ordinary.browser.bootstrap()).headers.has("x-sketch-package-build")).toBe(false);
  });

  it("显式启动把地址、一次性码、更新目录交给子进程，兑换即接管", async () => {
    const test = await harness({ withUpdates: true });
    const { exercisePath } = await openConnectedExercise(test);
    const before = test.launches.length;

    const launched = await test.browser.call("POST", "/local-blender/v1/setup/blender-launch", {});
    expect(launched.status).toBe(200);
    const code = String(launched.body["pairingCode"]);
    expect(code).toMatch(/^\d{6}$/);
    expect(Date.parse(String(launched.body["pairingCodeExpiresAt"]))).toBeGreaterThan(
      test.clock.current.getTime(),
    );
    const blender = launched.body["blender"] as Record<string, unknown>;
    expect(["starting", "running"]).toContain(blender["state"]);
    expect(blender["version"]).toBe("4.5.16");

    // 启动本身不建练习、不打开副本：只把 Blender 打开。
    expect(test.launches.length).toBe(before + 1);
    const startup = test.launches.at(-1)?.startup;
    expect(test.launches.at(-1)?.exercisePath).toBeUndefined();
    expect(startup?.connectorUrl).toBe(test.base);
    expect(startup?.pairingCode).toBe(code);
    expect(startup?.updatesDir).toContain("updates");

    // 新窗口兑一次性码：不需要手抄短码，兑完就是选定窗口。
    const qa = windowClient(test, QA);
    const paired = await qa.call("POST", "/local-blender/v1/extension/pair", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      code,
      blenderVersion: "4.5.16",
    });
    expect(paired.status).toBe(200);
    qa.bearer = String(paired.body["accessToken"]);
    const polled = await qa.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      document: exerciseDocument(exercisePath),
    });
    expect(polled.body["superseded"]).toBe(false);

    const status = await test.browser.call("GET", "/local-blender/v1/status");
    const selection = (status.body["extension"] as Record<string, unknown>)["selection"] as Record<
      string,
      unknown
    >;
    expect(selection["sessionId"]).toBe(QA);
    expect(selection["state"]).toBe("selected_online");

    // 一次性码只能兑一次。
    const replay = windowClient(test, DESKTOP);
    const again = await replay.call("POST", "/local-blender/v1/extension/pair", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      code,
      blenderVersion: "4.5.16",
    });
    expect(again.status).toBe(403);
    expect((again.body["error"] as Record<string, unknown>)["code"]).toBe("pairing_code_invalid");
  });

  it("选定窗口掉线转 selected_offline，别的窗口不接管", async () => {
    const test = await harness();
    const { attemptId, exercisePath } = await openConnectedExercise(test);
    const other = windowClient(test, QA);
    other.bearer = test.extension.bearer;
    const document = exerciseDocument(exercisePath);

    test.clock.advance(9_000);
    // 另一扇窗口一直在轮询：它只能进候选，不能顶替选定。
    const polled = await other.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      document,
    });
    expect(polled.body["superseded"]).toBe(true);

    const status = await test.browser.call("GET", "/local-blender/v1/status");
    const selection = (status.body["extension"] as Record<string, unknown>)["selection"] as Record<
      string,
      unknown
    >;
    expect(selection["state"]).toBe("selected_offline");
    expect(selection["sessionId"]).toBe(PAIRED_SESSION);
    expect(selection["captureView"]).toBe(false);
    expect((selection["document"] as Record<string, unknown>)["exerciseOpen"]).toBe(true);

    const capture = await test.browser.call(
      "POST",
      `/local-blender/v1/attempts/${attemptId}/commands`,
      { commandId: nextId(), type: "capture_view" },
    );
    expect(capture.status).toBe(409);
    expect((capture.body["error"] as Record<string, unknown>)["code"]).toBe("target_offline");

    // 开练同样不改派、不拉起另一扇窗口，也不把指令留给还在心跳的候选。
    const before = test.launches.length;
    const opened = await test.browser.call(
      "POST",
      `/local-blender/v1/attempts/${attemptId}/commands`,
      { commandId: nextId(), type: "open_exercise" },
    );
    expect(opened.status).toBe(409);
    expect((opened.body["error"] as Record<string, unknown>)["code"]).toBe("target_offline");
    expect(test.launches.length).toBe(before);
    const claimed = await other.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      document,
    });
    expect(claimed.body["command"]).toBeNull();
  });

  it("没选定窗口时开练不排队，也不再拉起一扇新窗口", async () => {
    const test = await harness();
    const { attemptId } = await openConnectedExercise(test);
    const before = test.launches.length;

    const launched = await test.browser.call("POST", "/local-blender/v1/setup/blender-launch", {});
    expect(launched.status).toBe(200);
    await settle();

    const opened = await test.browser.call(
      "POST",
      `/local-blender/v1/attempts/${attemptId}/commands`,
      { commandId: nextId(), type: "open_exercise" },
    );
    expect(opened.status).toBe(409);
    expect((opened.body["error"] as Record<string, unknown>)["code"]).toBe("selection_required");
    // 多出来的那一次只是准备页的显式启动，开练自己没有再拉进程。
    expect(test.launches.length).toBe(before + 1);
    expect(test.launches.at(-1)?.exercisePath).toBeUndefined();

    const status = await test.browser.call("GET", "/local-blender/v1/status");
    const selection = (status.body["extension"] as Record<string, unknown>)["selection"] as Record<
      string,
      unknown
    >;
    expect(selection["state"]).toBe("waiting");
  });

  it("还没配对就开练，直接要求先选窗口，不拉起 Blender", async () => {
    const test = await harness();
    await test.browser.bootstrap();
    const created = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
    });
    const attemptId = String(created.body["attemptId"]);
    const opened = await test.browser.call(
      "POST",
      `/local-blender/v1/attempts/${attemptId}/commands`,
      { commandId: nextId(), type: "open_exercise" },
    );
    expect(opened.status).toBe(409);
    expect((opened.body["error"] as Record<string, unknown>)["code"]).toBe("selection_required");
    expect(test.launches).toHaveLength(0);
  });

  it("显式启动失败时保留现有选定，一次性码作废，可以就地重试", async () => {
    const test = await harness();
    const { attemptId } = await openConnectedExercise(test);
    test.failLaunch();

    const failed = await test.browser.call("POST", "/local-blender/v1/setup/blender-launch", {});
    expect(failed.status).toBe(503);
    expect((failed.body["error"] as Record<string, unknown>)["code"]).toBe("blender_unavailable");

    // 起不来就什么都没换：学生原来那扇窗口仍是选定窗口，课不用重来。
    const status = await test.browser.call("GET", "/local-blender/v1/status");
    const selection = (status.body["extension"] as Record<string, unknown>)["selection"] as Record<
      string,
      unknown
    >;
    expect(selection["sessionId"]).toBe(PAIRED_SESSION);
    expect(selection["state"]).toBe("selected_online");
    const opened = await test.browser.call(
      "POST",
      `/local-blender/v1/attempts/${attemptId}/commands`,
      { commandId: nextId(), type: "open_exercise" },
    );
    expect(opened.status).toBe(202);
  });

  it("启动进行中再点一次：不拉第二扇，第二个请求被挡", async () => {
    const test = await harness();
    await test.browser.bootstrap();
    test.holdLaunch();
    const first = test.browser.call("POST", "/local-blender/v1/setup/blender-launch", {});
    await settle();

    const second = await test.browser.call("POST", "/local-blender/v1/setup/blender-launch", {});
    expect(second.status).toBe(409);
    expect((second.body["error"] as Record<string, unknown>)["code"]).toBe("extension_busy");

    test.releaseLaunch();
    const done = await first;
    expect(done.status).toBe(200);
    expect(test.launches).toHaveLength(1);
  });

  it("新窗口没来兑换时，旧窗口接入即恢复选定，练习照旧可读", async () => {
    const test = await harness();
    const { attemptId, exercisePath } = await openConnectedExercise(test);

    const launched = await test.browser.call("POST", "/local-blender/v1/setup/blender-launch", {});
    expect(launched.status).toBe(200);
    const waiting = await test.browser.call("GET", "/local-blender/v1/status");
    const pendingSelection = (waiting.body["extension"] as Record<string, unknown>)[
      "selection"
    ] as Record<string, unknown>;
    expect(pendingSelection["state"]).toBe("waiting");

    // 没有 409：此刻没有选定窗口，接入不需要确认。
    const back = windowClient(test, PAIRED_SESSION);
    const attached = await back.call(
      "POST",
      "/local-blender/v1/extension/attach",
      attachBody(test, PAIRED_SESSION, exerciseDocument(exercisePath)),
    );
    expect(attached.status).toBe(200);
    expect((attached.body["selected"] as Record<string, unknown>)["sessionId"]).toBe(
      PAIRED_SESSION,
    );

    const restored = await test.browser.call("GET", "/local-blender/v1/status");
    const selection = (restored.body["extension"] as Record<string, unknown>)[
      "selection"
    ] as Record<string, unknown>;
    expect(selection["state"]).toBe("selected_online");
    const attempt = await test.browser.call("GET", `/local-blender/v1/attempts/${attemptId}`);
    expect(attempt.status).toBe(200);
    expect((attempt.body["problem"] as unknown) ?? null).toBeNull();
  });

  it("老配对遇到新窗口：不放它进来，先接入才给课", async () => {
    const test = await harness();
    // 先用老插件（不发会话）走完第 1–8 节，留一份 legacy 配对。
    test.extension.identity = null;
    const { attemptId } = await openConnectedExercise(test);

    // 同一份凭据被一扇新窗口拿去轮询：不能按「旧单窗口」把课交给它。
    const modern = windowClient(test, QA);
    modern.bearer = test.extension.bearer;
    const polled = await modern.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      document: blankDocument,
    });
    expect(polled.status).toBe(200);
    expect(polled.body["command"]).toBeNull();
    expect(polled.body["superseded"]).toBe(false);

    const opened = await test.browser.call(
      "POST",
      `/local-blender/v1/attempts/${attemptId}/commands`,
      { commandId: nextId(), type: "open_exercise" },
    );
    expect(opened.status).toBe(409);
    expect((opened.body["error"] as Record<string, unknown>)["code"]).toBe("selection_required");

    // 学生点了「接入此窗口」之后，配对切成有会话的那种，开练恢复。
    const attached = await modern.call(
      "POST",
      "/local-blender/v1/extension/attach",
      attachBody(test, QA, blankDocument, { confirm: true }),
    );
    expect(attached.status).toBe(200);
    modern.bearer = String(attached.body["accessToken"]);
    const retried = await test.browser.call(
      "POST",
      `/local-blender/v1/attempts/${attemptId}/commands`,
      { commandId: nextId(), type: "open_exercise" },
    );
    expect(retried.status).toBe(202);
  });

  it("启动写本机登记，退出只删自己写的那份", async () => {
    const test = await harness({ profile: "student" });
    const file = join(test.registryDir, "classroom.json");
    const raw = JSON.parse(await readFile(file, "utf8")) as Record<string, unknown>;
    expect(raw["profile"]).toBe("student");
    expect(raw["baseUrl"]).toBe(test.base);
    expect(raw["dataDir"]).toBe(test.dataDir);
    expect(raw["protocolVersion"]).toBe("0.2");
    expect(raw["pid"]).toBe(process.pid);

    await test.connector.close();
    expect(await stat(file).catch(() => null)).toBeNull();
  });
});

describe("本机登记文件 v0.2 第 9.1 节", () => {
  it("开发 profile 另开一份文件，不碰学生那份，也不删别人的", async () => {
    const dir = await mkdtemp(join(tmpdir(), "sketch-registry-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));
    const student = registryPath(dir, "student");
    expect(student.endsWith("classroom.json")).toBe(true);
    await writeFile(
      student,
      JSON.stringify({ profile: "student", baseUrl: "http://127.0.0.1:47821", pid: 1 }),
      "utf8",
    );

    const devFile = await writeRegistry(dir, {
      profile: "dev-qa",
      baseUrl: "http://127.0.0.1:47850",
      dataDir: "D:/qa/课堂数据",
      startedAt: "2026-11-19T08:20:00.000Z",
    });
    expect(devFile.endsWith("classroom-dev-qa.json")).toBe(true);
    const dev = JSON.parse(await readFile(devFile, "utf8")) as Record<string, unknown>;
    expect(dev["profile"]).toBe("dev-qa");
    expect(dev["baseUrl"]).toBe("http://127.0.0.1:47850");

    // 学生那份没被覆盖。
    const studentRaw = JSON.parse(await readFile(student, "utf8")) as Record<string, unknown>;
    expect(studentRaw["baseUrl"]).toBe("http://127.0.0.1:47821");

    // 只删自己写的：别人 pid 的那份留着。
    await removeOwnRegistry(dir, "dev-qa");
    expect(await stat(devFile).catch(() => null)).toBeNull();
    await removeOwnRegistry(dir, "student");
    expect(await stat(student).catch(() => null)).not.toBeNull();
  });
});

describe("状态写入失败后回滚", () => {
  it("失败的改动不留在内存，后续无关写入也不会把它带进磁盘", async () => {
    const dir = await mkdtemp(join(tmpdir(), "sketch-store-"));
    const store = await StateStore.open(dir);
    const file = join(dir, "state.json");
    await store.mutate((state) => {
      state.attempts["qa-prior"] = { attemptId: "qa-prior" } as never;
    });
    const lock = [
      "$ErrorActionPreference='Stop'",
      "$f=[IO.File]::Open($env:SKETCH_QA_LOCK,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)",
      "try { [Console]::WriteLine('LOCKED'); $null=[Console]::ReadLine() } finally { $f.Dispose() }",
    ].join("\n");
    const reader = spawn(
      "powershell.exe",
      ["-NoLogo", "-NoProfile", "-EncodedCommand", Buffer.from(lock, "utf16le").toString("base64")],
      {
        windowsHide: true,
        env: { ...process.env, SKETCH_QA_LOCK: file },
        stdio: ["pipe", "pipe", "pipe"],
      },
    );
    const exited = once(reader, "exit");
    const ready = await Promise.race([
      once(reader.stdout, "data").then(([text]) => String(text)),
      exited.then(() => {
        throw new Error("锁文件的进程提前退出了。");
      }),
    ]);
    expect(ready).toMatch(/LOCKED/);
    const commandId = "qa-retry-one-check";
    await expect(
      store.mutate((state) => {
        state.commands[commandId] = { commandId, state: "queued", type: "read_scene" } as never;
      }),
    ).rejects.toMatchObject({ code: "EPERM" });
    expect(store.read().commands[commandId]).toBeUndefined();
    const during = JSON.parse(await readFile(file, "utf8")) as {
      commands?: Record<string, unknown>;
    };
    expect(during.commands?.[commandId]).toBeUndefined();
    reader.stdin?.end("\n");
    await exited;
    await store.mutate((state) => {
      state.attempts["qa-unrelated"] = { attemptId: "qa-unrelated" } as never;
    });
    const afterUnrelated = JSON.parse(await readFile(file, "utf8")) as {
      commands?: Record<string, unknown>;
    };
    expect(afterUnrelated.commands?.[commandId]).toBeUndefined();
    await store.mutate((state) => {
      state.commands[commandId] = { commandId, state: "queued", type: "read_scene" } as never;
    });
    const retried = JSON.parse(await readFile(file, "utf8")) as {
      commands?: Record<string, unknown>;
    };
    expect(retried.commands?.[commandId]).toMatchObject({ commandId });
    await store.release();
    await rm(dir, { recursive: true, force: true });
  });
});

/**
 * 实机截图与视窗唤起（0.2.28）。
 *
 * 上一轮共测暴露两件事：检查回图是「场景相机渲染 + 灰度」，不是学生看到的画面；
 * 窗口的可见性没人负责上报。这里钉住三件事：回执带截图来源与状态、原图地址固定、
 * 取不到图时如实报出来而不是静默丢图。
 */
describe("实机截图 v0.2.28", () => {
  async function openWithModernWindow(test: Harness): Promise<{
    sessionId: string;
    attemptId: string;
    exercisePath: string;
  }> {
    // 复用 harness 的会话身份，只把插件版本抬到 0.2.28：检查要正式作品图那张租约。
    test.extension.identity = {
      session: "aaaa0000-0000-4000-8000-00000000000a",
      addonVersion: "0.2.28",
    };
    await test.browser.bootstrap();
    const pairing = await test.browser.call("POST", "/local-blender/v1/pairing-codes", {});
    expect(pairing.status).toBe(200);
    const paired = await test.extension.call("POST", "/local-blender/v1/extension/pair", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      code: String(pairing.body["code"]),
      blenderVersion: "4.5.16",
      addonVersion: "0.2.28",
      hostPid: 4242,
    });
    expect(paired.status).toBe(200);
    test.extension.bearer = String(paired.body["accessToken"]);

    const created = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
    });
    expect(created.status).toBe(200);
    const attemptId = String(created.body["attemptId"]);
    const sessionId = String(created.body["sessionId"]);

    const heartbeat = await test.extension.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      document: { path: null, template: null },
    });
    expect(heartbeat.status).toBe(200);

    await test.browser.call("POST", `/local-blender/v1/attempts/${attemptId}/commands`, {
      commandId: nextId(),
      type: "open_exercise",
    });
    await settle();
    const polled = await test.extension.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      document: { path: null, template: null },
    });
    const command = polled.body["command"] as Record<string, unknown>;
    const exercisePath = String(command["exercisePath"]);
    const receipt = await test.extension.call("POST", "/local-blender/v1/extension/receipts", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      attemptId,
      sessionId,
      templateId: "light",
      templateVersion: 1,
      commandId: String(command["commandId"]),
      leaseId: String(command["leaseId"]),
      type: "open_exercise",
      document: { path: exercisePath, template: { templateId: "light", templateVersion: 1 } },
      outcome: "succeeded",
      result: { snapshot: snapshotFor(sessionId, attemptId) },
    });
    expect(receipt.status).toBe(200);
    return { sessionId, attemptId, exercisePath };
  }

  it("检查回执带截图来源与状态，正式渲染不会顶替实机原图", async () => {
    const test = await harness();
    const { sessionId, attemptId, exercisePath } = await openWithModernWindow(test);
    const document = { path: exercisePath, template: { templateId: "light", templateVersion: 1 } };

    await test.browser.call("POST", `/local-blender/v1/attempts/${attemptId}/commands`, {
      commandId: nextId(),
      type: "read_scene",
    });
    const polled = await test.extension.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      document,
    });
    const command = polled.body["command"] as Record<string, unknown>;
    // 检查仍然同时要正式作品图（作业归档用），这张不参与「我的画面」。
    expect(typeof command["renderPath"]).toBe("string");
    const framePath = String(command["framePath"]);
    const renderPath = String(command["renderPath"]);
    const shot = grayPng(1280, 720);
    await mkdir(join(test.dataDir, "frames", attemptId), { recursive: true });
    await writeFile(framePath, shot);

    const receipt = await test.extension.call("POST", "/local-blender/v1/extension/receipts", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      attemptId,
      sessionId,
      templateId: "light",
      templateVersion: 1,
      commandId: String(command["commandId"]),
      leaseId: String(command["leaseId"]),
      type: "read_scene",
      document,
      outcome: "succeeded",
      result: {
        snapshot: snapshotFor(sessionId, attemptId),
        renderState: "rendering",
        frame: {
          path: framePath,
          width: 1280,
          height: 720,
          bytes: shot.length,
          captureMs: 42,
          source: "viewport_area",
          status: "ok",
          viewport: { x: 320, y: 96, width: 1280, height: 720 },
        },
        frameState: { status: "ok", reason: null, source: "viewport_area" },
      },
    });
    expect(receipt.status).toBe(200);

    // 检查回执当场就能拿到「这一刻的原图」，不用再等一次轮询。
    const ack = await test.browser.call(
      "GET",
      `/local-blender/v1/attempts/${attemptId}/commands/${String(command["commandId"])}`,
    );
    const result = ack.body["result"] as Record<string, unknown>;
    const frame = result["frame"] as Record<string, unknown>;
    expect(frame["source"]).toBe("viewport_area");
    expect(frame["status"]).toBe("ok");
    expect(String(frame["frameUrl"]).endsWith("?image=frame")).toBe(true);
    expect(frame["url"]).toBe(frame["frameUrl"]);
    expect(result["frameState"]).toMatchObject({ status: "ok", source: "viewport_area" });

    const homeworkId = nextId();
    const saved = await test.browser.call("POST", `/local-blender/v1/attempts/${attemptId}/homework`, {
      homeworkId,
      commandId: command["commandId"],
      lessonId: "light-01-shadow-tile",
      score: 1,
      passed: true,
    });
    expect(saved.status).toBe(201);
    expect(saved.body["imageState"]).toBe("ready");

    // 正式渲染就绪后，普通地址给作品图，`?image=frame` 仍给实机原图。
    await mkdir(join(test.dataDir, "renders", attemptId), { recursive: true });
    const render = grayPng(1200, 900);
    await writeFile(renderPath, render);
    const url = `/local-blender/v1/attempts/${attemptId}/frames/${String(command["commandId"])}.png`;
    const pick = async (query: string) => {
      const response = await fetch(`${test.base}${url}${query}`, {
        headers: { cookie: test.browser.cookie ?? "" },
      });
      expect(response.status).toBe(200);
      return Buffer.from(await response.arrayBuffer());
    };
    expect((await pick("")).equals(render)).toBe(true);
    expect((await pick("?image=frame")).equals(shot)).toBe(true);

    const homework = await test.browser.call("GET", `/local-blender/v1/homework/${homeworkId}`);
    const image = homework.body["image"] as Record<string, unknown>;
    expect(homework.body["frameUrl"]).toBe(image["url"]);
    expect(image).toMatchObject({ width: 1280, height: 720 });
    const archivedImage = await fetch(test.base + String(image["url"]), {
      headers: { cookie: test.browser.cookie ?? "" },
    });
    expect(Buffer.from(await archivedImage.arrayBuffer()).equals(shot)).toBe(true);
  });

  it("截图取不到时如实回 unavailable 并记一条问题，不假装有图", async () => {
    const test = await harness();
    const { sessionId, attemptId, exercisePath } = await openWithModernWindow(test);
    const document = { path: exercisePath, template: { templateId: "light", templateVersion: 1 } };

    await test.browser.call("POST", `/local-blender/v1/attempts/${attemptId}/commands`, {
      commandId: nextId(),
      type: "read_scene",
    });
    const polled = await test.extension.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      document,
    });
    const command = polled.body["command"] as Record<string, unknown>;

    const receipt = await test.extension.call("POST", "/local-blender/v1/extension/receipts", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      attemptId,
      sessionId,
      templateId: "light",
      templateVersion: 1,
      commandId: String(command["commandId"]),
      leaseId: String(command["leaseId"]),
      type: "read_scene",
      document,
      outcome: "succeeded",
      result: {
        snapshot: snapshotFor(sessionId, attemptId),
        renderState: "preview",
        frameState: { status: "unavailable", reason: "headless_no_window" },
      },
    });
    // 判分照常收下，只是这张图没有。
    expect(receipt.status).toBe(200);
    const ack = await test.browser.call(
      "GET",
      `/local-blender/v1/attempts/${attemptId}/commands/${String(command["commandId"])}`,
    );
    expect((ack.body["result"] as Record<string, unknown>)["frameState"]).toMatchObject({
      status: "unavailable",
      reason: "headless_no_window",
    });

    const attempt = await test.browser.call("GET", `/local-blender/v1/attempts/${attemptId}`);
    expect(attempt.body["problem"]).toMatchObject({ code: "frame_unavailable" });
    expect(String((attempt.body["problem"] as Record<string, unknown>)["message"])).toContain(
      "实机画面",
    );

    // 这张「回图」如实标成没有：不给地址、不报假尺寸，网页据此显示「重拍」。
    const frames = await test.browser.call("GET", `/local-blender/v1/attempts/${attemptId}/frames`);
    const listed = frames.body["frames"] as Record<string, unknown>[];
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ available: false, status: "unavailable", bytes: 0 });
    expect(listed[0]?.["frameUrl"]).toBeUndefined();
    const missing = await fetch(
      `${test.base}/local-blender/v1/attempts/${attemptId}/frames/${String(command["commandId"])}.png?image=frame`,
      { headers: { cookie: test.browser.cookie ?? "" } },
    );
    expect(missing.status).toBe(404);
    const renderPath = String(command["renderPath"]);
    await mkdir(join(test.dataDir, "renders", attemptId), { recursive: true });
    await writeFile(renderPath, grayPng(1200, 900));
    const saved = await test.browser.call("POST", `/local-blender/v1/attempts/${attemptId}/homework`, {
      homeworkId: nextId(),
      commandId: command["commandId"],
      lessonId: "light-01-shadow-tile",
      score: 1,
      passed: true,
    });
    expect(saved.status).toBe(201);
    expect(saved.body).toMatchObject({ available: false, imageState: "missing", image: null });
  });
});
