import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { registryPath, removeOwnRegistry, writeRegistry } from "./registry.ts";
import { StateStore } from "./store.ts";
import {
  PAIRED_SESSION,
  pairTestWindow,
  extensionOf,
  archiveHomework,
  pollCommand,
  exerciseDocument,
  expectErrorCode,
  successfulReceipt,
  expectStatus,
  createAttempt,
  getStatus,
  pairExtension,
  pollExtension,
  postReceipt,
  queueCommand,
  blankDocument,
  type Harness,
  HttpClient,
  windowClient,
  cleanups,
  grayPng,
  harness,
  nextId,
  openConnectedExercise,
  openExercise,
  snapshotFor,
  writeFrame,
} from "./connector.test-helpers.ts";
describe("会话归属与重配 v0.2 第 8 节", () => {
  const OTHER_SESSION = "bbbb0000-0000-4000-8000-00000000000b";

  function sibling(test: Harness, session: string, addonVersion = "0.2.4"): HttpClient {
    const client = windowClient(test, session, addonVersion);
    client.bearer = test.extension.bearer;
    return client;
  }

  it("两扇窗口同时在线时，指令只发给配对的目标窗口", async () => {
    const test = await harness();
    const { sessionId, attemptId, exercisePath } = await openConnectedExercise(test);
    const document = exerciseDocument(exercisePath, false);
    const other = sibling(test, OTHER_SESSION);

    await expectStatus(queueCommand(test.browser, attemptId, nextId(), "read_scene"), 202);

    // 非目标窗口先来：什么也拿不到，还被告知已被接管。
    const stolen = await expectStatus(pollExtension(other, "0.2", test.instanceId, document), 200);
    expect(stolen.body["command"]).toBeNull();
    expect(stolen.body["superseded"]).toBe(true);

    // 目标窗口来取：指令在。
    const taken = await pollExtension(test.extension, "0.2", test.instanceId, document);
    expect((taken.body["command"] as Record<string, unknown>)["type"]).toBe("read_scene");

    const status = await getStatus(test.browser);
    const extension = extensionOf(status);
    expect(extension).toMatchObject({
      target: { sessionId: PAIRED_SESSION },
      conflict: { activeSessions: 2 },
    });
    expect(status.body["commands"]).toContain("capture_view");

    // 回执同样只认目标窗口。
    const command = taken.body["command"] as Record<string, unknown>;
    const fromOther = await expectStatus(
      postReceipt(other, "0.2", test.instanceId, sessionId, attemptId, {
        commandId: String(command["commandId"]),
        leaseId: String(command["leaseId"]),
        type: "read_scene",
        document,
        outcome: "succeeded",
        result: { snapshot: snapshotFor(sessionId, attemptId) },
      }),
      409,
    );
    expectErrorCode(fromOther, "session_not_target");
  });

  it("非目标窗口的心跳不会把目标点亮成在线", async () => {
    const test = await harness();
    const { attemptId, exercisePath } = await openConnectedExercise(test);
    const document = exerciseDocument(exercisePath, false);
    const other = sibling(test, OTHER_SESSION);

    // 目标不再轮询，另一扇窗口一直轮询。
    test.clock.advance(9_000);
    const polled = await pollExtension(other, "0.2", test.instanceId, document);
    expect(polled.body["superseded"]).toBe(true);

    const status = await getStatus(test.browser);
    const extension = extensionOf(status);
    expect(extension).toMatchObject({ state: "offline", target: { online: false } });

    // 目标掉线后再排指令会被挡住：要么「练习未连接」，要么「目标不在线」，
    // 都不会悄悄发给另一扇窗口。
    const queued = await expectStatus(
      queueCommand(test.browser, attemptId, nextId(), "read_scene"),
      409,
    );
    expect(["target_offline", "attempt_not_connected"]).toContain(
      (queued.body["error"] as Record<string, unknown>)["code"],
    );
  });

  it("在线发起重配：旧凭据立刻失效、旧指令作废，新窗口接管", async () => {
    const test = await harness();
    const { attemptId, exercisePath } = await openConnectedExercise(test);
    const document = exerciseDocument(exercisePath, false);
    const oldToken = test.extension.bearer as string;

    // 先排一条指令，重配时应当作废。
    const queued = await expectStatus(
      queueCommand(test.browser, attemptId, nextId(), "read_scene"),
      202,
    );

    const code = await expectStatus(test.browser.post("/pairing-codes", {}), 200);
    expect(code.body["rotated"]).toBe(true);

    // 旧凭据当场失效。
    await expectStatus(pollExtension(test.extension, "0.2", test.instanceId, document), 401);

    // 旧排队指令已作废，不会在新窗口里自动执行。
    const failed = await test.browser.get(
      `/attempts/${attemptId}/commands/${String((queued.body as Record<string, unknown>)["commandId"])}`,
    );
    expectErrorCode(failed, "execution_unknown");

    // 新窗口兑换短码，成为新的目标。
    const other = sibling(test, OTHER_SESSION);
    const paired = await expectStatus(
      pairExtension(other, "0.2", test.instanceId, String(code.body["code"])),
      200,
    );
    other.bearer = String(paired.body["accessToken"]);

    const polled = await pollExtension(other, "0.2", test.instanceId, document);
    expect(polled.body["superseded"]).toBe(false);

    expect(extensionOf(await getStatus(test.browser))).toMatchObject({
      target: { sessionId: OTHER_SESSION },
    });

    // 旧窗口拿着旧令牌再来也不收。
    await expectStatus(
      fetch(`${test.base}/local-blender/v1/extension/poll`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${oldToken}`,
        },
        body: JSON.stringify({
          protocolVersion: "0.2",
          instanceId: test.instanceId,
          extensionSession: PAIRED_SESSION,
          addonVersion: "0.2.4",
          document,
        }),
      }),
      401,
    );
  });

  it.each([
    { name: "插件版本过低", legacy: false },
    { name: "旧插件没有会话身份", legacy: true },
  ])("拒绝拍一张并提示升级：$name", async ({ legacy }) => {
    const test = await harness();
    if (legacy) test.extension.identity = null;
    const { attemptId, exercisePath } = await openConnectedExercise(test);
    if (legacy) {
      expect(extensionOf(await getStatus(test.browser))).toMatchObject({
        legacy: true,
        state: "online",
        target: { captureView: false },
      });
      await expectStatus(queueCommand(test.browser, attemptId, nextId(), "read_scene"), 202);
    } else {
      test.extension.identity = { session: PAIRED_SESSION, addonVersion: "0.2.1" };
      await pollExtension(
        test.extension,
        "0.2",
        test.instanceId,
        exerciseDocument(exercisePath, false),
      );
    }
    const capture = await expectStatus(
      queueCommand(test.browser, attemptId, nextId(), "capture_view"),
      409,
    );
    expectErrorCode(capture, "extension_outdated");
    if (legacy) {
      expect(String((capture.body["error"] as Record<string, unknown>)["message"])).toContain(
        "0.2.4",
      );
    } else {
      expect(extensionOf(await getStatus(test.browser))).toMatchObject({
        target: { addonVersion: "0.2.1", captureView: false },
      });
    }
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
    const savedCommand = async () => {
      const state = JSON.parse(await readFile(file, "utf8")) as {
        commands?: Record<string, unknown>;
      };
      return state.commands?.[commandId];
    };
    expect(await savedCommand()).toBeUndefined();
    reader.stdin?.end("\n");
    await exited;
    await store.mutate((state) => {
      state.attempts["qa-unrelated"] = { attemptId: "qa-unrelated" } as never;
    });
    expect(await savedCommand()).toBeUndefined();
    await store.mutate((state) => {
      state.commands[commandId] = { commandId, state: "queued", type: "read_scene" } as never;
    });
    expect(await savedCommand()).toMatchObject({ commandId });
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
  async function openWithModernWindow(test: Harness) {
    // 复用 harness 的会话身份，只把插件版本抬到 0.2.28：检查要正式作品图那张租约。
    test.extension.identity = { session: PAIRED_SESSION, addonVersion: "0.2.28" };
    await test.browser.bootstrap();
    await pairTestWindow(test, "0.2", { addonVersion: "0.2.28", hostPid: 4242 });

    const created = await expectStatus(createAttempt(test.browser), 200);
    const attemptId = String(created.body["attemptId"]);
    const sessionId = String(created.body["sessionId"]);

    await expectStatus(pollExtension(test.extension, "0.2", test.instanceId, blankDocument), 200);

    const { exercisePath } = await openExercise(test, "0.2", sessionId, attemptId, {
      protectsPersonalWork: false,
    });
    return { sessionId, attemptId, exercisePath };
  }

  async function checkInModernWindow() {
    const test = await harness();
    const { sessionId, attemptId, exercisePath } = await openWithModernWindow(test);
    const document = exerciseDocument(exercisePath, false);

    await queueCommand(test.browser, attemptId, nextId(), "read_scene");
    const command = await pollCommand(test, "0.2", document);
    const frames = `/attempts/${attemptId}/frames`;
    const readAck = () =>
      test.browser.get(`/attempts/${attemptId}/commands/${String(command["commandId"])}`);
    const imageUrl = `/local-blender/v1${frames}/${String(command["commandId"])}.png`;
    const fetchImage = (path: string) =>
      fetch(test.base + path, {
        headers: { cookie: test.browser.cookie ?? "" },
      });
    const archive = (homeworkId: string) =>
      expectStatus(
        archiveHomework(test, attemptId, {
          homeworkId,
          commandId: command["commandId"],
          lessonId: "light-01-shadow-tile",
          score: 1,
          passed: true,
        }),
        201,
      );
    const writeRender = async () => {
      await mkdir(join(test.dataDir, "student-cache", "renders", attemptId), { recursive: true });
      const render = grayPng(1200, 900);
      await writeFile(String(command["renderPath"]), render);
      return render;
    };
    const receipt = (result: Record<string, unknown>) =>
      expectStatus(
        successfulReceipt(test, "0.2", { sessionId, attemptId }, command, "read_scene", document, {
          snapshot: snapshotFor(sessionId, attemptId),
          ...result,
        }),
        200,
      );
    return {
      test,
      attemptId,
      command,
      readAck,
      frames,
      imageUrl,
      fetchImage,
      archive,
      writeRender,
      receipt,
    };
  }

  it("检查回执带截图来源与状态，正式渲染不会顶替实机原图", async () => {
    const { test, command, readAck, imageUrl, fetchImage, archive, writeRender, receipt } =
      await checkInModernWindow();
    // 检查仍然同时要正式作品图（作业归档用），这张不参与「我的画面」。
    expect(typeof command["renderPath"]).toBe("string");
    const { path: framePath, png: shot } = await writeFrame(command, 1280, 720);

    await receipt({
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
    });

    // 检查回执当场就能拿到「这一刻的原图」，不用再等一次轮询。
    const ack = await readAck();
    const result = ack.body["result"] as Record<string, unknown>;
    const frame = result["frame"] as Record<string, unknown>;
    expect(frame["source"]).toBe("viewport_area");
    expect(frame["status"]).toBe("ok");
    expect(String(frame["frameUrl"]).endsWith("?image=frame")).toBe(true);
    expect(frame["url"]).toBe(frame["frameUrl"]);
    expect(result["frameState"]).toMatchObject({ status: "ok", source: "viewport_area" });

    const homeworkId = nextId();
    expect((await archive(homeworkId)).body["imageState"]).toBe("ready");

    // 正式渲染就绪后，普通地址给作品图，`?image=frame` 仍给实机原图。
    const render = await writeRender();
    for (const [suffix, expected] of [
      ["", render],
      ["?image=frame", shot],
    ] as const) {
      const response = await expectStatus(fetchImage(imageUrl + suffix), 200);
      expect(Buffer.from(await response.arrayBuffer()).equals(expected)).toBe(true);
    }

    const homework = await test.browser.get(`/homework/${homeworkId}`);
    const image = homework.body["image"] as Record<string, unknown>;
    expect(homework.body["frameUrl"]).toBe(image["url"]);
    expect(image).toMatchObject({ width: 1280, height: 720 });
    const archivedImage = await fetchImage(String(image["url"]));
    expect(Buffer.from(await archivedImage.arrayBuffer()).equals(shot)).toBe(true);
  });

  it("截图取不到时如实回 unavailable 并记一条问题，不假装有图", async () => {
    const {
      test,
      attemptId,
      readAck,
      frames,
      imageUrl,
      fetchImage,
      archive,
      writeRender,
      receipt,
    } = await checkInModernWindow();
    // 判分照常收下，只是这张图没有。
    await receipt({
      renderState: "preview",
      frameState: { status: "unavailable", reason: "headless_no_window" },
    });
    const ack = await readAck();
    expect((ack.body["result"] as Record<string, unknown>)["frameState"]).toMatchObject({
      status: "unavailable",
      reason: "headless_no_window",
    });

    const attempt = await test.browser.get(`/attempts/${attemptId}`);
    expect(attempt.body["problem"]).toMatchObject({ code: "frame_unavailable" });
    expect(String((attempt.body["problem"] as Record<string, unknown>)["message"])).toContain(
      "实机画面",
    );

    // 这张「回图」如实标成没有：不给地址、不报假尺寸，网页据此显示「重拍」。
    const listed = (await test.browser.get(frames)).body["frames"] as Record<string, unknown>[];
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ available: false, status: "unavailable", bytes: 0 });
    expect(listed[0]?.["frameUrl"]).toBeUndefined();
    await expectStatus(fetchImage(imageUrl + "?image=frame"), 404);
    await writeRender();
    const saved = await archive(nextId());
    expect(saved.body).toMatchObject({ available: false, imageState: "missing", image: null });
  });
});
