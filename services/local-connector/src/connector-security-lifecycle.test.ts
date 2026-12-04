import { readFile, stat, writeFile } from "node:fs/promises";
import { join, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { Connector } from "./connector.ts";
import { PAIRING_CODE_MAX_FAILURES, SESSION_TTL_MS } from "./connector/types.ts";
import type { ConnectorState } from "./store.ts";
import { blankDocument, HttpClient, authHeaders, cleanups, courseTemplateBytes, harness, nextId, openConnectedExercise, requestWithHost, settle, snapshotFor, templateBytes, verificationPort } from "./connector.test-helpers.ts";
describe("离线课堂的 Blender 路径", () => {
  it("重开优先使用有效配置；配置消失时只接纳实测的 4.5 安装", async () => {
    const test = await harness();
    await test.connector.close();
    const older = join(test.dataDir, "旧安装", "blender.exe");
    const current = join(test.dataDir, "新安装", "blender.exe");
    const versions = new Map([[test.blenderPath, "4.5.16"], [older, "4.4.0"]]);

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
        const result = await browser.call("GET", "/local-blender/v1/status");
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
    expect((await test.browser.call("OPTIONS", path)).status).toBe(204);
    expect((await test.browser.call("GET", path)).status).toBe(200);
    for (const method of ["OPTIONS", "GET"]) {
      const denied = await test.browser.call(method, path, undefined, {
        origin: "https://evil.sheencity.com",
        "access-control-request-private-network": "true",
      });
      expect(denied.status).toBe(403);
      expect(denied.headers.has("access-control-allow-origin")).toBe(false);
      expect(denied.headers.has("access-control-allow-private-network")).toBe(false);
    }
  });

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
    const issued = await test.browser.call("POST", "/local-blender/v1/pairing-codes", {});
    let last = 0;
    for (let index = 0; index < 5; index += 1) {
      const wrong = await test.extension.call("POST", "/local-blender/v1/extension/pair", {
        protocolVersion: "0.1",
        instanceId: test.instanceId,
        code: issued.body["code"] === "000000" ? "000001" : "000000",
        blenderVersion: "4.5.16",
      });
      last = wrong.status;
    }
    expect(last).toBe(429);
  });

  it.each([false, true])("一次性启动码在限错内可兑换，超限后作废（超限=%s）", async (exhausted) => {
    const test = await harness();
    await test.browser.bootstrap();
    const issued = await test.browser.call("POST", "/local-blender/v1/setup/blender-launch", {});
    expect(issued.status).toBe(200);
    const code = issued.body["pairingCode"];
    expect(code).toMatch(/^\d{6}$/);
    const pair = (code: unknown) => test.extension.call("POST", "/local-blender/v1/extension/pair", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      code,
      blenderVersion: "4.5.16",
    });
    const wrongCode = code === "000000" ? "000001" : "000000";
    const failures = exhausted ? PAIRING_CODE_MAX_FAILURES : PAIRING_CODE_MAX_FAILURES - 1;
    const replies = await Promise.all(Array.from({ length: failures }, () => pair(wrongCode)));
    const saved = JSON.parse(await readFile(join(test.dataDir, "state.json"), "utf8")) as ConnectorState;
    if (exhausted) {
      const limited = replies.filter((reply) => reply.status === 429);
      expect(limited).toHaveLength(1);
      expect(limited[0]?.body["error"]).toMatchObject({ code: "rate_limited", message: expect.stringContaining("一次性启动码") });
      expect(saved.pendingLaunch).toBeNull();
      expect((await pair(code)).status).toBe(403);
    } else {
      expect(replies.every((reply) => reply.status === 403)).toBe(true);
      expect(saved.pendingLaunch?.failedAttempts).toBe(failures);
      expect((await pair(code)).status).toBe(200);
      expect((await pair(code)).status).toBe(403);
    }
  });
});

describe("浏览器会话维护", () => {
  it.each(["offline", "window", "queued"] as const)("回收过期会话并保留近期会话和正在使用的练习（%s）", async (activity) => {
    const test = await harness();
    const { attemptId, exercisePath, sessionId } = await openConnectedExercise(test);
    const idle = new HttpClient(test.base);
    await idle.bootstrap();
    const idleId = idle.cookie?.split("=")[1] ?? "";
    expect(idleId).not.toBe("");
    const recent = new HttpClient(test.base);
    await recent.bootstrap();
    const recentId = recent.cookie?.split("=")[1] ?? "";

    if (activity === "queued") {
      const queued = await test.browser.call("POST", `/local-blender/v1/attempts/${attemptId}/commands`, {
        commandId: nextId(), type: "read_scene",
      });
      expect(queued.status).toBe(202);
    }
    test.clock.advance(SESSION_TTL_MS * 0.75);
    expect((await recent.call("GET", "/local-blender/v1/viewport")).status).toBe(200);
    // 同一批创建的会话进入原有效期之外，只有近期访问过的会话已续期。
    test.clock.advance(SESSION_TTL_MS * 0.25 + 1);
    if (activity === "window") {
      expect((await test.extension.call("POST", "/local-blender/v1/extension/poll", {
        protocolVersion: "0.2", instanceId: test.instanceId,
        document: { ...blankDocument, path: exercisePath, template: { templateId: "light", templateVersion: 1 } },
      })).status).toBe(200);
    }
    expect((await recent.call("GET", "/local-blender/v1/status")).status).toBe(200);
    expect((await idle.call("GET", "/local-blender/v1/status")).status).toBe(401);
    const saved = JSON.parse(await readFile(join(test.dataDir, "state.json"), "utf8")) as ConnectorState;
    expect(saved.sessions[idleId]).toBeUndefined();
    expect(saved.sessions[recentId]).toBeDefined();
    expect(Object.hasOwn(saved.sessions, sessionId)).toBe(activity !== "offline");
    expect(saved.attempts[attemptId]).toBeDefined();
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
    const exercisePath = join(test.dataDir, "student-cache", "attempts", attemptId, "exercise.blend");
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
      document: blankDocument,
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

    const exercisePath = join(test.dataDir, "student-cache", "attempts", attemptId, "exercise.blend");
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
    expect(artifactPath.startsWith(join(test.dataDir, "student-cache", "submissions") + sep)).toBe(true);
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
    expect(artifactPath.startsWith(join(test.dataDir, "student-cache", "submissions") + sep)).toBe(true);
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
    expect((await stat(join(test.dataDir, "student-cache", "attempts", attemptId, "exercise.blend"))).isFile()).toBe(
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
