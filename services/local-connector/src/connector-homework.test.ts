import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  archiveHomework, submitRequest, checkScene, courseTemplateBytes, exerciseDocument, expectErrorCode,
  expectStatus, grayPng, harness, nextId, openConnectedExercise, openLessonExercise, pollCommand, pollExtension,
  queueCommand, readState, snapshotFor, solvedShadow, successfulReceipt, writeFrame,
  type CheckSceneOptions, type Harness, type OpenedLesson,
} from "./connector.test-helpers.ts";
import type { ConnectorState } from "./store.ts";
import { CLASSROOM_ADDON_VERSION } from "./protocol.ts";

describe("作业归档 v0.2", () => {
  const archiveOk = async (test: Harness, attemptId: string, body: Record<string, unknown>) =>
    (await expectStatus(archiveHomework(test, attemptId, body), 201)).body;

  const check = (test: Harness, opened: OpenedLesson, options: CheckSceneOptions = {}) =>
    checkScene(test, opened, options);

  it("台灯首次和重复开练下发同一轮廓，只在复核通过后通知对应窗口隐藏", async () => {
    const test = await harness({ withStructureTemplates: true });
    const lessonId = "structure-01-lamp-frame";
    const first = await openLessonExercise(test, lessonId);
    const opened = await openLessonExercise(test, lessonId);
    expect(opened.command["sceneGuide"]).toEqual(first.command["sceneGuide"]);
    const guide = opened.command["sceneGuide"] as {
      radius: number; objects: { role: string; location: number[]; dimensions: number[] }[];
    };
    expect(guide.objects).toHaveLength(3);
    const poll = async () => (await expectStatus(
      pollExtension(test.extension, "0.2", test.instanceId, opened.document), 200,
    )).body["sceneGuidePassed"];
    for (const pass of [false, true]) {
      const added = guide.objects.map((obj, i) => ({
        ...obj, name: obj.role, rotationDeg: [0, 0, 0], parent: i ? "lamp-base" : null,
        dimensions: obj.dimensions.map(v => v * 1.1),
        location: [pass ? .06 : guide.radius + .01, obj.location[1], obj.location[2]! * 1.1],
      }));
      const { commandId } = await check(test, opened, {
        stepId: lessonId, snapshot: { ...snapshotFor(opened.sessionId, opened.attemptId), added },
      });
      const saved = await archiveOk(test, opened.attemptId, {
        homeworkId: commandId, commandId, lessonId, stepId: lessonId, score: 1, passed: true, stars: 1,
      });
      expect(saved["passed"]).toBe(pass);
      expect(await poll()).toEqual(pass ? { passed: true, commandId, exercisePath: opened.exercisePath } : undefined);
      expect(await poll()).toBeUndefined();
    }
  });

  it.each([
    { lessonId: "composition-00-place", kind: "placement" },
    { lessonId: "space-01-layers", kind: "layers" },
  ])("$lessonId 开练下发参照，只有合格的检查才回执隐藏", async ({ lessonId, kind }) => {
    const test = await harness({ withCompositionTemplate: true, withRoomTemplates: true, withStructureTemplates: true });
    if (test.extension.identity) test.extension.identity.addonVersion = CLASSROOM_ADDON_VERSION;
    const opened = await openLessonExercise(test, lessonId);
    const guide = opened.command["sceneGuide"] as {
      kind: string; objects: { role: string; primitive: string; location: number[]; dimensions?: number[] }[];
    };
    expect(guide.kind).toBe(kind);
    const initial = snapshotFor(opened.sessionId, opened.attemptId);
    const camera = {
      location: [0, -1, .45], rotationQuaternion: [Math.SQRT1_2, Math.SQRT1_2, 0, 0], scale: [1, 1, 1],
    };
    for (const valid of [false, true]) {
      const added = guide.objects.map(({ role, primitive, location, dimensions }, index) => ({
        name: role, role, primitive, location, tableLocation: location,
        dimensions: dimensions ?? [.12, .12, .12], rotationDeg: [0, 0, 0],
        tableBounds: { min: [0, 0, index === 0 && !valid ? .05 : 0], max: [1, 1, 1] },
      }));
      const { commandId } = await check(test, opened, {
        lessonId, stepId: lessonId, withFrame: false,
        snapshot: { ...initial, added, objects: { ...initial.objects as object, "camera-main": camera } },
      });
      const saved = await archiveOk(test, opened.attemptId, {
        homeworkId: commandId, commandId, lessonId, stepId: lessonId, score: 1, passed: true, stars: 1,
      });
      expect(saved["passed"]).toBe(valid);
      const poll = await expectStatus(pollExtension(test.extension, "0.2", test.instanceId, opened.document), 200);
      expect(poll.body["sceneGuidePassed"]).toEqual(valid
        ? { passed: true, commandId, exercisePath: opened.exercisePath }
        : undefined);
    }
  });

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
    const opened = await openLessonExercise(test, lessonId);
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
      // 旧存档可能保留原角色或缺字段，直接构造旧回执以测试归档复核。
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
      homeworkId: commandId, commandId, lessonId, stepId, score: 1, passed: true, stars: submittedStars,
      terms: [{ id: "names", hit: 1 }],
    };
    const expected = { stepId, score: Number(passed), passed, stars: 0, terms: missing ? null : [{ id: "names", hit: Number(passed) }] };
    const saved = await archiveOk(test, opened.attemptId, request);
    expect(saved).toMatchObject({ ...expected, imageState: "ready" });
    expect((await archiveHomework(test, opened.attemptId, request)).body).toEqual(saved);

    await test.browser.bootstrap();
    const portfolio = await test.browser.get(`/homework?lessonId=${lessonId}`);
    const detail = await test.browser.get(`/homework/${commandId}`);
    expect([portfolio.status, detail.status]).toEqual([200, 200]);
    expect(portfolio.body["homework"]).toEqual([saved]);
    expect(detail.body).toEqual(saved);
    const state = await readState<ConnectorState>(test);
    expect(state.homework[commandId]).toMatchObject(expected);
  });

  it.each([
    ["达标快照原样通过", true, 1, 3],
    ["未达标快照无法归档伪造满分", false, 0, 0],
  ] as const)("%s", async (_name, passed, score, stars) => {
    const test = await harness({ withCourseTemplate: true });
    const opened = await openLessonExercise(test, "light-01-shadow-tile");
    const { commandId } = await check(test, opened, { ...(passed ? { snapshot: solvedShadow(opened) } : {}) });
    const fullMarks = [{ id: "cover", hit: 1 }, { id: "tip-band", hit: 1 }];
    const saved = await archiveOk(test, opened.attemptId, {
      homeworkId: commandId, commandId, score: 1, stars: 3, passed: true, terms: fullMarks,
    });
    expect(saved).toMatchObject({
      passed, score, stars, imageState: "ready",
      terms: passed ? fullMarks : [
        ...fullMarks.map(({ id }) => ({ id, hit: 0 })),
        { id: "key-power", label: "主光亮着", hit: 0 },
      ],
    });
    const reread = await test.browser.get(`/homework/${commandId}`);
    expect(reread.body).toMatchObject({ passed, score, stars, terms: saved["terms"] });
  });

  it("主光熄灭时复核拒绝满分，并归档可执行的分项提示", async () => {
    const test = await harness({ withCourseTemplate: true });
    const opened = await openLessonExercise(test, "light-01-shadow-tile");
    const scene = {
      ...solvedShadow(opened),
      lights: { "key-light": { type: "AREA", energy: 0, color: [1, 1, 1], size: 0.075 } },
    };
    const { commandId } = await check(test, opened, { snapshot: scene });
    const saved = await archiveOk(test, opened.attemptId, {
      homeworkId: commandId, commandId, score: 1, passed: true, terms: [{ id: "key-power", hit: 1 }],
    });
    expect(saved).toMatchObject({
      passed: false, stars: 0,
      terms: expect.arrayContaining([{
        id: "key-power", hit: 0, label: "主光亮着", advice: expect.stringContaining("40 W"),
      }]),
    });
    const reread = await test.browser.get(`/homework/${commandId}`);
    expect(reread.body).toMatchObject({ terms: saved["terms"] });
  });

  it.each([
    ["light-06-real-source", "window", "desk-lamp"],
    ["light-07-contrast", "soft", "strong"],
  ] as const)("%s 将选中的风格与相机原图绑在同次检查，旧档仍可读取", async (lessonId, initial, other) => {
    const test = await harness({ withRoomTemplates: true });
    const opened = await openLessonExercise(test, lessonId);
    const root = `/local-blender/v1/attempts/${opened.attemptId}`;
    const archiveStyle = async (intentId?: string, cameraLens = 45) => {
      const { commandId } = await check(test, opened, { stepId: lessonId, cameraLens, ...(intentId && { intentId }) });
      const saved = await archiveOk(test, opened.attemptId, {
        commandId, homeworkId: commandId, lessonId, stepId: lessonId, passed: true, score: 1, intentId: "untrusted",
      });
      expect(saved["intentId"]).toBe(intentId);
      expect(saved["cameraView"]).toEqual(expect.any(String));
      return { commandId, cameraView: saved["cameraView"] };
    };
    const legacy = await archiveStyle();
    const first = await archiveStyle(initial);
    const second = await archiveStyle(other);
    expect([second.cameraView, legacy.cameraView]).toEqual([first.cameraView, first.cameraView]);
    expect((await archiveStyle(initial, 75)).cameraView).not.toBe(first.cameraView);
    const enqueue = (commandId: string, intentId: string) =>
      test.browser.call("POST", root + "/commands", { commandId, type: "read_scene", stepId: lessonId, intentId });
    await expectStatus(enqueue(first.commandId, other), 409);
    await expectStatus(enqueue(nextId(), "unknown"), 400);
    const items = (await test.browser.get("/homework?lessonId=" + lessonId)).body["homework"] as Record<string, unknown>[];
    expect(items.find(row => row["commandId"] === legacy.commandId)?.["intentId"]).toBeUndefined();
    expect(items.find(row => row["commandId"] === second.commandId)?.["intentId"]).toBe(other);
  });

  it("记录点光后，面光过小和重新检查都保留同一张硬影", async () => {
    const test = await harness({ withRoomTemplates: true });
    const lessonId = "light-04-kinds";
    const opened = await openLessonExercise(test, lessonId);
    const save = async (type: string, size: number) => {
      const snapshot = {
        ...snapshotFor(opened.sessionId, opened.attemptId),
        lights: { "key-light": { type, size, energy: 40, color: [1,1,1], location: [-.45,-.48,.735] } },
        added: [{ name: "方体", role: "subject-cube", primitive: "cube", location: [-.3,.105,.12], dimensions: [.24,.24,.24], rotationDeg: [0,0,0] }],
      };
      const { commandId } = await check(test, opened, { stepId: lessonId, cameraLens: 45, snapshot });
      return archiveOk(test, opened.attemptId, {
        commandId, homeworkId: commandId, lessonId, stepId: lessonId, passed: true, score: 1,
        terms: [{ id: "point", hit: 1 }, { id: "area", hit: 1 }],
      });
    };
    const point = await save("POINT", .01);
    const pointShadowCommandId = point["commandId"];
    expect(point).toMatchObject({ passed: false, pointShadowCommandId });
    expect(await save("AREA", .1)).toMatchObject({ passed: false, pointShadowCommandId });
    expect(await save("AREA", .3)).toMatchObject({ passed: true, pointShadowCommandId });
    expect((await test.browser.get(`/homework/${pointShadowCommandId}`)).body["imageState"]).toBe("ready");
  });

  it("灯型对照只从本副本已检查的点光回执取证，跳过开练初值", async () => {
    const test = await harness({ withRoomTemplates: true });
    const opened = await openLessonExercise(test, "light-04-kinds");
    const receipt = async (id: string) =>
      ((await test.browser.get(`/attempts/${opened.attemptId}/commands/${id}`)).body["result"] as {
        pointShadowCommandId?: string;
      });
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
    const opened = { ...connected, document: exerciseDocument(connected.exercisePath, false) };
    const columns = labels.length;
    const regions = { columns, rows: 1, tiles: labels.map((_, i) => String(i + 1)).join("") };
    const frameOf = async (commandId: string) => ((await test.browser.get(`/attempts/${opened.attemptId}/commands/${commandId}`))
      .body["result"] as { frame: { frameId: string; annotationMissing: string[] } }).frame;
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
    await expectStatus(archiveHomework(test, opened.attemptId, request(first.commandId, firstFrame.frameId)), 409);
    await expectStatus(archiveHomework(test, opened.attemptId,
      { ...request(second.commandId, secondFrame.frameId), stepId: "another-step" }), 409);
    await expectStatus(archiveHomework(test, opened.attemptId, request(second.commandId, firstFrame.frameId)), 409);
    const wrong = await expectStatus(archiveHomework(test, opened.attemptId,
      request(second.commandId, secondFrame.frameId, [
        { ...marks[0]!, at: marks[1]!.at }, { ...marks[1]!, at: marks[0]!.at }, ...marks.slice(2),
      ])), 422);
    expect(wrong.body["error"]).toMatchObject({ code: "annotation_adjustment", message: expect.stringContaining(labels[0]!) });
    await expectStatus(archiveHomework(test, opened.attemptId,
      request(second.commandId, secondFrame.frameId, [{ ...marks[0]!, at: marks[1]!.at }, ...marks.slice(1)])), 422);
    const archiveBody = request(second.commandId, secondFrame.frameId);
    const saved = await expectStatus(archiveHomework(test, opened.attemptId, archiveBody), 201);
    expect(saved.body).toMatchObject({ annotation: archiveBody.annotation, stepId, available: true });
  });

  it("构图非标注步重拍两次，返回新的当前步骤画面，成绩和旧观察次数维持原样", async () => {
    const test = await harness({ withCompositionTemplate: true });
    if (test.extension.identity) test.extension.identity.addonVersion = CLASSROOM_ADDON_VERSION;
    const lessonId = "composition-01-how-big";
    const { attemptId, sessionId, exercisePath } = await openLessonExercise(test, lessonId);
    const attempt = `/local-blender/v1/attempts/${attemptId}`;
    const stepId = "framing";
    const document = exerciseDocument(exercisePath, false);

    async function retake(width: number) {
      const commandId = nextId();
      const png = grayPng(width, 90);
      await expectStatus(test.browser.call("POST", `${attempt}/commands`, {
        commandId, lessonId, stepId, type: "capture_view",
      }), 202);
      const command = await pollCommand(test, "0.2", document);
      expect(command).toMatchObject({ commandId, lessonId, type: "capture_view" });
      expect(command["renderPath"]).toBeUndefined();
      const { path } = await writeFrame(command, width, 90);
      await expectStatus(test.extension.post("/extension/receipts", {
        protocolVersion: "0.2", instanceId: test.instanceId, sessionId, attemptId, commandId,
        templateId: "light", templateVersion: 1, leaseId: command["leaseId"],
        type: "capture_view", document, outcome: "succeeded",
        result: {
          frame: { path, width, height: 90, bytes: png.length, captureMs: 5, source: "viewport_area", status: "ok" },
          view: { viewRotation: [1, 0, 0, 0], viewLocation: [0, 0, 0], viewDistance: 1 },
        },
      }), 200);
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
  const switchTo = (test: Harness, opened: OpenedLesson) =>
    expectStatus(pollExtension(test.extension, "0.2", test.instanceId, opened.document), 200);
  it("检查拿到分数就存成一条作业，图另存一份并能取回", async () => {
    const test = await harness({ withCourseTemplate: true });
    const opened = await openLessonExercise(test, "light-01-shadow-tile");
    const first = await check(test, opened, { snapshot: solvedShadow(opened) });

    const archived = await expectStatus(archiveHomework(test, opened.attemptId, {
      homeworkId: nextId(), commandId: first.commandId, lessonId: "light-01-shadow-tile",
      score: 0.87, stars: 2, passed: true,
    }), 201);
    expect(archived.body).toMatchObject({
      attemptId: opened.attemptId, lessonId: "light-01-shadow-tile", commandId: first.commandId,
      score: 0.87, stars: 3, passed: true, imageState: "ready",
      image: { width: 1200, height: 900, bytes: first.bytes },
    });
    const image = archived.body["image"] as Record<string, unknown>;

    const fetched = await expectStatus(fetch(`${test.base}${String(image["url"])}`, {
      headers: { cookie: test.browser.cookie ?? "" },
    }), 200);
    expect(fetched.headers.get("content-type")).toBe("image/png");
    expect((await fetched.arrayBuffer()).byteLength).toBe(first.bytes);

    const list = await expectStatus(test.browser.get(`/attempts/${opened.attemptId}/homework`), 200);
    const items = list.body["homework"] as Record<string, unknown>[];
    expect(items.map((row) => row["homeworkId"])).toEqual([archived.body["homeworkId"]]);

    const byLesson = await expectStatus(test.browser.get("/homework?lessonId=light-01-shadow-tile"), 200);
    expect([byLesson.body["lessonId"], (byLesson.body["homework"] as unknown[]).length]).toEqual(
      ["light-01-shadow-tile", 1],
    );

    const detail = await expectStatus(test.browser.get(`/homework/${String(archived.body["homeworkId"])}`), 200);
    expect(detail.body["homeworkId"]).toBe(archived.body["homeworkId"]);
  });

  it("重复检查只轮换同一结果的实机图，保留成绩与另一种结果", async () => {
    const test = await harness({ withCourseTemplate: true });
    const lessonId = "light-01-shadow-tile";
    const opened = await openLessonExercise(test, lessonId);
    for (const pass of [false, true, false, true]) {
      const { commandId } = await check(test, opened, {
        cameraLens: 50, ...(pass ? { snapshot: solvedShadow(opened) } : {}),
      });
      const saved = await archiveOk(test, opened.attemptId, {
        homeworkId: commandId, commandId, lessonId, score: Number(pass), passed: pass,
      });
      expect(saved["passed"]).toBe(pass);
    }
    const result = await test.browser.get("/homework?lessonId=" + lessonId);
    const rows = result.body["homework"] as { available: boolean; passed: boolean }[];
    expect(rows.map(row => row.passed)).toEqual([true, false, true, false]);
    expect(rows.map(row => row.available)).toEqual([true, true, false, false]);
  });

  it("同一次检查只归档一次，同一作业号重试是幂等的", async () => {
    const test = await harness({ withCourseTemplate: true });
    const opened = await openLessonExercise(test, "light-01-shadow-tile");
    const first = await check(test, opened);
    const homeworkId = nextId();
    const body = { homeworkId, commandId: first.commandId, lessonId: "light-01-shadow-tile", score: 0.5, passed: false };

    const created = await expectStatus(archiveHomework(test, opened.attemptId, body), 201);
    const replayed = await expectStatus(archiveHomework(test, opened.attemptId, { ...body, score: 0.5 }), 201);
    expect(replayed.body["savedAt"]).toBe(created.body["savedAt"]);
    expect(replayed.body["homeworkId"]).toBe(homeworkId);

    expect(((await test.browser.get("/homework?lessonId=light-01-shadow-tile")).body["homework"] as unknown[]).length).toBe(1);

    // 换一个作业号再来一次，就是重复归档同一次检查。
    const again = await expectStatus(archiveHomework(test, opened.attemptId, { ...body, homeworkId: nextId() }), 409);
    expectErrorCode(again, "request_conflict");
  });

  it("合法缺图仍保留成绩并标 missing，旧提交不并入我的作业", async () => {
    const test = await harness({ withCourseTemplate: true });
    const opened = await openLessonExercise(test, "light-01-shadow-tile");
    const noImage = await check(test, opened, { withFrame: false, snapshot: solvedShadow(opened) });

    const archived = await expectStatus(archiveHomework(test, opened.attemptId, {
      homeworkId: nextId(), commandId: noImage.commandId, lessonId: "light-01-shadow-tile", score: 0.33, passed: false,
    }), 201);
    expect(archived.body["imageState"]).toBe("missing");
    expect(archived.body["image"]).toBeNull();
    expect(archived.body["score"]).toBe(0.33);

    await expectStatus(fetch(
      `${test.base}/local-blender/v1/homework/${String(archived.body["homeworkId"])}/image.png`,
      { headers: { cookie: test.browser.cookie ?? "" } },
    ), 404);

    // 旧提交走原接口，不往作业列表里塞一条。
    await expectStatus(submitRequest(test, opened.attemptId, "主光移到右侧。"), 202);
    const command = await pollCommand(test, "0.2", opened.document);
    await writeFile(String(command["artifactPath"]), "saved");
    await expectStatus(successfulReceipt(
      test, "0.2", opened, command, "save_submission", opened.document,
      { snapshot: snapshotFor(opened.sessionId, opened.attemptId) },
    ), 200);
    expect(((await test.browser.get("/submissions")).body["submissions"] as unknown[]).length).toBe(1);
    expect(((await test.browser.get("/homework?lessonId=light-01-shadow-tile")).body["homework"] as unknown[]).length).toBe(1);
  });

  it("错练习、错关卡与没成功的回执都拒绝归档", async () => {
    const test = await harness({ withCourseTemplate: true });
    await writeFile(join(test.templatesDir, "unit-studio.blend"), courseTemplateBytes);
    const light = await openLessonExercise(test, "light-01-shadow-tile");
    const lightCheck = await check(test, light);
    // 扩展同一时间只开着一份副本：打开画室后再滚回明暗，轮询会把当前文档切回来。
    const studio = await openLessonExercise(test, "studio-01-walk-around");
    const studioCheck = await check(test, studio);
    await switchTo(test, light);

    const request = (commandId: string, lessonId: string, status: number) =>
      expectStatus(archiveHomework(test, light.attemptId, {
        homeworkId: nextId(), commandId, lessonId, score: 1, passed: true,
      }), status);
    // 关卡对不上、练习对不上、没成功的回执都拒绝归档。
    expectErrorCode(await request(lightCheck.commandId, "studio-01-walk-around", 409), "receipt_conflict");
    expectErrorCode(await request(studioCheck.commandId, "light-01-shadow-tile", 409), "receipt_conflict");

    const pendingId = nextId();
    await queueCommand(test.browser, light.attemptId, pendingId, "read_scene");
    await request(pendingId, "light-01-shadow-tile", 409);

    // 不认识的指令与关卡。
    expectErrorCode(await request(nextId(), "light-01-shadow-tile", 404), "command_not_found");
    expectErrorCode(await request(lightCheck.commandId, "volume", 400), "invalid_request");
    await expectStatus(test.browser.get("/homework?lessonId=volume"), 400);
  });

  it("按关卡跨练习倒序，检查图轮转后作业图仍在", async () => {
    const test = await harness({ withCourseTemplate: true });
    const first = await openLessonExercise(test, "light-01-shadow-tile");
    const early = await check(test, first, { height: 700 });
    const earlyHome = await expectStatus(archiveHomework(test, first.attemptId, {
      homeworkId: nextId(), commandId: early.commandId, lessonId: "light-01-shadow-tile", score: 0.2, passed: false,
    }), 201);

    // 再查 12 次，检查图配额（12 张）把最早那张挤掉。
    for (let index = 0; index < 12; index += 1) {
      test.clock.advance(1_000);
      await check(test, first, { height: 800 + index });
    }
    await expectStatus(fetch(
      `${test.base}/local-blender/v1/attempts/${first.attemptId}/frames/${early.commandId}.png`,
      { headers: { cookie: test.browser.cookie ?? "" } },
    ), 404);
    const kept = await expectStatus(fetch(
      `${test.base}${String((earlyHome.body["image"] as Record<string, unknown>)["url"])}`,
      { headers: { cookie: test.browser.cookie ?? "" } },
    ), 200);
    expect((await kept.arrayBuffer()).byteLength).toBe(early.bytes);

    // 同一关重开一份练习，作业要跨 attemptId 汇总并按时间倒序。
    test.clock.advance(1_000);
    const restarted = await openLessonExercise(test, "light-01-shadow-tile", first.attemptId);
    expect(restarted.attemptId).not.toBe(first.attemptId);
    const later = await check(test, restarted);
    const laterHome = await expectStatus(archiveHomework(test, restarted.attemptId, {
      homeworkId: nextId(), commandId: later.commandId, lessonId: "light-01-shadow-tile", score: 1, stars: 3, passed: true,
    }), 201);

    const items = (await test.browser.get("/homework?lessonId=light-01-shadow-tile")).body["homework"] as Record<string, unknown>[];
    expect(items.map((row) => [row["homeworkId"], row["attemptId"]])).toEqual([
      [laterHome.body["homeworkId"], restarted.attemptId],
      [earlyHome.body["homeworkId"], first.attemptId],
    ]);
    expect(((await test.browser.get("/homework?lessonId=studio-01-walk-around")).body["homework"] as unknown[]).length).toBe(0);
  });

  it("判分项明细落库并原样读回，旧作业读 null", async () => {
    const test = await harness({ withCourseTemplate: true });
    const opened = await openLessonExercise(test, "light-01-shadow-tile");
    const snapshot = solvedShadow(opened);
    const first = await check(test, opened, { snapshot });

    const terms = [{ id: "cover", hit: 1, weight: 0.6 }, { id: "tip-band", hit: 0.675, weight: 0.4 }];
    const withTerms = await archiveOk(test, opened.attemptId, {
      homeworkId: nextId(), commandId: first.commandId, lessonId: "light-01-shadow-tile",
      score: 0.87, stars: 2, passed: true, terms,
    });
    expect(withTerms["terms"]).toEqual(terms);

    // weight 是可选展示信息：只给 id 与 hit 也要能存。
    test.clock.advance(1_000);
    const second = await check(test, opened, { snapshot });
    const withoutWeight = await archiveOk(test, opened.attemptId, {
      homeworkId: nextId(), commandId: second.commandId, lessonId: "light-01-shadow-tile",
      score: 0.5, passed: false, terms: [{ id: "cover", hit: 0.5 }],
    });
    expect(withoutWeight["terms"]).toEqual([{ id: "cover", hit: 0.5 }]);

    // 旧作业口径：省略 terms 就读回 null，不补写、不推测。
    test.clock.advance(1_000);
    const third = await check(test, opened, { snapshot });
    const legacy = await archiveOk(test, opened.attemptId, {
      homeworkId: nextId(), commandId: third.commandId, lessonId: "light-01-shadow-tile", score: 0.2, passed: false,
    });
    expect(legacy["terms"]).toBeNull();

    // 列表与详情都带明细，顺序按 savedAt 倒序。
    const items = (await test.browser.get("/homework?lessonId=light-01-shadow-tile")).body["homework"] as Record<string, unknown>[];
    expect(items.map((row) => row["terms"])).toEqual([null, [{ id: "cover", hit: 0.5 }], terms]);

    // 刷新、换会话都不影响：读的是连接器，不是浏览器存储。
    await test.browser.bootstrap();
    const reread = await expectStatus(test.browser.get(`/homework/${String(withTerms["homeworkId"])}`), 200);
    expect(reread.body["terms"]).toEqual(terms);
  });

  it("判分项明细不合法就拒收：重复 id、越界 hit、空数组与未知字段", async () => {
    const test = await harness({ withCourseTemplate: true });
    const opened = await openLessonExercise(test, "light-01-shadow-tile");
    const first = await check(test, opened);
    const base = { commandId: first.commandId, lessonId: "light-01-shadow-tile", score: 0.8, passed: true };

    const invalidTerms = [
      [{ id: "cover", hit: 1 }, { id: "cover", hit: 0.4 }],
      [{ id: "cover", hit: 1.4 }],
      [{ id: "cover", hit: Number.POSITIVE_INFINITY }],
      [],
      [{ id: "Cover", hit: 1 }],
      [{ id: "cover", hit: 1, weight: -0.5 }],
    ];
    for (const [index, terms] of invalidTerms.entries()) {
      const rejected = await expectStatus(archiveHomework(test, opened.attemptId, {
        ...base, homeworkId: nextId(), terms,
      }), 400);
      if (index === 0) expectErrorCode(rejected, "invalid_request");
    }

    // 被拒的请求不留残档。
    expect(((await test.browser.get("/attempts/" + opened.attemptId + "/homework")).body["homework"] as unknown[]).length).toBe(0);
  });

  it("同一 homeworkId 重试时明细不重复追加，明细缺失不覆盖已有值", async () => {
    const test = await harness({ withCourseTemplate: true });
    const opened = await openLessonExercise(test, "light-01-shadow-tile");
    const first = await check(test, opened, { snapshot: solvedShadow(opened) });
    const homeworkId = nextId();
    const terms = [{ id: "cover", hit: 1, weight: 0.6 }, { id: "tip-band", hit: 0.9, weight: 0.4 }];
    const body = {
      homeworkId, commandId: first.commandId, lessonId: "light-01-shadow-tile", score: 0.93, stars: 3, passed: true,
    };

    const created = await expectStatus(archiveHomework(test, opened.attemptId, { ...body, terms }), 201);
    // 幂等重试：即使这次不带 terms，也要原样回第一次那条。
    const retried = await expectStatus(archiveHomework(test, opened.attemptId, body), 201);
    expect(retried.body["terms"]).toEqual(terms);
    expect(retried.body["savedAt"]).toBe(created.body["savedAt"]);

    const list = (await test.browser.get("/homework?lessonId=light-01-shadow-tile")).body["homework"] as Record<string, unknown>[];
    expect(list).toHaveLength(1);
    expect(list[0]?.["terms"]).toEqual(terms);
  });
});
