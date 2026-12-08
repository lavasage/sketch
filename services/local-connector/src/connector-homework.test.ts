import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import lightUnit from "../../../docs/design/levels/light-unit.levels.json" with { type: "json" };
import { blankDocument, type Harness, courseTemplateBytes, grayPng, harness, nextId, openConnectedExercise, settle, snapshotFor } from "./connector.test-helpers.ts";
import type { ConnectorState } from "./store.ts";
import { CLASSROOM_ADDON_VERSION } from "./protocol.ts";

function solvedShadow(opened: { sessionId: string; attemptId: string }) {
  const level = lightUnit.levels[0]!;
  const initial = snapshotFor(opened.sessionId, opened.attemptId);
  const originalObjects = initial["objects"] as Record<string, object>;
  const objects = Object.fromEntries(["key-light", "camera-main", "shape-cube", "shape-sphere"].map((role) => [
    role, { ...originalObjects[role], ...Object.entries(level.scene.overrides).find(([id]) => id === role)?.[1] },
  ]));
  return {
    ...initial,
    objects: { ...objects, "key-light": { ...objects["key-light"], ...level.solution["key-light"] } },
  };
}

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
        document: blankDocument,
      });
      expect(heartbeat.status).toBe(200);
    }

    const queued = await test.browser.call(
      "POST",
      `/local-blender/v1/attempts/${attemptId}/commands`,
      { commandId: nextId(), type: "open_exercise", lessonId },
    );
    expect(queued.status).toBe(202);
    await settle();
    const polled = await test.extension.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      document: blankDocument,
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
    options?: {
      withFrame?: boolean;
      height?: number;
      stepId?: string;
      lightType?: "POINT" | "AREA";
      intentId?: string;
      cameraLens?: number;
      snapshot?: Record<string, unknown>;
      regions?: { columns: number; rows: number; tiles: string };
    },
  ): Promise<{ commandId: string; bytes: number }> {
    const commandId = nextId();
    const queued = await test.browser.call(
      "POST",
      `/local-blender/v1/attempts/${opened.attemptId}/commands`,
      { commandId, type: "read_scene", ...(options?.stepId ? { stepId: options.stepId } : {}),
        ...(options?.intentId ? { intentId: options.intentId } : {}) },
    );
    expect(queued.status).toBe(202);
    const polled = await test.extension.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      document: opened.document,
    });
    expect(polled.status).toBe(200);
    const command = polled.body["command"] as Record<string, unknown>;
    if (options?.regions) expect(command["annotationCapture"]).toBe(true);
    const png = grayPng(1200, options?.height ?? 900);
    let result: Record<string, unknown> = {
      snapshot: {
        ...(options?.snapshot ?? snapshotFor(opened.sessionId, opened.attemptId)),
        ...(options?.cameraLens ? {
          viewport: "CAMERA", cameras: { "camera-main": { aspect: 1, lens: options.cameraLens, sensorWidth: 36 } },
        } : {}),
        ...(options?.lightType ? { lights: { "key-light": {
          type: options.lightType, energy: 40, color: [1, 1, 1], size: options.lightType === "POINT" ? 0.005 : 0.35,
        } } } : {}),
      },
    };
    if (options?.withFrame !== false) {
      const framePath = String(command["framePath"]);
      await mkdir(join(test.dataDir, "student-cache", "frames", opened.attemptId), { recursive: true });
      await writeFile(framePath, png);
      result = {
        ...result,
        frame: {
          path: framePath,
          width: 1200,
          height: options?.height ?? 900,
          bytes: png.length,
          captureMs: 180,
          ...(options?.cameraLens ? { source: "viewport_area", status: "ok" } : {}),
          ...(options?.regions ? {
            source: "viewport_area", status: "ok", annotationRegions: options.regions,
          } : {}),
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

  it.each([
    { name: "选中台面静物", selectedRole: "shape-cube", passed: true, submittedStars: 0 },
    { name: "未选中", selectedRole: null, passed: false, submittedStars: 0 },
    { name: "选中非台面物件", selectedRole: "wall-right", passed: false, submittedStars: 0 },
    { name: "缺快照", selectedRole: null, missing: "snapshot", passed: false, submittedStars: 0 },
    { name: "缺点选记录", selectedRole: null, missing: "observation", passed: false, submittedStars: 0 },
    { name: "缺选中角色", selectedRole: null, missing: "selectedRole", passed: false, submittedStars: 0 },
    { name: "缺台面静物清单", selectedRole: null, missing: "objects", passed: false, submittedStars: 0 },
    { name: "只篡改星级", selectedRole: "shape-cube", passed: true, submittedStars: 5 },
  ])("认一认归档并与画册及落盘成绩一致：$name", async ({ selectedRole, missing, passed, submittedStars }) => {
    const test = await harness({ withRoomTemplates: true });
    const lessonId = "studio-02-identify";
    const stepId = "select";
    const opened = await openAnother(test, lessonId);
    const objects = [{ role: "shape-cube", name: "方体" }, { role: "shape-cone", name: "圆锥" }];
    const snapshot = snapshotFor(opened.sessionId, opened.attemptId);
    const { commandId } = await check(test, opened, {
      stepId,
      snapshot: missing === "observation" ? snapshot : {
        ...snapshot,
        studioObservation: { objects, selectedRole: selectedRole === "wall-right" ? null : selectedRole },
      },
    });

    if (missing === "snapshot" || missing === "selectedRole" || missing === "objects" || selectedRole === "wall-right") {
      // 当前插件用 null 表示非台面物件。旧存档可能保留原角色或缺字段，直接构造旧回执以测试归档复核。
      await test.connector["ctx"].store.mutate((state) => {
        const result = state.commands[commandId]!.result!;
        if (missing === "snapshot") {
          delete result["snapshot"];
        } else {
          result["snapshot"] = {
            ...snapshot,
            studioObservation: {
              ...(missing === "objects" ? {} : { objects }),
              ...(missing === "selectedRole" ? {} : { selectedRole }),
            },
          };
        }
      });
    }

    const request = {
      homeworkId: commandId, commandId, lessonId, stepId,
      score: 1, passed: true, stars: submittedStars, terms: [{ id: "names", hit: 1 }],
    };
    const expected = {
      stepId, score: Number(passed), passed, stars: 0,
      terms: missing ? null : [{ id: "names", hit: Number(passed) }],
    };
    const saved = await archive(test, opened.attemptId, request);
    expect(saved.status, JSON.stringify(saved.body)).toBe(201);
    expect(saved.body).toMatchObject({ ...expected, imageState: "ready" });
    expect((await archive(test, opened.attemptId, request)).body).toEqual(saved.body);

    await test.browser.bootstrap();
    const portfolio = await test.browser.call("GET", `/local-blender/v1/homework?lessonId=${lessonId}`);
    const detail = await test.browser.call("GET", `/local-blender/v1/homework/${commandId}`);
    expect(portfolio.status).toBe(200);
    expect(portfolio.body["homework"]).toEqual([saved.body]);
    expect(detail.status).toBe(200);
    expect(detail.body).toEqual(saved.body);
    const state = JSON.parse(await readFile(join(test.dataDir, "state.json"), "utf8")) as ConnectorState;
    expect(state.homework[commandId]).toMatchObject(expected);
  });

  it.each([
    ["达标快照原样通过", true, 1, 3],
    ["未达标快照无法归档伪造满分", false, 0, 0],
  ] as const)("%s", async (_name, passed, score, stars) => {
    const test = await harness({ withCourseTemplate: true });
    const opened = await openAnother(test, "light-01-shadow-tile");
    const { commandId } = await check(test, opened, {
      ...(passed ? { snapshot: solvedShadow(opened) } : {}),
    });
    const fullMarks = [{ id: "cover", hit: 1 }, { id: "tip-band", hit: 1 }];
    const saved = await archive(test, opened.attemptId, {
      homeworkId: commandId, commandId, score: 1, stars: 3, passed: true, terms: fullMarks,
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(201);
    expect(saved.body).toMatchObject({
      passed, score, stars, imageState: "ready",
      terms: passed ? fullMarks : [
        ...fullMarks.map(({ id }) => ({ id, hit: 0 })),
        { id: "key-power", label: "主光亮着", hit: 0 },
      ],
    });
    const reread = await test.browser.call("GET", `/local-blender/v1/homework/${commandId}`);
    expect(reread.body).toMatchObject({ passed, score, stars, terms: saved.body["terms"] });
  });

  it("主光熄灭时复核拒绝满分，并归档可执行的分项提示", async () => {
    const test = await harness({ withCourseTemplate: true });
    const opened = await openAnother(test, "light-01-shadow-tile");
    const scene = {
      ...solvedShadow(opened),
      lights: { "key-light": { type: "AREA", energy: 0, color: [1, 1, 1], size: 0.075 } },
    };
    const { commandId } = await check(test, opened, { snapshot: scene });
    const saved = await archive(test, opened.attemptId, {
      homeworkId: commandId, commandId, score: 1, passed: true,
      terms: [{ id: "key-power", hit: 1 }],
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(201);
    expect(saved.body).toMatchObject({
      passed: false, stars: 0,
      terms: expect.arrayContaining([{
        id: "key-power", hit: 0, label: "主光亮着", advice: expect.stringContaining("40 W"),
      }]),
    });
    const reread = await test.browser.call("GET", `/local-blender/v1/homework/${commandId}`);
    expect(reread.body).toMatchObject({ terms: saved.body["terms"] });
  });

  it.each([
    ["light-06-real-source", "window", "desk-lamp"],
    ["light-07-contrast", "soft", "strong"],
  ] as const)("%s 将选中的风格与相机原图绑在同次检查，旧档仍可读取", async (lessonId, initial, other) => {
    const test = await harness({ withRoomTemplates: true });
    const opened = await openAnother(test, lessonId);
    const root = `/local-blender/v1/attempts/${opened.attemptId}`;
    const archiveStyle = async (intentId?: string, cameraLens = 45) => {
      const { commandId } = await check(test, opened, { stepId: lessonId, cameraLens, ...(intentId && { intentId }) });
      const saved = await archive(test, opened.attemptId, {
        commandId, homeworkId: commandId, lessonId, stepId: lessonId, passed: true, score: 1, intentId: "untrusted",
      });
      expect(saved.status, JSON.stringify(saved.body)).toBe(201);
      expect(saved.body["intentId"]).toBe(intentId);
      expect(saved.body["cameraView"]).toEqual(expect.any(String));
      return { commandId, cameraView: saved.body["cameraView"] };
    };
    const legacy = await archiveStyle();
    const first = await archiveStyle(initial);
    const second = await archiveStyle(other);
    expect(second.cameraView).toBe(first.cameraView);
    expect(legacy.cameraView).toBe(first.cameraView);
    expect((await archiveStyle(initial, 75)).cameraView).not.toBe(first.cameraView);
    const enqueue = (commandId: string, intentId: string) => test.browser.call("POST", root + "/commands", {
      commandId, type: "read_scene", stepId: lessonId, intentId,
    });
    expect((await enqueue(first.commandId, other)).status).toBe(409);
    expect((await enqueue(nextId(), "unknown")).status).toBe(400);
    const items = (await test.browser.call("GET", "/local-blender/v1/homework?lessonId=" + lessonId)).body["homework"] as Record<string, unknown>[];
    expect(items.find(row => row["commandId"] === legacy.commandId)?.["intentId"]).toBeUndefined();
    expect(items.find(row => row["commandId"] === second.commandId)?.["intentId"]).toBe(other);
  });

  it("灯型对照只从本副本已检查的点光回执取证，跳过开练初值", async () => {
    const test = await harness({ withRoomTemplates: true });
    const opened = await openAnother(test, "light-04-kinds");
    const receipt = async (id: string) => {
      const response = await test.browser.call("GET", `/local-blender/v1/attempts/${opened.attemptId}/commands/${id}`);
      return response.body["result"] as { pointShadowCommandId?: string };
    };
    const measure = async (lightType: "POINT" | "AREA") =>
      (await check(test, opened, { lightType, withFrame: false })).commandId;
    expect((await receipt(await measure("AREA"))).pointShadowCommandId).toBeUndefined();
    const hard = await measure("POINT");
    expect((await receipt(hard)).pointShadowCommandId).toBe(hard);
    expect((await receipt(await measure("AREA"))).pointShadowCommandId).toBe(hard);
  });

  it.each([
    { lessonId: "light-04-three-planes", stepId: "mark-planes", labels: ["亮面", "灰面", "暗面", "投影"] },
    { lessonId: "space-04-mark-layers", stepId: "space-04-mark-layers", labels: ["前景", "中景", "后景"] },
  ])("$lessonId 按所见区域和原图存档，拒绝错区、叠点与已换的画面", async ({ lessonId, stepId, labels }) => {
    const test = await harness({ withRoomTemplates: true, withStructureTemplates: true });
    if (test.extension.identity) test.extension.identity.addonVersion = CLASSROOM_ADDON_VERSION;
    const connected = await openConnectedExercise(test, { lessonId });
    const opened = {
      ...connected, document: { path: connected.exercisePath, template: { templateId: "light", templateVersion: 1 } },
    };
    const columns = labels.length;
    const regions = { columns, rows: 1, tiles: labels.map((_, i) => String(i + 1)).join("") };
    const frameOf = async (commandId: string) => {
      const receipt = await test.browser.call("GET", `/local-blender/v1/attempts/${opened.attemptId}/commands/${commandId}`);
      return (receipt.body["result"] as { frame: { frameId: string; annotationMissing: string[] } }).frame;
    };
    const first = await check(test, opened, { stepId, regions });
    const firstFrame = await frameOf(first.commandId);
    expect(firstFrame.annotationMissing).toEqual([]);
    const second = await check(test, opened, { stepId, regions });
    const secondFrame = await frameOf(second.commandId);
    const marks = labels.map((label, index) => label === "投影"
      ? { label, kind: "rect", at: [(index + 0.5) / columns - 0.08, 0.45], size: [0.16, 0.1] }
      : { label, kind: "point", at: [(index + 0.5) / columns, 0.5] });
    const request = (commandId: string, frameId: string, points = marks) => ({
      homeworkId: commandId, commandId, lessonId, stepId, score: 1, passed: true,
      annotation: { frameId, marks: points },
    });
    const stale = await archive(test, opened.attemptId, request(first.commandId, firstFrame.frameId));
    expect(stale.status).toBe(409);
    const wrongStep = await archive(test, opened.attemptId, { ...request(second.commandId, secondFrame.frameId), stepId: "another-step" });
    expect(wrongStep.status).toBe(409);
    const wrongFrame = await archive(test, opened.attemptId, request(second.commandId, firstFrame.frameId));
    expect(wrongFrame.status).toBe(409);
    const wrong = await archive(test, opened.attemptId, request(second.commandId, secondFrame.frameId, [
      { ...marks[0]!, at: marks[1]!.at }, { ...marks[1]!, at: marks[0]!.at }, ...marks.slice(2),
    ]));
    expect(wrong.status).toBe(422);
    expect(wrong.body["error"]).toMatchObject({ code: "annotation_adjustment", message: expect.stringContaining(labels[0]!) });
    const overlap = await archive(test, opened.attemptId, request(second.commandId, secondFrame.frameId, [
      { ...marks[0]!, at: marks[1]!.at }, ...marks.slice(1),
    ]));
    expect(overlap.status).toBe(422);
    const archiveBody = request(second.commandId, secondFrame.frameId);
    const saved = await archive(test, opened.attemptId, archiveBody);
    expect(saved.status).toBe(201);
    expect(saved.body).toMatchObject({ annotation: archiveBody.annotation, stepId, available: true });
  });

  it("构图非标注步重拍两次，返回新的当前步骤画面，成绩和旧观察次数维持原样", async () => {
    const test = await harness({ withCompositionTemplate: true });
    if (test.extension.identity) test.extension.identity.addonVersion = CLASSROOM_ADDON_VERSION;
    const lessonId = "composition-01-how-big";
    const { attemptId, sessionId, exercisePath } = await openAnother(test, lessonId);
    const attempt = `/local-blender/v1/attempts/${attemptId}`;
    const stepId = "framing";
    const document = { path: exercisePath, template: { templateId: "light", templateVersion: 1 } };

    async function retake(width: number) {
      const commandId = nextId();
      const png = grayPng(width, 90);
      const queued = await test.browser.call("POST", `${attempt}/commands`, {
        commandId, lessonId, stepId, type: "capture_view",
      });
      expect(queued.status).toBe(202);
      const polled = await test.extension.call("POST", "/local-blender/v1/extension/poll", {
        protocolVersion: "0.2", instanceId: test.instanceId, document,
      });
      const command = polled.body["command"] as Record<string, unknown>;
      expect(command).toMatchObject({ commandId, lessonId, type: "capture_view" });
      expect(command["renderPath"]).toBeUndefined();
      const path = String(command["framePath"]);
      await mkdir(join(test.dataDir, "student-cache", "frames", attemptId), { recursive: true });
      await writeFile(path, png);
      const receipt = await test.extension.call("POST", "/local-blender/v1/extension/receipts", {
        protocolVersion: "0.2", instanceId: test.instanceId, sessionId, attemptId, commandId,
        templateId: "light", templateVersion: 1, leaseId: command["leaseId"],
        type: "capture_view", document, outcome: "succeeded",
        result: {
          frame: { path, width, height: 90, bytes: png.length, captureMs: 5, source: "viewport_area", status: "ok" },
          view: { viewRotation: [1, 0, 0, 0], viewLocation: [0, 0, 0], viewDistance: 1 },
        },
      });
      expect(receipt.status).toBe(200);
      const read = await test.browser.call("GET", `${attempt}/commands/${commandId}`);
      const { frame } = read.body["result"] as { frame: { frameUrl: string } };
      expect(frame).toMatchObject({ commandId, lessonId, stepId, width, available: true });
      return frame.frameUrl;
    }
    expect(await retake(120)).not.toBe(await retake(150));
    expect((await test.browser.call("GET", attempt)).body["views"]).toEqual([]);
    expect((await test.browser.call("GET", `${attempt}/homework`)).body["homework"]).toEqual([]);
  });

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
    const first = await check(test, opened, { snapshot: solvedShadow(opened) });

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
    expect(archived.body["stars"]).toBe(3);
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
    const noImage = await check(test, opened, { withFrame: false, snapshot: solvedShadow(opened) });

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
    const snapshot = solvedShadow(opened);
    const first = await check(test, opened, { snapshot });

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
    const second = await check(test, opened, { snapshot });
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
    const third = await check(test, opened, { snapshot });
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
    const first = await check(test, opened, { snapshot: solvedShadow(opened) });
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
