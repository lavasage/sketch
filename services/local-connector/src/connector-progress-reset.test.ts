import { once } from "node:events";
import { request as httpRequest } from "node:http";
import { mkdir, readdir, readFile, rmdir, stat, writeFile } from "node:fs/promises";
import { dirname, join, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { Connector } from "./connector.ts";
import {
  cleanups,
  exerciseDocument,
  grayPng,
  harness,
  HttpClient,
  nextId,
  openConnectedExercise,
  snapshotFor,
  verificationPort,
} from "./connector.test-helpers.ts";

describe("学生缓存隔离与清空进度（REQ-012）", () => {
  it("练习副本、检查画面、作业图与提交文件都落在 student-cache/ 下", async () => {
    const test = await harness({ withCourseTemplate: true });
    test.extension.identity = {
      session: "aaaa0000-0000-4000-8000-000000000011",
      addonVersion: "0.2.11",
    };

    const opened = await openConnectedExercise(test, { lessonId: "light-01-shadow-tile" });
    const cacheRoot = join(test.dataDir, "student-cache");

    expect(opened.exercisePath).toBe(
      join(cacheRoot, "attempts", opened.attemptId, "exercise.blend"),
    );
    expect((await stat(opened.exercisePath)).isFile()).toBe(true);

    // 发起检查，拿到 framePath 与 renderPath
    const checkId = nextId();
    const queued = await test.browser.call(
      "POST",
      `/local-blender/v1/attempts/${opened.attemptId}/commands`,
      { commandId: checkId, type: "read_scene" },
    );
    expect(queued.status).toBe(202);

    const polled = await test.extension.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      document: exerciseDocument(opened.exercisePath),
    });
    expect(polled.status).toBe(200);
    const command = polled.body["command"] as Record<string, unknown>;
    const frameFile = String(command["framePath"]);
    const renderFile = String(command["renderPath"]);
    expect(frameFile).toBe(join(cacheRoot, "frames", opened.attemptId, `${checkId}.png`));
    expect(renderFile).toBe(join(cacheRoot, "renders", opened.attemptId, `${checkId}.png`));

    const png = grayPng(640, 360);
    await mkdir(dirname(frameFile), { recursive: true });
    await writeFile(frameFile, png);
    const receipt = await test.extension.call("POST", "/local-blender/v1/extension/receipts", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      sessionId: opened.sessionId,
      attemptId: opened.attemptId,
      templateId: "light",
      templateVersion: 1,
      commandId: checkId,
      leaseId: String(command["leaseId"]),
      type: "read_scene",
      document: exerciseDocument(opened.exercisePath),
      outcome: "succeeded",
      result: {
        snapshot: snapshotFor(opened.sessionId, opened.attemptId, -2.5),
        frame: { path: frameFile, width: 640, height: 360, bytes: png.length, captureMs: 42 },
      },
    });
    expect(receipt.status).toBe(200);

    // 归档作业，验证作业图落在 student-cache/homework/
    const homeworkId = nextId();
    const archived = await test.browser.call(
      "POST",
      `/local-blender/v1/attempts/${opened.attemptId}/homework`,
      {
        homeworkId,
        lessonId: "light-01-shadow-tile",
        commandId: checkId,
        score: 0.96,
        passed: true,
      },
    );
    expect(archived.status).toBe(201);
    const hwFile = join(cacheRoot, "homework", opened.attemptId, `${homeworkId}.png`);
    expect((await stat(hwFile)).isFile()).toBe(true);

    // 提交练习，验证提交制品落在 student-cache/submissions/
    const submitCmdId = nextId();
    const subQueued = await test.browser.call(
      "POST",
      `/local-blender/v1/attempts/${opened.attemptId}/submissions`,
      { commandId: submitCmdId, explanation: "主光在左上方，投影落在右下方。" },
    );
    expect(subQueued.status).toBe(202);

    const subPolled = await test.extension.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      document: exerciseDocument(opened.exercisePath),
    });
    const subCommand = subPolled.body["command"] as Record<string, unknown>;
    const artifactPath = String(subCommand["artifactPath"]);
    expect(artifactPath.startsWith(join(cacheRoot, "submissions") + sep)).toBe(true);

    await writeFile(artifactPath, Buffer.from("BLENDER-submission-bytes"));
    const subReceipt = await test.extension.call("POST", "/local-blender/v1/extension/receipts", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      sessionId: opened.sessionId,
      attemptId: opened.attemptId,
      templateId: "light",
      templateVersion: 1,
      commandId: submitCmdId,
      leaseId: String(subCommand["leaseId"]),
      type: "save_submission",
      document: exerciseDocument(opened.exercisePath),
      outcome: "succeeded",
      result: { snapshot: snapshotFor(opened.sessionId, opened.attemptId, -2.5) },
    });
    expect(subReceipt.status).toBe(200);
    expect((await stat(artifactPath)).isFile()).toBe(true);
  });

  it("POST /progress/reset 清空全部学习进度与缓存文件，同时保留 Blender 路径、配对与会话", async () => {
    const test = await harness({ withCourseTemplate: true });
    test.extension.identity = {
      session: "aaaa0000-0000-4000-8000-000000000022",
      addonVersion: "0.2.11",
    };

    const opened = await openConnectedExercise(test, { lessonId: "light-01-shadow-tile" });
    const cacheRoot = join(test.dataDir, "student-cache");

    // 1. 检查 + 落盘视口图
    const checkId = nextId();
    await test.browser.call("POST", `/local-blender/v1/attempts/${opened.attemptId}/commands`, {
      commandId: checkId,
      type: "read_scene",
    });
    const polled = await test.extension.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      document: exerciseDocument(opened.exercisePath),
    });
    const command = polled.body["command"] as Record<string, unknown>;
    const frameFile = String(command["framePath"]);
    const png = grayPng(640, 360);
    await mkdir(dirname(frameFile), { recursive: true });
    await writeFile(frameFile, png);
    const checkReceipt = await test.extension.call("POST", "/local-blender/v1/extension/receipts", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      sessionId: opened.sessionId,
      attemptId: opened.attemptId,
      templateId: "light",
      templateVersion: 1,
      commandId: checkId,
      leaseId: String(command["leaseId"]),
      type: "read_scene",
      document: exerciseDocument(opened.exercisePath),
      outcome: "succeeded",
      result: {
        snapshot: snapshotFor(opened.sessionId, opened.attemptId, -2.5),
        frame: { path: frameFile, width: 640, height: 360, bytes: png.length, captureMs: 30 },
      },
    });
    expect(checkReceipt.status).toBe(200);

    // 2. 归档作业
    const homeworkId = nextId();
    const archived = await test.browser.call(
      "POST",
      `/local-blender/v1/attempts/${opened.attemptId}/homework`,
      {
        homeworkId,
        lessonId: "light-01-shadow-tile",
        commandId: checkId,
        score: 0.92,
        passed: true,
      },
    );
    expect(archived.status).toBe(201);

    // 3. 记录作答
    const answered = await test.browser.call("POST", "/local-blender/v1/answers", {
      questionId: "light:look",
      choice: 1,
      answer: 1,
    });
    expect(answered.status).toBe(200);

    // 4. 记录提交
    const submitCmdId = nextId();
    await test.browser.call("POST", `/local-blender/v1/attempts/${opened.attemptId}/submissions`, {
      commandId: submitCmdId,
      explanation: "光源偏左，阴影偏右。",
    });
    const subPolled = await test.extension.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      document: exerciseDocument(opened.exercisePath),
    });
    const subCmd = subPolled.body["command"] as Record<string, unknown>;
    const artifactPath = String(subCmd["artifactPath"]);
    await writeFile(artifactPath, Buffer.from("BLENDER-sub-data"));
    await test.extension.call("POST", "/local-blender/v1/extension/receipts", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      sessionId: opened.sessionId,
      attemptId: opened.attemptId,
      templateId: "light",
      templateVersion: 1,
      commandId: submitCmdId,
      leaseId: String(subCmd["leaseId"]),
      type: "save_submission",
      document: exerciseDocument(opened.exercisePath),
      outcome: "succeeded",
      result: { snapshot: snapshotFor(opened.sessionId, opened.attemptId, -2.5) },
    });

    // 5. 额外放置旧版遗留缓存目录，确认 reset 一并清理
    const legacyDir = join(test.dataDir, "frames", "legacy-attempt");
    await mkdir(legacyDir, { recursive: true });
    await writeFile(join(legacyDir, "old.png"), grayPng(32, 32));
    const exported = join(test.dataDir, "自行另存的作品.blend");
    await writeFile(exported, "EXPORTED-BLEND");

    // 6. 执行清空进度
    const reset = await test.browser.call("POST", "/local-blender/v1/progress/reset", {});
    expect(reset.status).toBe(200);
    expect(reset.body).toEqual({
      ok: true,
      cacheDir: cacheRoot,
      cleared: {
        attempts: 1,
        homework: 1,
        answers: 1,
        submissions: 1,
      },
    });

    // 7. 磁盘验证：student-cache 存在且为空，遗留目录已删除
    expect(await readdir(cacheRoot)).toEqual([]);
    await expect(stat(join(test.dataDir, "frames"))).rejects.toThrow();
    expect(await readFile(exported, "utf8")).toBe("EXPORTED-BLEND");

    // 8. state.json 验证：学习数据清空，Blender 配置、配对与会话完好保留
    const state = JSON.parse(await readFile(join(test.dataDir, "state.json"), "utf8")) as Record<
      string,
      unknown
    >;
    expect(state["attempts"]).toEqual({});
    expect(state["attemptBySlot"]).toEqual({});
    expect(state["commands"]).toEqual({});
    expect(state["submissions"]).toEqual({});
    expect(state["homework"]).toEqual({});
    expect(state["answers"]).toEqual({});
    expect(state["reflectionHistory"]).toEqual({});
    expect(state["quarantined"]).toEqual([]);
    expect(state["requestIds"]).toEqual({});

    expect(state["blenderPath"]).toBe(test.blenderPath);
    expect(state["blenderVersion"]).toBe("4.5.16");
    expect(state["pairing"]).not.toBeNull();
    expect(Object.keys(state["sessions"] as Record<string, unknown>).length).toBeGreaterThan(0);

    // 9. API 验证：会话仍有效、配对仍在线、扩展轮询仍可用、作业/作答/提交皆为空
    const status = await test.browser.call("GET", "/local-blender/v1/status");
    expect(status.status).toBe(200);
    expect((status.body["blender"] as Record<string, unknown>)["state"]).not.toBe("unconfigured");
    expect((status.body["extension"] as Record<string, unknown>)["state"]).toBe("online");
    expect(status.body["attempt"]).toBeNull();

    const hwList = await test.browser.call(
      "GET",
      "/local-blender/v1/homework?lessonId=light-01-shadow-tile",
    );
    expect(hwList.status).toBe(200);
    expect(hwList.body["homework"]).toEqual([]);

    const ansList = await test.browser.call("GET", "/local-blender/v1/answers");
    expect(ansList.status).toBe(200);
    expect(ansList.body["answers"]).toEqual([]);

    const subList = await test.browser.call("GET", "/local-blender/v1/submissions");
    expect(subList.status).toBe(200);
    expect(subList.body["submissions"]).toEqual([]);

    const pollAfterReset = await test.extension.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      document: { path: null, template: null },
    });
    expect(pollAfterReset.status).toBe(200);
    expect(pollAfterReset.body["command"]).toBeNull();
  });

  it("连接器重启后仍能确认已执行的重置，重试不会删除重新开始的作答", async () => {
    const test = await harness();
    await test.browser.bootstrap();
    const route = "/local-blender/v1/progress/reset";
    const body = { requestId: nextId() };
    expect(
      (
        await test.browser.call("POST", "/local-blender/v1/answers", {
          questionId: "light:look",
          choice: 1,
          answer: 1,
        })
      ).status,
    ).toBe(200);
    const original = await test.browser.call("POST", route, body);
    expect(original.status).toBe(200);
    expect(original.body["cleared"]).toMatchObject({ answers: 1 });
    await test.connector.close();

    const reopened = await Connector.open({
      dataDir: test.dataDir,
      webRoot: test.webRoot,
      templatesDir: test.templatesDir,
      viewportHostPath: null,
    });
    const port = await reopened.listen(verificationPort);
    cleanups.push(() => reopened.close());
    const browser = new HttpClient(`http://127.0.0.1:${port}`);
    await browser.bootstrap();
    expect(
      (
        await browser.call("POST", "/local-blender/v1/answers", {
          questionId: "light:look",
          choice: 2,
          answer: 2,
        })
      ).status,
    ).toBe(200);
    const retry = await browser.call("POST", route, body);
    expect(retry.body).toEqual(original.body);
    const saved = await browser.call("GET", "/local-blender/v1/answers");
    expect(saved.body["answers"]).toEqual([
      expect.objectContaining({ questionId: "light:look", choice: 2 }),
    ]);
  });

  it("重置未写入磁盘时保留课堂记录和文件，并允许再次重置", async () => {
    const test = await harness();
    await test.browser.bootstrap();
    expect(
      (
        await test.browser.call("POST", "/local-blender/v1/answers", {
          questionId: "light:look",
          choice: 1,
          answer: 1,
        })
      ).status,
    ).toBe(200);
    const cache = join(test.dataDir, "student-cache", "homework");
    await mkdir(cache, { recursive: true });
    const image = join(cache, "existing.png");
    await writeFile(image, grayPng(32, 32));
    const temp = join(test.dataDir, "state.json.tmp");
    await mkdir(temp);
    const route = "/local-blender/v1/progress/reset";
    const body = { requestId: nextId() };
    try {
      expect((await test.browser.call("POST", route, body)).status).toBe(500);
      expect((await stat(image)).isFile()).toBe(true);
    } finally {
      await rmdir(temp);
    }
    const saved = await test.browser.call("GET", "/local-blender/v1/answers");
    expect(saved.body["answers"]).toHaveLength(1);
    expect((await test.browser.call("POST", route, body)).body["cleared"]).toMatchObject({
      answers: 1,
    });
  });

  it("重置前已到达的旧作答不会在清空后重新出现", async () => {
    const test = await harness();
    await test.browser.bootstrap();
    const body = JSON.stringify({ questionId: "light:look", choice: 1, answer: 1 });
    const delayed = httpRequest(`${test.base}/local-blender/v1/answers`, {
      method: "POST",
      headers: {
        cookie: test.browser.cookie ?? "",
        origin: test.base,
        "content-type": "application/json",
        "content-length": Buffer.byteLength(body),
        expect: "100-continue",
      },
    });
    const response = once(delayed, "response");
    const continued = once(delayed, "continue");
    delayed.flushHeaders();
    await continued;

    try {
      const reset = await test.browser.call("POST", "/local-blender/v1/progress/reset", {
        requestId: nextId(),
      });
      expect(reset.status).toBe(200);
    } finally {
      delayed.end(body);
    }
    const [reply] = await response;
    reply.resume();
    expect(reply.statusCode).toBe(409);
    const answers = await test.browser.call("GET", "/local-blender/v1/answers");
    expect(answers.body["answers"]).toEqual([]);
  });

  it("POST /progress/reset 要求合法浏览器会话与同源校验", async () => {
    const test = await harness();

    // 未建立会话 -> 401
    const unauthed = await test.browser.call("POST", "/local-blender/v1/progress/reset", {});
    expect(unauthed.status).toBe(401);

    // 建立会话后，错误 Origin -> 403
    await test.browser.bootstrap();
    const badOrigin = await test.browser.call(
      "POST",
      "/local-blender/v1/progress/reset",
      {},
      { origin: "https://evil.example" },
    );
    expect(badOrigin.status).toBe(403);
  });

  it("向后兼容：重开连接器后仍能读取 state.json 里旧路径的作业图与练习记录", async () => {
    const test = await harness({ withCourseTemplate: true });
    const legacyHwId = nextId();
    const legacyAttemptId = nextId();
    const legacyCmdId = nextId();
    const legacyImage = join(test.dataDir, "homework", legacyAttemptId, `${legacyHwId}.png`);
    const legacyBlend = join(test.dataDir, "attempts", legacyAttemptId, "exercise.blend");
    await mkdir(dirname(legacyImage), { recursive: true });
    await mkdir(dirname(legacyBlend), { recursive: true });
    await writeFile(legacyImage, grayPng(120, 90));
    await writeFile(legacyBlend, "LEGACY-BLEND");

    await test.browser.bootstrap();
    await test.connector.close();

    // 写入包含旧路径的 state.json
    const statePath = join(test.dataDir, "state.json");
    const existingState = JSON.parse(await readFile(statePath, "utf8")) as Record<string, unknown>;
    existingState["attempts"] = {
      [legacyAttemptId]: {
        attemptId: legacyAttemptId,
        ownerSessionId: nextId(),
        templateId: "light",
        templateVersion: 1,
        lessonId: "light-01-shadow-tile",
        state: "created",
        exercisePath: legacyBlend,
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
        createdAt: "2026-11-17T08:00:00.000Z",
        updatedAt: "2026-11-17T08:00:00.000Z",
        launchStartedAt: null,
      },
    };
    existingState["homework"] = {
      [legacyHwId]: {
        homeworkId: legacyHwId,
        attemptId: legacyAttemptId,
        lessonId: "light-01-shadow-tile",
        commandId: legacyCmdId,
        score: 88,
        stars: 4,
        passed: true,
        savedAt: "2026-11-17T08:05:00.000Z",
        terms: null,
        imagePath: legacyImage,
        imageWidth: 120,
        imageHeight: 90,
        imageBytes: 45,
      },
    };
    await writeFile(statePath, JSON.stringify(existingState, null, 2), "utf8");

    const reopened = await Connector.open({
      dataDir: test.dataDir,
      webRoot: test.webRoot,
      templatesDir: test.templatesDir,
      viewportHostPath: null,
    });
    const port = await reopened.listen(verificationPort);
    cleanups.push(async () => {
      await reopened.close();
    });

    const browser = new HttpClient(`http://127.0.0.1:${port}`);
    await browser.bootstrap();
    const hw = await browser.call("GET", `/local-blender/v1/homework/${legacyHwId}`);
    expect(hw.status).toBe(200);
    expect(hw.body["imageState"]).toBe("ready");

    const imgResponse = await fetch(
      `http://127.0.0.1:${port}/local-blender/v1/homework/${legacyHwId}/image.png`,
      { headers: { origin: browser.base, cookie: browser.cookie ?? "" } },
    );
    expect(imgResponse.status).toBe(200);
    expect(imgResponse.headers.get("content-type")).toBe("image/png");
  });

  it("共用构图副本的旧版无 lessonId 回图按指令归属精确隔离，未知归属旧图不误归首关", async () => {
    const test = await harness({ withCourseTemplate: true });
    await test.browser.bootstrap();
    await test.connector.close();

    const sharedAttemptId = "44444444-4444-4444-8444-444444444444";
    const cmdFirst = "55555555-5555-4555-8555-555555555555";
    const cmdSecond = "66666666-6666-4666-8666-666666666666";
    const cmdOrphan = "77777777-7777-4777-8777-777777777777";
    const pngBytes = grayPng(120, 90);
    const legacyDir = join(test.dataDir, "frames", sharedAttemptId);
    await mkdir(legacyDir, { recursive: true });
    for (const cid of [cmdFirst, cmdSecond, cmdOrphan]) {
      await writeFile(join(legacyDir, `${cid}.png`), pngBytes);
    }

    const statePath = join(test.dataDir, "state.json");
    const existingState = JSON.parse(await readFile(statePath, "utf8")) as Record<string, unknown>;
    existingState["attempts"] = {
      [sharedAttemptId]: {
        attemptId: sharedAttemptId,
        ownerSessionId: "session-legacy",
        templateId: "light",
        templateVersion: 1,
        lessonId: "composition-00-place",
        sharedComposition: true,
        state: "created",
        exercisePath: join(test.dataDir, "attempts", sharedAttemptId, "exercise.blend"),
        templateDigest: "legacy-shared",
        artifactPath: null,
        initialSnapshot: null,
        lastSnapshot: null,
        submissionId: null,
        problem: null,
        commands: [cmdFirst, cmdSecond, cmdOrphan],
        capabilityUsage: {},
        capabilityEventIds: [],
        achievedAt: null,
        outcomes: [],
        frames: [
          {
            commandId: cmdFirst,
            filePath: join(legacyDir, `${cmdFirst}.png`),
            width: 1,
            height: 1,
            bytes: pngBytes.length,
            captureMs: 10,
            capturedAt: "2026-11-24T08:00:00.000Z",
          },
          {
            commandId: cmdSecond,
            filePath: join(legacyDir, `${cmdSecond}.png`),
            width: 1,
            height: 1,
            bytes: pngBytes.length,
            captureMs: 10,
            capturedAt: "2026-11-24T08:01:00.000Z",
          },
          {
            commandId: cmdOrphan,
            filePath: join(legacyDir, `${cmdOrphan}.png`),
            width: 1,
            height: 1,
            bytes: pngBytes.length,
            captureMs: 10,
            capturedAt: "2026-11-24T08:02:00.000Z",
          },
        ],
        views: [],
        createdAt: "2026-11-24T08:00:00.000Z",
        updatedAt: "2026-11-24T08:02:00.000Z",
        launchStartedAt: null,
      },
    };
    existingState["commands"] = {
      [cmdFirst]: {
        commandId: cmdFirst,
        attemptId: sharedAttemptId,
        type: "read_scene",
        composition: { lessonId: "composition-00-place" },
        explanation: null,
        state: "succeeded",
        queuedAt: "2026-11-24T08:00:00.000Z",
        dispatchedAt: null,
        leaseId: null,
        leaseExpiresAt: null,
        result: {},
        error: null,
        submissionId: null,
      },
      [cmdSecond]: {
        commandId: cmdSecond,
        attemptId: sharedAttemptId,
        type: "read_scene",
        composition: { lessonId: "composition-02-where" },
        explanation: null,
        state: "succeeded",
        queuedAt: "2026-11-24T08:01:00.000Z",
        dispatchedAt: null,
        leaseId: null,
        leaseExpiresAt: null,
        result: {},
        error: null,
        submissionId: null,
      },
    };
    await writeFile(statePath, JSON.stringify(existingState, null, 2), "utf8");

    const reopened = await Connector.open({
      dataDir: test.dataDir,
      webRoot: test.webRoot,
      templatesDir: test.templatesDir,
      viewportHostPath: null,
    });
    const port = await reopened.listen(verificationPort);
    cleanups.push(async () => {
      await reopened.close();
    });

    const browser = new HttpClient(`http://127.0.0.1:${port}`);
    await browser.bootstrap();

    const firstRes = await browser.call(
      "GET",
      `/local-blender/v1/attempts/${sharedAttemptId}/frames?lessonId=composition-00-place`,
    );
    expect(firstRes.status).toBe(200);
    const firstFrames = firstRes.body["frames"] as Array<Record<string, unknown>>;
    expect(firstFrames.map((f) => f["commandId"])).toEqual([cmdFirst]);
    expect(firstFrames[0]?.["lessonId"]).toBe("composition-00-place");

    const secondRes = await browser.call(
      "GET",
      `/local-blender/v1/attempts/${sharedAttemptId}/frames?lessonId=composition-02-where`,
    );
    expect(secondRes.status).toBe(200);
    const secondFrames = secondRes.body["frames"] as Array<Record<string, unknown>>;
    expect(secondFrames.map((f) => f["commandId"])).toEqual([cmdSecond]);
    expect(secondFrames[0]?.["lessonId"]).toBe("composition-02-where");
  });
});
