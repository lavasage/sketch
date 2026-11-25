import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type Harness, type Result, grayPng, harness, nextId, openAnotherExercise, openConnectedExercise, snapshotFor } from "./connector.test-helpers.ts";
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
    await mkdir(join(test.dataDir, "student-cache", "frames", attemptId), { recursive: true });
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
      await mkdir(join(test.dataDir, "student-cache", "frames", attemptId), { recursive: true });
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
