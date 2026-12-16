import { readFile, stat, writeFile } from "node:fs/promises";
import { join, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { Connector } from "./connector.ts";
import { PAIRING_CODE_MAX_FAILURES, SESSION_TTL_MS } from "./connector/types.ts";
import type { ConnectorState } from "./store.ts";
import type { ErrorCode } from "./protocol.ts";
import type { Harness } from "./connector.test-helpers.ts";
import {
  submitRequest,
  pollCommand,
  pairTestWindow,
  exerciseDocument,
  expectErrorCode,
  successfulReceipt,
  reopenBrowser,
  expectStatus,
  createAttempt,
  getStatus,
  pairExtension,
  pollExtension,
  queueCommand,
  blankDocument,
  HttpClient,
  authHeaders,
  courseTemplateBytes,
  harness,
  nextId,
  openConnectedExercise,
  readState,
  requestWithHost,
  settle,
  snapshotFor,
  templateBytes,
  verificationPort,
} from "./connector.test-helpers.ts";
const status = async (test: Harness) => (await getStatus(test.browser)).body;
const openLegacyAttempt = async (test: Harness) => {
  test.extension.identity = null;
  await test.browser.bootstrap();
  await pairTestWindow(test);
  return createAttempt(test.browser);
};

async function expectRejectedCommand(
  test: Harness,
  attemptId: string,
  type: string,
  httpStatus: number,
  error: ErrorCode,
  commandId = nextId(),
) {
  expectErrorCode(
    await expectStatus(queueCommand(test.browser, attemptId, commandId, type), httpStatus),
    error,
  );
}

async function prepareSubmission(
  test: Harness,
  attempt: Awaited<ReturnType<typeof openConnectedExercise>>,
  explanation: string,
  commandId?: string,
) {
  const document = exerciseDocument(attempt.exercisePath, false);
  await submitRequest(test, attempt.attemptId, explanation, commandId);
  const command = await pollCommand(test, "0.1", document);
  const artifactPath = String(command["artifactPath"]);
  const receipt = () =>
    successfulReceipt(test, "0.1", attempt, command, "save_submission", document, {
      snapshot: snapshotFor(attempt.sessionId, attempt.attemptId, 2, "2026-11-17T09:00:12.000Z"),
    });
  return { ...attempt, artifactPath, receipt };
}

describe("离线课堂的 Blender 路径", () => {
  it("重开优先使用有效配置；配置消失时只接纳实测的 4.5 安装", async () => {
    const test = await harness();
    await test.connector.close();
    const older = join(test.dataDir, "旧安装", "blender.exe");
    const current = join(test.dataDir, "新安装", "blender.exe");
    const versions = new Map([
      [test.blenderPath, "4.5.16"],
      [older, "4.4.0"],
    ]);

    async function reopen(expectedState: string, expectedProbes: string[]) {
      const probes: string[] = [];
      const connector = await Connector.open({
        dataDir: test.dataDir,
        templatesDir: test.templatesDir,
        webRoot: test.webRoot,
        blenderCandidates: [older, current],
        hooks: {
          probeBlender: async (path) => {
            probes.push(path);
            const version = versions.get(path);
            if (!version) throw new Error("模拟安装目录已移动");
            return version;
          },
        },
      });
      try {
        await connector.listen(verificationPort);
        const browser = new HttpClient(connector.address);
        await browser.bootstrap();
        const result = await getStatus(browser);
        expect(result.body["blender"]).toMatchObject({ state: expectedState });
        expect(probes).toEqual(expectedProbes);
      } finally {
        await connector.close();
      }
    }

    await reopen("ready", [test.blenderPath]);
    versions.delete(test.blenderPath);
    await reopen("unconfigured", [test.blenderPath, older, current]);
    versions.set(current, "4.5.17");
    await reopen("ready", [test.blenderPath, older, current]);
    await reopen("ready", [current]);
  });
});

describe("请求来源校验", () => {
  it("默认拒绝厂商子域的预检和带有效会话的读取，环回同源继续可用", async () => {
    const test = await harness();
    expect((await test.browser.bootstrap()).body["dataDir"]).toBe(test.dataDir);
    const path = "/local-blender/v1/status";
    for (const [method, expected] of [
      ["OPTIONS", 204],
      ["GET", 200],
    ] as const) {
      await expectStatus(test.browser.call(method, path), expected);
    }
    for (const method of ["OPTIONS", "GET"]) {
      const denied = await expectStatus(
        test.browser.call(method, path, undefined, {
          origin: "https://evil.sheencity.com",
          "access-control-request-private-network": "true",
        }),
        403,
      );
      expect(denied.headers.has("access-control-allow-origin")).toBe(false);
      expect(denied.headers.has("access-control-allow-private-network")).toBe(false);
    }
  });

  it("跨站请求被拒，且不留下会话与练习", async () => {
    const test = await harness();
    const crossOrigin = await expectStatus(
      test.browser.post(
        "/attempts",
        { requestId: nextId(), templateId: "light" },
        { origin: "http://evil.example" },
      ),
      403,
    );
    expectErrorCode(crossOrigin, "origin_forbidden");

    await test.browser.bootstrap();
    const status = await expectStatus(getStatus(test.browser), 200);
    expect(status.body["attempt"]).toBeNull();
  });

  it("伪造 Host 的请求被拒", async () => {
    const test = await harness();
    const status = await requestWithHost(test.base, "/local-blender/v1/status", "evil.example");
    expect(status).toBe(403);
  });

  it.each([
    {
      name: "未建立会话的浏览器请求被拒",
      request: (test: Harness) => getStatus(new HttpClient(test.base)),
      code: "session_required",
    },
    {
      name: "未配对与错误凭据的扩展请求被拒",
      request: (test: Harness) =>
        test.extension.post(
          "/extension/poll",
          {
            protocolVersion: "0.1",
            instanceId: test.instanceId,
            document: { path: null, template: null },
          },
          authHeaders("not-the-token-but-long-enough-to-look-real-1234"),
        ),
      code: "extension_unpaired",
    },
  ] as const)("$name", async ({ request, code }) => {
    expectErrorCode(await expectStatus(request(await harness()), 401), code);
  });

  it("错误短码有次数上限", async () => {
    const test = await harness();
    await test.browser.bootstrap();
    const issued = await test.browser.post("/pairing-codes", {});
    let last = 0;
    for (let index = 0; index < 5; index += 1) {
      const wrong = await pairExtension(
        test.extension,
        "0.1",
        test.instanceId,
        issued.body["code"] === "000000" ? "000001" : "000000",
      );
      last = wrong.status;
    }
    expect(last).toBe(429);
  });

  it.each([false, true])("一次性启动码在限错内可兑换，超限后作废（超限=%s）", async (exhausted) => {
    const test = await harness();
    await test.browser.bootstrap();
    const issued = await expectStatus(test.browser.post("/setup/blender-launch", {}), 200);
    const code = issued.body["pairingCode"];
    expect(code).toMatch(/^\d{6}$/);
    const pair = (code: unknown) => pairExtension(test.extension, "0.2", test.instanceId, code);
    const wrongCode = code === "000000" ? "000001" : "000000";
    const failures = exhausted ? PAIRING_CODE_MAX_FAILURES : PAIRING_CODE_MAX_FAILURES - 1;
    const replies = await Promise.all(Array.from({ length: failures }, () => pair(wrongCode)));
    const saved = await readState<ConnectorState>(test);
    if (exhausted) {
      const limited = replies.filter((reply) => reply.status === 429);
      expect(limited).toHaveLength(1);
      expect(limited[0]?.body["error"]).toMatchObject({
        code: "rate_limited",
        message: expect.stringContaining("一次性启动码"),
      });
      expect(saved.pendingLaunch).toBeNull();
      await expectStatus(pair(code), 403);
    } else {
      expect(replies.every((reply) => reply.status === 403)).toBe(true);
      expect(saved.pendingLaunch?.failedAttempts).toBe(failures);
      await expectStatus(pair(code), 200);
      await expectStatus(pair(code), 403);
    }
  });
});

describe("浏览器会话维护", () => {
  it("未过期的排队操作仍保留所属练习会话", async () => {
    const test = await harness();
    const { attemptId, sessionId } = await openConnectedExercise(test);
    const recent = new HttpClient(test.base);
    await recent.bootstrap();
    await expectStatus(queueCommand(test.browser, attemptId, nextId(), "read_scene"), 202);
    await test.connector["ctx"].store.mutate((state) => {
      state.sessions[sessionId]!.expiresAt = test.clock.current.toISOString();
    });
    await expectStatus(getStatus(recent), 200);
    expect((await readState<ConnectorState>(test)).sessions[sessionId]).toBeDefined();
  });

  it.each(["offline", "window", "expired-queue"] as const)(
    "回收过期会话并保留近期会话和正在使用的练习（%s）",
    async (activity) => {
      const test = await harness();
      const { attemptId, exercisePath, sessionId } = await openConnectedExercise(test);
      const idle = new HttpClient(test.base);
      await idle.bootstrap();
      const idleId = idle.cookie?.split("=")[1] ?? "";
      expect(idleId).not.toBe("");
      const recent = new HttpClient(test.base);
      await recent.bootstrap();
      const recentId = recent.cookie?.split("=")[1] ?? "";

      if (activity === "expired-queue") {
        await expectStatus(queueCommand(test.browser, attemptId, nextId(), "read_scene"), 202);
      }
      test.clock.advance(SESSION_TTL_MS * 0.75);
      await expectStatus(recent.get("/viewport"), 200);
      // 同一批创建的会话进入原有效期之外，只有近期访问过的会话已续期。
      test.clock.advance(SESSION_TTL_MS * 0.25 + 1);
      if (activity === "window") {
        await expectStatus(
          pollExtension(test.extension, "0.2", test.instanceId, {
            ...blankDocument,
            path: exercisePath,
            template: { templateId: "light", templateVersion: 1 },
          }),
          200,
        );
      }
      await expectStatus(getStatus(recent), 200);
      await expectStatus(getStatus(idle), 401);
      const saved = await readState<ConnectorState>(test);
      expect(saved.sessions[idleId]).toBeUndefined();
      expect(saved.sessions[recentId]).toBeDefined();
      expect(Object.hasOwn(saved.sessions, sessionId)).toBe(activity === "window");
      expect(saved.attempts[attemptId]).toBeDefined();
    },
  );
});

describe("进程启动与练习打开是两种状态", () => {
  it("进程启动中仍不算已连接，收到扩展回执后才变成 connected", async () => {
    const test = await harness();
    // 旧插件单窗口才允许开练拉起进程；新插件必须先选定在线窗口。
    const created = await openLegacyAttempt(test);
    expect(created.body["state"]).toBe("created");
    const attemptId = String(created.body["attemptId"]);
    const sessionId = String(created.body["sessionId"]);

    // 个人副本必须真的落在数据目录里，且与模板字节一致。
    const exercisePath = join(
      test.dataDir,
      "student-cache",
      "attempts",
      attemptId,
      "exercise.blend",
    );
    expect(await readFile(exercisePath)).toEqual(templateBytes);

    test.holdLaunch();
    const queued = await expectStatus(
      queueCommand(test.browser, attemptId, nextId(), "open_exercise"),
      202,
    );
    expect(queued.body["state"]).toBe("queued");
    await settle();

    expect(await status(test)).toMatchObject({
      blender: { state: "starting" },
      attempt: { state: "opening", initialSnapshot: null },
    });

    test.releaseLaunch();
    await settle();
    expect(await status(test)).toMatchObject({
      blender: { state: "running" },
      attempt: { state: "opening" },
    });

    const command = await pollCommand(test, "0.1", blankDocument);
    expect(command).toMatchObject({ type: "open_exercise", exercisePath });

    expect(await status(test)).toMatchObject({ attempt: { state: "opening" } });

    await successfulReceipt(
      test,
      "0.1",
      { sessionId, attemptId },
      command,
      "open_exercise",
      exerciseDocument(exercisePath, false),
      { snapshot: snapshotFor(sessionId, attemptId) },
    );

    const connected = await status(test);
    expect(connected).toMatchObject({
      attempt: { state: "connected" },
      extension: { state: "online" },
    });
    expect((connected["attempt"] as Record<string, unknown>)["initialSnapshot"]).not.toBeNull();
  });

  it("Blender 启动失败给出可恢复状态", async () => {
    const test = await harness();
    const created = await openLegacyAttempt(test);
    const attemptId = String(created.body["attemptId"]);
    test.failLaunch();
    await expectStatus(queueCommand(test.browser, attemptId, nextId(), "open_exercise"), 202);
    await settle();

    expect(await status(test)).toMatchObject({
      attempt: { state: "error", problem: { code: "blender_unavailable" } },
      blender: { state: "ready" },
    });
  });
});

describe("关闭 Blender 与切换项目", () => {
  it("心跳中断后降级为 disconnected，重新轮询后恢复 connected", async () => {
    const test = await harness();
    const { attemptId } = await openConnectedExercise(test);

    expect(await status(test)).toMatchObject({ attempt: { state: "connected" } });

    test.clock.advance(9_000);
    expect(await status(test)).toMatchObject({
      extension: { state: "offline" },
      attempt: { state: "disconnected" },
    });

    const exercisePath = join(
      test.dataDir,
      "student-cache",
      "attempts",
      attemptId,
      "exercise.blend",
    );
    await pollExtension(
      test.extension,
      "0.1",
      test.instanceId,
      exerciseDocument(exercisePath, false),
    );
    expect(await status(test)).toMatchObject({ attempt: { state: "connected" } });
  });

  it("切到其他工程识别为 different_project，并拒绝读回", async () => {
    const test = await harness();
    const { attemptId } = await openConnectedExercise(test);

    await pollExtension(test.extension, "0.1", test.instanceId, {
      path: "D:\\学生作业\\other.blend",
      template: null,
    });
    expect(await status(test)).toMatchObject({ attempt: { state: "different_project" } });

    await expectRejectedCommand(test, attemptId, "read_scene", 409, "attempt_not_connected");
  });
});

describe("指令白名单、去重与路径", () => {
  it("非白名单命令被拒", async () => {
    const test = await harness();
    const { attemptId } = await openConnectedExercise(test);
    await expectRejectedCommand(test, attemptId, "delete_all_objects", 400, "unsupported_command");
  });

  it("同一 commandId 同参数复用，不同参数报冲突", async () => {
    const test = await harness();
    const { attemptId } = await openConnectedExercise(test);
    const commandId = nextId();
    await expectStatus(queueCommand(test.browser, attemptId, commandId, "read_scene"), 202);

    const again = await expectStatus(
      queueCommand(test.browser, attemptId, commandId, "read_scene"),
      202,
    );
    expect(again.body["commandId"]).toBe(commandId);

    await expectRejectedCommand(
      test,
      attemptId,
      "select_key_light",
      409,
      "request_conflict",
      commandId,
    );
  });

  it("网页无法指定提交文件路径", async () => {
    const test = await harness();
    const { attemptId, exercisePath } = await openConnectedExercise(test);
    await expectStatus(
      test.browser.post(`/attempts/${attemptId}/submissions`, {
        commandId: nextId(),
        explanation: "主光移到右侧，投影向左侧延伸。",
        artifactPath: "C:\\Windows\\System32\\evil.blend",
      }),
      202,
    );

    const command = await pollCommand(test, "0.1", exerciseDocument(exercisePath, false));
    const artifactPath = String(command["artifactPath"]);
    expect(artifactPath).not.toContain("Windows");
    expect(artifactPath.startsWith(join(test.dataDir, "student-cache", "submissions") + sep)).toBe(
      true,
    );
  });

  it("队列过期后恢复心跳也不再下发旧操作", async () => {
    const test = await harness();
    const { attemptId, exercisePath } = await openConnectedExercise(test);
    const commandId = nextId();
    await expectStatus(queueCommand(test.browser, attemptId, commandId, "read_scene"), 202);
    test.clock.advance(60_001);
    expect(await pollCommand(test, "0.1", exerciseDocument(exercisePath, false))).toBeNull();
    const result = await test.browser.get(`/attempts/${attemptId}/commands/${commandId}`);
    expect(result.body["state"]).toBe("failed");
    expectErrorCode(result, "execution_unknown");
  });

  it("租约过期不重派写指令，按执行未知收尾", async () => {
    const test = await harness();
    const { attemptId, exercisePath } = await openConnectedExercise(test);
    const commandId = nextId();
    await queueCommand(test.browser, attemptId, commandId, "read_scene");
    await pollExtension(
      test.extension,
      "0.1",
      test.instanceId,
      exerciseDocument(exercisePath, false),
    );

    test.clock.advance(16_000);
    const stalePoll = await pollExtension(
      test.extension,
      "0.1",
      test.instanceId,
      exerciseDocument(exercisePath, false),
    );
    expect(stalePoll.body["command"]).toBeNull();

    const command = await test.browser.get(`/attempts/${attemptId}/commands/${commandId}`);
    expect(command.body["state"]).toBe("failed");
    expectErrorCode(command, "execution_unknown");
  });
});

describe("提交与重启恢复", () => {
  it("提交需要文件真的落盘，重启后仍能读回", async () => {
    const test = await harness();
    const opened = await openConnectedExercise(test);
    const submissionCommandId = nextId();
    const { attemptId, artifactPath, receipt } = await prepareSubmission(
      test,
      opened,
      "主光移到右侧，投影向左侧延伸。",
      submissionCommandId,
    );
    expect(artifactPath.startsWith(join(test.dataDir, "student-cache", "submissions") + sep)).toBe(
      true,
    );
    expect(await stat(artifactPath).catch(() => null)).toBeNull();

    // 先在没有文件时回执：必须拒绝成为正式提交。
    await receipt();
    const failedList = await test.browser.get("/submissions");
    expect((failedList.body["submissions"] as unknown[]).length).toBe(0);

    const failedCommand = await test.browser.get(
      `/attempts/${attemptId}/commands/${submissionCommandId}`,
    );
    expect(failedCommand.body["state"]).toBe("failed");
    expectErrorCode(failedCommand, "save_failed");
  });

  it("成功提交可列出、可下载，且重启后恢复", async () => {
    const test = await harness();
    const opened = await openConnectedExercise(test);
    const { attemptId, artifactPath, receipt } = await prepareSubmission(
      test,
      opened,
      "主光移到右侧，投影向左侧延伸。",
    );
    await writeFile(artifactPath, "saved-by-blender");
    await expectStatus(receipt(), 200);

    const listed = await test.browser.get("/submissions");
    const submissions = listed.body["submissions"] as Record<string, unknown>[];
    expect(submissions.length).toBe(1);
    const submissionId = String(submissions[0]?.["submissionId"]);

    const file = await expectStatus(
      fetch(`${test.base}/local-blender/v1/submissions/${submissionId}/file`, {
        headers: { cookie: test.browser.cookie ?? "", origin: test.base },
      }),
      200,
    );
    expect(file.headers.get("content-disposition")).toContain("attachment");

    const submitted = await test.browser.get(`/attempts/${attemptId}`);
    expect(submitted.body["state"]).toBe("submitted");

    const all = await test.browser.get("/submissions");
    expect(all.body["submissions"]).toHaveLength(1);
    const firstLesson = await expectStatus(
      test.browser.get("/submissions?lessonId=light-01-shadow-tile"),
      200,
    );
    expect(firstLesson.body["submissions"]).toEqual([]);
    await expectStatus(test.browser.get("/submissions?lessonId=unknown"), 400);

    const replay = await expectStatus(
      createAttempt(test.browser, { restartFromAttemptId: attemptId }),
      200,
    );
    expect(replay.body["attemptId"]).not.toBe(attemptId);

    // 重启连接器：同一数据目录，新会话仍能读到提交与练习副本。
    const base = test.base;
    await test.connector.close();
    const client = await reopenBrowser(test, { hooks: { now: test.clock.now, newId: nextId } });
    const restored = await expectStatus(client.get(`/submissions/${submissionId}`), 200);
    expect(restored.body["explanation"]).toBe("主光移到右侧，投影向左侧延伸。");
    expect(
      (
        await stat(join(test.dataDir, "student-cache", "attempts", attemptId, "exercise.blend"))
      ).isFile(),
    ).toBe(true);
    expect(base.length).toBeGreaterThan(0);
  });

  it("第一关专用槽复制专用模板，提交可按 lessonId 过滤", async () => {
    const test = await harness({ withCourseTemplate: true });
    const opened = await openConnectedExercise(test);
    // 专用装配文件可用时，个人副本必须来自它。
    expect(await readFile(opened.exercisePath)).toEqual(courseTemplateBytes);
    const { artifactPath, receipt } = await prepareSubmission(test, opened, "影子进了红格。");
    await writeFile(artifactPath, "saved-by-blender");
    await expectStatus(receipt(), 200);

    const byLesson = await expectStatus(
      test.browser.get("/submissions?lessonId=light-01-shadow-tile"),
      200,
    );
    expect((byLesson.body["submissions"] as unknown[]).length).toBe(1);

    const all = await test.browser.get("/submissions");
    expect((all.body["submissions"] as unknown[]).length).toBe(1);

    // 只认已开课的关卡；资料库里那份通用模板不属于任何 lessonId。
    const generic = await expectStatus(test.browser.get("/submissions?lessonId=light"), 400);
    expectErrorCode(generic, "invalid_request");
  });
});
