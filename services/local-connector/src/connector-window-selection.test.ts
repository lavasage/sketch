import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { ClassroomStartup } from "./blender.ts";
import { DESKTOP_SESSION as DESKTOP, PAIRED_SESSION, QA_SESSION as QA, attachBody, blankDocument, exerciseDocument, harness, nextId, openConnectedExercise, settle, snapshotFor, windowClient } from "./connector.test-helpers.ts";

describe("选定窗口与本机登记 v0.2 第 9 节", () => {
  it("同为 0.2.38 时按所选窗口实际声明的保护能力开练，旧插件无法领取切文件指令", async () => {
    const test = await harness();
    await test.browser.bootstrap();
    const addonVersion = "0.2.38";
    const desktop = windowClient(test, DESKTOP, addonVersion);
    const unprotected = { path: null, template: null };
    const attached = await desktop.call("POST", "/local-blender/v1/extension/attach",
      attachBody(test, DESKTOP, unprotected, { addonVersion }));
    expect(attached.status).toBe(200);
    desktop.bearer = String(attached.body["accessToken"]);

    const status = () => test.browser.call("GET", "/local-blender/v1/status");
    const poll = (document: typeof unprotected) => desktop.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.2", instanceId: test.instanceId, document,
    });
    expect((await status()).body["extension"]).toMatchObject({
      protectsPersonalWork: false, selection: { sessionId: DESKTOP, addonVersion },
    });
    const created = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(), templateId: "light",
    });
    const commands = `/local-blender/v1/attempts/${created.body["attemptId"]}/commands`;
    const queueOpen = (commandId: string) => test.browser.call("POST", commands, { commandId, type: "open_exercise" });
    const blockedId = nextId();
    expect((await queueOpen(blockedId)).status).toBe(202);
    expect((await poll(unprotected)).body["command"]).toBeNull();
    expect((await test.browser.call("GET", `${commands}/${blockedId}`)).body).toMatchObject({
      state: "failed", error: { code: "extension_outdated" },
    });

    expect((await poll(blankDocument)).body["command"]).toBeNull();
    expect((await status()).body["extension"]).toMatchObject({
      protectsPersonalWork: true, selection: { sessionId: DESKTOP, addonVersion },
    });
    const retryId = nextId();
    expect((await queueOpen(retryId)).status).toBe(202);
    expect((await poll(blankDocument)).body["command"]).toMatchObject({
      commandId: retryId, type: "open_exercise",
    });
  });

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
    expect((await packaged.browser.bootstrap()).headers.get("x-sketch-package-build")).toBe(
      packageBuild,
    );
    await packaged.connector.close();
    const ordinary = await harness();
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

  it("旧插件的选定窗口离线后仍能启动，新窗口的版本随配对保存并在首次心跳生效", async () => {
    const test = await harness();
    await test.browser.bootstrap();
    const old = windowClient(test, DESKTOP, "0.2.35");
    const attached = await old.call("POST", "/local-blender/v1/extension/attach",
      attachBody(test, DESKTOP, blankDocument, { addonVersion: "0.2.35" }));
    expect(attached.status).toBe(200);
    const persisted = async () => JSON.parse(await readFile(join(test.dataDir, "state.json"), "utf8"));
    expect(await persisted()).toMatchObject({ pairing: { targetSession: DESKTOP, addonVersion: "0.2.35" } });

    test.clock.advance(9_000);
    const status = async () => (await test.browser.call("GET", "/local-blender/v1/status")).body;
    expect(await status()).toMatchObject({
      blender: { state: "ready" },
      extension: { state: "offline", selection: { state: "selected_offline", addonVersion: "0.2.35" } },
    });
    const launched = await test.browser.call("POST", "/local-blender/v1/setup/blender-launch", {});
    expect(launched.status).toBe(200);
    const code = launched.body["pairingCode"];
    expect(code).toMatch(/^\d{6}$/);
    expect(test.launches).toEqual([{ startup: expect.objectContaining({ pairingCode: code }) }]);
    expect(await persisted()).toMatchObject({
      pairing: { targetSession: null, addonVersion: null }, pendingLaunch: { code },
    });

    const updated = windowClient(test, QA, "0.2.42");
    const paired = await updated.call("POST", "/local-blender/v1/extension/pair", {
      protocolVersion: "0.2", instanceId: test.instanceId, code, blenderVersion: "4.5.16",
    });
    expect(paired.status).toBe(200);
    updated.bearer = String(paired.body["accessToken"]);
    const polled = await updated.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.2", instanceId: test.instanceId, document: blankDocument,
    });
    expect(polled.status).toBe(200);
    expect(await status()).toMatchObject({
      extension: { state: "online", protectsPersonalWork: true, selection: {
        state: "selected_online", sessionId: QA, addonVersion: "0.2.42",
      } },
    });
    expect(await persisted()).toMatchObject({
      pairing: { targetSession: QA, addonVersion: "0.2.42" }, pendingLaunch: null,
    });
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

