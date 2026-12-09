import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { ClassroomStartup } from "./blender.ts";
import type { ErrorCode } from "./protocol.ts";
import {
  extensionOf,
  selectionOf as selectedWindow,
  expectErrorCode,
  expectStatus,
  type Harness,
  type HttpClient,
  readState,
  createAttempt,
  getStatus,
  pairExtension,
  pollExtension,
  postReceipt,
  queueCommand,
  DESKTOP_SESSION as DESKTOP,
  PAIRED_SESSION,
  QA_SESSION as QA,
  attachBody,
  blankDocument,
  exerciseDocument,
  harness,
  nextId,
  openConnectedExercise,
  settle,
  snapshotFor,
  windowClient,
} from "./connector.test-helpers.ts";

const launch = (client: HttpClient) => client.post("/setup/blender-launch", {});
const status = async (client: HttpClient) => (await getStatus(client)).body;
const extensionStatus = async (client: HttpClient) => extensionOf(await getStatus(client));
const selectionOf = async (client: HttpClient) => selectedWindow(await getStatus(client));
const pollWindow = (test: Harness, client: HttpClient, document: unknown) =>
  pollExtension(client, "0.2", test.instanceId, document);
const pairWindow = (test: Harness, client: HttpClient, code: unknown) =>
  expectStatus(pairExtension(client, "0.2", test.instanceId, code), 200);
const attach = (
  test: Harness,
  client: HttpClient,
  session: string,
  document: Parameters<typeof attachBody>[2],
  options?: Parameters<typeof attachBody>[3],
) => client.post("/extension/attach", attachBody(test, session, document, options));

async function expectSelectionError(
  test: Harness,
  attemptId: string,
  type: "open_exercise" | "capture_view",
  code: ErrorCode,
) {
  expectErrorCode(
    await expectStatus(queueCommand(test.browser, attemptId, nextId(), type), 409),
    code,
  );
}

