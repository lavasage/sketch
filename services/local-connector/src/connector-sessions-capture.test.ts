import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Connector } from "./connector.ts";
import { registryPath, removeOwnRegistry, writeRegistry } from "./registry.ts";
import { StateStore } from "./store.ts";
import { type Harness, HttpClient, cleanups, grayPng, harness, nextId, openConnectedExercise, settle, snapshotFor } from "./connector.test-helpers.ts";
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
    await mkdir(join(test.dataDir, "student-cache", "frames", attemptId), { recursive: true });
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
    await mkdir(join(test.dataDir, "student-cache", "renders", attemptId), { recursive: true });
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
    await mkdir(join(test.dataDir, "student-cache", "renders", attemptId), { recursive: true });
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