describe("选定窗口与本机登记 v0.2 第 9 节", () => {
  it("同为 0.2.38 时按所选窗口实际声明的保护能力开练，旧插件无法领取切文件指令", async () => {
    const test = await harness();
    await test.browser.bootstrap();
    const addonVersion = "0.2.38";
    const desktop = windowClient(test, DESKTOP, addonVersion);
    const unprotected = { path: null, template: null };
    const attached = await expectStatus(
      attach(test, desktop, DESKTOP, unprotected, { addonVersion }),
      200,
    );
    desktop.bearer = String(attached.body["accessToken"]);

    const poll = (document: typeof unprotected) => pollWindow(test, desktop, document);
    expect(await extensionStatus(test.browser)).toMatchObject({
      protectsPersonalWork: false,
      selection: { sessionId: DESKTOP, addonVersion },
    });
    const created = await createAttempt(test.browser);
    const commands = `/local-blender/v1/attempts/${created.body["attemptId"]}/commands`;
    const queueOpen = (commandId: string) =>
      test.browser.call("POST", commands, { commandId, type: "open_exercise" });
    const blockedId = nextId();
    await expectStatus(queueOpen(blockedId), 202);
    expect((await poll(unprotected)).body["command"]).toBeNull();
    expect((await test.browser.call("GET", `${commands}/${blockedId}`)).body).toMatchObject({
      state: "failed",
      error: { code: "extension_outdated" },
    });

    expect((await poll(blankDocument)).body["command"]).toBeNull();
    expect(await extensionStatus(test.browser)).toMatchObject({
      protectsPersonalWork: true,
      selection: { sessionId: DESKTOP, addonVersion },
    });
    const retryId = nextId();
    await expectStatus(queueOpen(retryId), 202);
    expect((await poll(blankDocument)).body["command"]).toMatchObject({
      commandId: retryId,
      type: "open_exercise",
    });
  });

  it("桌面上已开的窗口点「接入此窗口」即选定，不用配对码", async () => {
    const test = await harness();
    await test.browser.bootstrap();
    const desktop = windowClient(test, DESKTOP);

    const { body } = await expectStatus(attach(test, desktop, DESKTOP, blankDocument), 200);
    expect(body).toMatchObject({
      protocolVersion: "0.2",
      selected: {
        state: "selected_online",
        sessionId: DESKTOP,
        addonVersion: "0.2.6",
        captureView: true,
      },
    });
    expect((body["selected"] as Record<string, unknown>)["document"]).toEqual({
      name: null,
      exerciseOpen: false,
    });
    // bearer 是 32 字节 base64url。
    desktop.bearer = String(body["accessToken"]);
    expect(desktop.bearer.length).toBeGreaterThanOrEqual(43);
    const extension = await extensionStatus(test.browser);
    expect(extension).toMatchObject({
      legacy: false,
      selection: { sessionId: DESKTOP, state: "selected_online" },
    });
    expect(extension["candidates"]).toEqual([]);

    // 接入后这扇窗口就是唯一目标：能领到指令、回执也被认。
    const attempt = await createAttempt(test.browser);
    const attemptId = String(attempt.body["attemptId"]);
    const sessionId = String(attempt.body["sessionId"]);
    await expectStatus(queueCommand(test.browser, attemptId, nextId(), "open_exercise"), 202);

    const polled = await pollWindow(test, desktop, blankDocument);
    expect(polled.body["superseded"]).toBe(false);
    const command = polled.body["command"] as Record<string, unknown>;
    expect(command["type"]).toBe("open_exercise");

    await expectStatus(
      postReceipt(desktop, "0.2", test.instanceId, sessionId, attemptId, {
        commandId: String(command["commandId"]),
        leaseId: String(command["leaseId"]),
        type: "open_exercise",
        document: exerciseDocument(String(command["exercisePath"])),
        outcome: "succeeded",
        result: { snapshot: snapshotFor(sessionId, attemptId) },
      }),
      200,
    );
  });

  it("已有别的选定窗口时换窗要 confirm：旧窗口保留、只掉出选定", async () => {
    const test = await harness();
    const { exercisePath } = await openConnectedExercise(test);
    const desktop = windowClient(test, DESKTOP);

    // 不带 confirm：拒绝，并把当前选定摘要交回去给面板显示。
    const document = exerciseDocument(exercisePath);
    const blocked = await expectStatus(attach(test, desktop, DESKTOP, document), 409);
    expect(blocked.body).toMatchObject({
      error: { code: "selection_in_use" },
      selection: { sessionId: PAIRED_SESSION, state: "selected_online" },
    });
    const switched = await expectStatus(
      attach(test, desktop, DESKTOP, document, { confirm: true }),
      200,
    );
    expect(switched.body["selected"]).toMatchObject({
      sessionId: DESKTOP,
      document: { name: "exercise.blend", exerciseOpen: true },
    });
    desktop.bearer = String(switched.body["accessToken"]);

    // 旧窗口没有被踢下线：凭据照旧有效，只是收 superseded、领不到指令。
    const oldWindow = await expectStatus(
      pollWindow(test, test.extension, exerciseDocument(exercisePath)),
      200,
    );
    expect(oldWindow.body).toMatchObject({ superseded: true, command: null });

    // 旧窗口迟到的东西一律被拒。
    const late = await expectStatus(
      test.extension.post("/extension/capability-events", {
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
      }),
      409,
    );
    expectErrorCode(late, "session_not_target");

    // 状态里旧窗口降级成候选，选定只剩桌面窗口。
    const extension = await extensionStatus(test.browser);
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
    await expectStatus(launch(test.browser), 200);
    await settle();

    const sibling = windowClient(test, QA);
    sibling.bearer = test.extension.bearer;
    const document = exerciseDocument(exercisePath);

    const first = await expectStatus(pollWindow(test, test.extension, document), 200);
    expect(first.body).toMatchObject({ superseded: false, command: null });
    const second = await pollWindow(test, sibling, document);
    expect(second.body["command"]).toBeNull();

    const extension = await extensionStatus(test.browser);
    const selection = extension["selection"] as Record<string, unknown>;
    expect(selection["state"]).toBe("waiting");
    expect(selection["sessionId"]).toBeNull();
    expect(selection["captureView"]).toBe(false);
    const candidates = extension["candidates"] as Record<string, unknown>[];
    expect(candidates.map((item) => item["sessionId"]).sort()).toEqual([PAIRED_SESSION, QA].sort());

    // 没选窗口就点拍摄：不猜目标，直接要求先选窗口。
    await expectSelectionError(test, attemptId, "capture_view", "selection_required");
  });

  it("新窗口在启动请求完成之前兑换，启动收尾仍保留该窗口", async () => {
    let redeem: (startup: ClassroomStartup | undefined) => Promise<void> = async () => {};
    const test = await harness({ beforeLaunchReturns: (startup) => redeem(startup) });
    const { exercisePath } = await openConnectedExercise(test);
    const nextWindow = windowClient(test, QA);
    redeem = async (startup) => {
      const paired = await pairWindow(test, nextWindow, startup?.pairingCode);
      nextWindow.bearer = String(paired.body["accessToken"]);
      await expectStatus(pollWindow(test, nextWindow, exerciseDocument(exercisePath)), 200);
    };
    await expectStatus(launch(test.browser), 200);
    const { body } = await getStatus(test.browser);
    expect(body["extension"]).toMatchObject({
      selection: { state: "selected_online", sessionId: QA },
    });
  });

  it.each([undefined, "ab".repeat(32)])(
    "浏览器会话响应中的离线包标识（%s）",
    async (packageBuild) => {
      const test = await harness(packageBuild === undefined ? undefined : { packageBuild });
      const { headers } = await test.browser.bootstrap();
      expect(headers.get("x-sketch-package-build")).toBe(packageBuild ?? null);
    },
  );

  it("显式启动把地址、一次性码、更新目录交给子进程，兑换即接管", async () => {
    const test = await harness({ withUpdates: true });
    const { exercisePath } = await openConnectedExercise(test);
    const before = test.launches.length;

    const launched = await expectStatus(launch(test.browser), 200);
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
    const paired = await pairWindow(test, qa, code);
    qa.bearer = String(paired.body["accessToken"]);
    const polled = await pollWindow(test, qa, exerciseDocument(exercisePath));
    expect(polled.body["superseded"]).toBe(false);

    const selection = await selectionOf(test.browser);
    expect(selection["sessionId"]).toBe(QA);
    expect(selection["state"]).toBe("selected_online");

    // 一次性码只能兑一次。
    const replay = windowClient(test, DESKTOP);
    const again = await expectStatus(pairExtension(replay, "0.2", test.instanceId, code), 403);
    expectErrorCode(again, "pairing_code_invalid");
  });

  it("选定窗口掉线转 selected_offline，别的窗口不接管", async () => {
    const test = await harness();
    const { attemptId, exercisePath } = await openConnectedExercise(test);
    const other = windowClient(test, QA);
    other.bearer = test.extension.bearer;
    const document = exerciseDocument(exercisePath);

    test.clock.advance(9_000);
    // 另一扇窗口一直在轮询：它只能进候选，不能顶替选定。
    const polled = await pollWindow(test, other, document);
    expect(polled.body["superseded"]).toBe(true);

    const selection = await selectionOf(test.browser);
    expect(selection["state"]).toBe("selected_offline");
    expect(selection["sessionId"]).toBe(PAIRED_SESSION);
    expect(selection["captureView"]).toBe(false);
    expect((selection["document"] as Record<string, unknown>)["exerciseOpen"]).toBe(true);

    await expectSelectionError(test, attemptId, "capture_view", "target_offline");

    // 开练同样不改派、不拉起另一扇窗口，也不把指令留给还在心跳的候选。
    const before = test.launches.length;
    await expectSelectionError(test, attemptId, "open_exercise", "target_offline");
    expect(test.launches.length).toBe(before);
    const claimed = await pollWindow(test, other, document);
    expect(claimed.body["command"]).toBeNull();
  });

  it("旧插件的选定窗口离线后仍能启动，新窗口的版本随配对保存并在首次心跳生效", async () => {
    const test = await harness();
    await test.browser.bootstrap();
    const old = windowClient(test, DESKTOP, "0.2.35");
    await expectStatus(attach(test, old, DESKTOP, blankDocument, { addonVersion: "0.2.35" }), 200);
    const persisted = () => readState(test);
    expect(await persisted()).toMatchObject({
      pairing: { targetSession: DESKTOP, addonVersion: "0.2.35" },
    });

    test.clock.advance(9_000);
    expect(await status(test.browser)).toMatchObject({
      blender: { state: "ready" },
      extension: {
        state: "offline",
        selection: { state: "selected_offline", addonVersion: "0.2.35" },
      },
    });
    const launched = await expectStatus(launch(test.browser), 200);
    const code = launched.body["pairingCode"];
    expect(code).toMatch(/^\d{6}$/);
    expect(test.launches).toEqual([{ startup: expect.objectContaining({ pairingCode: code }) }]);
    expect(await persisted()).toMatchObject({
      pairing: { targetSession: null, addonVersion: null },
      pendingLaunch: { code },
    });

    const updated = windowClient(test, QA, "0.2.43");
    const paired = await pairWindow(test, updated, code);
    updated.bearer = String(paired.body["accessToken"]);
    await expectStatus(pollWindow(test, updated, blankDocument), 200);
    expect(await status(test.browser)).toMatchObject({
      extension: {
        state: "online",
        protectsPersonalWork: true,
        selection: {
          state: "selected_online",
          sessionId: QA,
          addonVersion: "0.2.43",
        },
      },
    });
    expect(await persisted()).toMatchObject({
      pairing: { targetSession: QA, addonVersion: "0.2.43" },
      pendingLaunch: null,
    });
  });

  it.each([
    { title: "没选定窗口时开练不排队，也不再拉起一扇新窗口", paired: true },
    { title: "还没配对就开练，直接要求先选窗口，不拉起 Blender", paired: false },
  ])("$title", async ({ paired }) => {
    const test = await harness();
    let attemptId: string;
    let before = 0;
    if (paired) {
      ({ attemptId } = await openConnectedExercise(test));
      before = test.launches.length;
      await expectStatus(launch(test.browser), 200);
      await settle();
    } else {
      await test.browser.bootstrap();
      const created = await createAttempt(test.browser);
      attemptId = String(created.body["attemptId"]);
    }

    await expectSelectionError(test, attemptId, "open_exercise", "selection_required");
    if (!paired) {
      expect(test.launches).toHaveLength(0);
      return;
    }
    // 多出来的一次是准备页的显式启动。
    expect(test.launches.length).toBe(before + 1);
    expect(test.launches.at(-1)?.exercisePath).toBeUndefined();
    expect((await selectionOf(test.browser))["state"]).toBe("waiting");
  });

  it("显式启动失败时保留现有选定，一次性码作废，可以就地重试", async () => {
    const test = await harness();
    const { attemptId } = await openConnectedExercise(test);
    test.failLaunch();

    const failed = await expectStatus(launch(test.browser), 503);
    expectErrorCode(failed, "blender_unavailable");

    // 起不来就什么都没换：学生原来那扇窗口仍是选定窗口，课不用重来。
    const selection = await selectionOf(test.browser);
    expect(selection["sessionId"]).toBe(PAIRED_SESSION);
    expect(selection["state"]).toBe("selected_online");
    await expectStatus(queueCommand(test.browser, attemptId, nextId(), "open_exercise"), 202);
  });

  it("启动进行中再点一次：不拉第二扇，第二个请求被挡", async () => {
    const test = await harness();
    await test.browser.bootstrap();
    test.holdLaunch();
    const first = launch(test.browser);
    await settle();

    const second = await expectStatus(launch(test.browser), 409);
    expectErrorCode(second, "extension_busy");

    test.releaseLaunch();
    const done = await first;
    expect(done.status).toBe(200);
    expect(test.launches).toHaveLength(1);
  });

  it("新窗口没来兑换时，旧窗口接入即恢复选定，练习照旧可读", async () => {
    const test = await harness();
    const { attemptId, exercisePath } = await openConnectedExercise(test);

    await expectStatus(launch(test.browser), 200);
    expect(await selectionOf(test.browser)).toMatchObject({ state: "waiting" });

    // 没有 409：此刻没有选定窗口，接入不需要确认。
    const back = windowClient(test, PAIRED_SESSION);
    const attached = await expectStatus(
      attach(test, back, PAIRED_SESSION, exerciseDocument(exercisePath)),
      200,
    );
    expect((attached.body["selected"] as Record<string, unknown>)["sessionId"]).toBe(
      PAIRED_SESSION,
    );

    expect(await selectionOf(test.browser)).toMatchObject({ state: "selected_online" });
    const attempt = await expectStatus(test.browser.get(`/attempts/${attemptId}`), 200);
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
    const polled = await expectStatus(pollWindow(test, modern, blankDocument), 200);
    expect(polled.body).toMatchObject({ command: null, superseded: false });

    await expectSelectionError(test, attemptId, "open_exercise", "selection_required");

    // 学生点了「接入此窗口」之后，配对切成有会话的那种，开练恢复。
    const attached = await expectStatus(
      attach(test, modern, QA, blankDocument, { confirm: true }),
      200,
    );
    modern.bearer = String(attached.body["accessToken"]);
    await expectStatus(queueCommand(test.browser, attemptId, nextId(), "open_exercise"), 202);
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
