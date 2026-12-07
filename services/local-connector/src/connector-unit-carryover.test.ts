import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DESKTOP_SESSION as DESKTOP, attachBody, blankDocument, grayPng, harness, nextId, snapshotFor, windowClient } from "./connector.test-helpers.ts";

describe("结构、透视与空间单元跨关承接", () => {
  it("结构单元第 2 关接着第 1 关的副本练，角色表换成本关的", async () => {
    const test = await harness({ withStructureTemplates: true });
    await test.browser.bootstrap();
    const desktop = windowClient(test, DESKTOP, "0.2.12");
    const attached = await desktop.call(
      "POST",
      "/local-blender/v1/extension/attach",
      attachBody(test, DESKTOP, blankDocument, { addonVersion: "0.2.12" }),
    );
    expect(attached.status).toBe(200);
    desktop.bearer = String(attached.body["accessToken"]);

    const first = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
      lessonId: "structure-01-lamp-frame",
    });
    expect(first.status).toBe(200);
    expect(first.body["practiceSource"]).toBe("preset");
    const firstId = String(first.body["attemptId"]);
    // 第一关学生做出来的东西：直接写进副本，模拟他保存过的状态。
    await writeFile(join(test.dataDir, "student-cache", "attempts", firstId, "exercise.blend"), "学生做好的台灯");

    const second = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
      lessonId: "structure-02-jar",
    });
    expect(second.status).toBe(200);
    expect(second.body["practiceSource"]).toBe("previous-lesson");
    const secondId = String(second.body["attemptId"]);
    expect(secondId).not.toBe(firstId);

    const carried = await readFile(
      join(test.dataDir, "student-cache", "attempts", secondId, "exercise.blend"),
      "utf8",
    );
    expect(carried).toBe("学生做好的台灯");
    const setup = JSON.parse(
      await readFile(join(test.dataDir, "student-cache", "attempts", secondId, "setup.json"), "utf8"),
    ) as { objects: { role: string }[] };
    expect(setup.objects.map((item) => item.role)).toEqual(["jar"]);
  });

  it("透视下一关接着观察副本，光的种类只藏住方盒以外的学生物体", async () => {
    const test = await harness({
      withCompositionTemplate: true,
      withStructureTemplates: true,
      withRoomTemplates: true,
    });
    await test.browser.bootstrap();
    const face = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
      lessonId: "perspective-01-face",
    });
    expect(face.status).toBe(200);
    expect(face.body["practiceSource"]).toBe("preset");
    const faceId = String(face.body["attemptId"]);
    await writeFile(join(test.dataDir, "student-cache", "attempts", faceId, "exercise.blend"), "方盒正对");

    const corner = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
      lessonId: "perspective-02-corner",
    });
    expect(corner.status).toBe(200);
    expect(corner.body["practiceSource"]).toBe("previous-lesson");
    const cornerId = String(corner.body["attemptId"]);
    expect(cornerId).not.toBe(faceId);
    expect(await readFile(join(test.dataDir, "student-cache", "attempts", faceId, "exercise.blend"), "utf8")).toBe(
      "方盒正对",
    );
    expect(await readFile(join(test.dataDir, "student-cache", "attempts", cornerId, "exercise.blend"), "utf8")).toBe(
      "方盒正对",
    );

    const kinds = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
      lessonId: "light-04-kinds",
    });
    expect(kinds.status).toBe(200);
    expect(kinds.body["practiceSource"]).toBe("preset");
    const kindsId = String(kinds.body["attemptId"]);
    const isolate = JSON.parse(
      await readFile(join(test.dataDir, "student-cache", "attempts", kindsId, "setup.json"), "utf8"),
    ) as { isolate: string[] };
    expect(isolate.isolate).toEqual(["subject-cube"]);

    const planes = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
      lessonId: "light-04-three-planes",
    });
    expect(planes.status).toBe(200);
    expect(planes.body["practiceSource"]).toBe("preset");
    const planesSetup = JSON.parse(
      await readFile(join(test.dataDir, "student-cache", "attempts", String(planes.body["attemptId"]), "setup.json"), "utf8"),
    ) as { objects: { role: string }[]; isolate: string[] };
    expect(planesSetup.objects.map((item) => item.role)).toEqual(["subject-cube"]);
    expect(planesSetup.isolate).toEqual(["subject-cube"]);

    const source = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
      lessonId: "light-06-real-source",
    });
    expect(source.body["practiceSource"]).toBe("preset");
    const sourceSetup = JSON.parse(
      await readFile(join(test.dataDir, "student-cache", "attempts", String(source.body["attemptId"]), "setup.json"), "utf8"),
    ) as { objects: { role: string }[] };
    expect(sourceSetup.objects.map((item) => item.role)).toEqual(["subject-cube"]);

    const glass = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
      lessonId: "material-04-glass",
    });
    expect(glass.status).toBe(200);
    expect(glass.body["unit"]).toBe("material");
    expect(glass.body["practiceSource"]).toBe("preset");
    const glassSetup = JSON.parse(
      await readFile(
        join(test.dataDir, "student-cache", "attempts", String(glass.body["attemptId"]), "setup.json"),
        "utf8",
      ),
    ) as { isolate: string[] };
    expect(glassSetup.isolate).toEqual(["jar", "cup"]);

    const space = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
      lessonId: "space-01-layers",
    });
    expect(space.status).toBe(200);
    expect(space.body["unit"]).toBe("space");
    const spaceSetup = JSON.parse(
      await readFile(
        join(test.dataDir, "student-cache", "attempts", String(space.body["attemptId"]), "setup.json"),
        "utf8",
      ),
    ) as { objects: { role: string }[] };
    expect(spaceSetup.objects.map((item) => item.role)).toEqual(["front", "middle", "back"]);
  });

  it("认物用预置画室，空间没有已归档的通过作品时跳讲用预置起点", async () => {
    const test = await harness({ withRoomTemplates: true, withStructureTemplates: true });
    await test.browser.bootstrap();
    async function begin(lessonId: string) {
      const response = await test.browser.call("POST", "/local-blender/v1/attempts", {
        requestId: nextId(),
        templateId: "light",
        lessonId,
      });
      expect(response.status).toBe(200);
      return response.body;
    }
    const observe = await begin("studio-02-identify");
    expect(observe["practiceSource"]).toBe("preset");

    const layers = await begin("space-01-layers");
    const layersPath = join(test.dataDir, "student-cache", "attempts", String(layers["attemptId"]));
    await writeFile(join(layersPath, "exercise.blend"), "未归档的临时摆位");
    const overlap = await begin("space-02-overlap");
    expect(overlap["practiceSource"]).toBe("preset");
    const overlapPath = join(test.dataDir, "student-cache", "attempts", String(overlap["attemptId"]));
    const setup = JSON.parse(await readFile(join(overlapPath, "setup.json"), "utf8")) as {
      objects: Array<{ role: string; allowAssets: boolean }>;
    };
    expect(setup.objects.map(({ role, allowAssets }) => [role, allowAssets])).toEqual([
      ["front", true],
      ["middle", true],
      ["back", true],
    ]);
    expect(await readFile(join(overlapPath, "exercise.blend"), "utf8")).not.toBe(
      "未归档的临时摆位",
    );
  });

  it.each([
    { lesson: "space-01-layers", book: false },
    { lesson: "space-03-depth-of-field", book: false },
    { lesson: "space-01-layers", book: true },
    { lesson: "space-03-depth-of-field", book: true },
    { lesson: "space-01-layers", book: true, existingDraft: true },
  ])("独立的书与罐、空白草稿和已有空间作品（%j）", async ({ lesson, book, existingDraft }) => {
    const test = await harness({ withStructureTemplates: true });
    await test.browser.bootstrap();
    const begin = async (lessonId: string) => {
      const result = await test.browser.call("POST", "/local-blender/v1/attempts", {
        requestId: nextId(), templateId: "light", lessonId,
      });
      expect(result.status).toBe(200);
      return result.body;
    };
    const folder = (id: unknown) => join(test.dataDir, "student-cache", "attempts", String(id));
    const file = (id: unknown) => join(folder(id), "exercise.blend");
    const early = await begin(lesson);
    if (existingDraft) await writeFile(file(early["attemptId"]), "本人未交的摆位");
    const jarCard = await begin("structure-02-jar");
    const bookCard = await begin("structure-03-book");
    if (book) await writeFile(file(bookCard["attemptId"]), "我的书，无陶罐");
    await writeFile(file(jarCard["attemptId"]), "手作罐");
    const space = await begin(lesson);
    if (existingDraft) {
      expect(space["attemptId"]).toBe(early["attemptId"]);
      expect(await readFile(file(space["attemptId"]), "utf8")).toBe("本人未交的摆位");
    } else {
      expect(space["practiceSource"]).toBe("previous-lesson");
      expect(await readFile(file(space["attemptId"]), "utf8")).toBe(book ? "我的书，无陶罐" : "手作罐");
      if (book) expect(await readFile(join(folder(space["attemptId"]), "space-jar-source.blend"), "utf8")).toBe("手作罐");
    }
    expect((await begin("creation-01"))["practiceSource"]).toBe("preset");
  });

  it.each([
    { lesson: "space-01-layers", next: "space-02-overlap" },
    { lesson: "space-01-layers", next: "space-03-depth-of-field" },
    { lesson: "space-01-layers", next: "space-04-mark-layers", failed: true },
    { lesson: "space-01-layers", next: "creation-01", noFinish: true },
    { lesson: "space-02-overlap", next: "space-03-depth-of-field" },
    { lesson: "space-03-depth-of-field", next: "space-04-mark-layers" },
    { lesson: "space-03-depth-of-field", next: "space-04-mark-layers", legacy: true },
    { lesson: "space-03-depth-of-field", next: "space-04-mark-layers", partial: true },
    { lesson: "space-03-depth-of-field", next: "space-04-mark-layers", failed: true },
    { lesson: "space-03-depth-of-field", next: "space-04-mark-layers", missing: true },
    { lesson: "space-04-mark-layers", next: "space-05-finish" },
    { lesson: "space-05-finish", next: "creation-01" },
    { lesson: "space-05-finish", next: "creation-01", missing: true },
    { lesson: "space-05-finish", next: "creation-01", legacy: true, missing: true },
  ])("空间承接 $lesson → $next（%j）", async ({ lesson, next, legacy, partial, failed, missing, noFinish }) => {
    const stepId = legacy ? undefined : partial ? "before" : lesson;
    const test = await harness({ withStructureTemplates: true });
    await test.browser.bootstrap();
    const desktop = windowClient(test, DESKTOP, "0.2.27");
    const attached = await desktop.call(
      "POST",
      "/local-blender/v1/extension/attach",
      attachBody(test, DESKTOP, blankDocument, { addonVersion: "0.2.27" }),
    );
    expect(attached.status).toBe(200);
    desktop.bearer = String(attached.body["accessToken"]);

    const early = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
      lessonId: next,
    });
    expect(early.status).toBe(200);
    expect(early.body["practiceSource"]).toBe("preset");
    const earlyId = String(early.body["attemptId"]);

    const upstream = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
      lessonId: lesson,
    });
    expect(upstream.status).toBe(200);
    const upstreamId = String(upstream.body["attemptId"]);
    const sessionId = String(upstream.body["sessionId"]);
    const opened = await test.browser.call(
      "POST",
      `/local-blender/v1/attempts/${upstreamId}/commands`,
      { commandId: nextId(), type: "open_exercise" },
    );
    expect(opened.status).toBe(202);
    const openPoll = await desktop.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      document: blankDocument,
    });
    const openCommand = openPoll.body["command"] as Record<string, unknown>;
    expect(openCommand["type"]).toBe("open_exercise");
    const exercisePath = String(openCommand["exercisePath"]);
    const openReceipt = await desktop.call("POST", "/local-blender/v1/extension/receipts", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      sessionId,
      attemptId: upstreamId,
      templateId: "light",
      templateVersion: 1,
      commandId: String(openCommand["commandId"]),
      leaseId: String(openCommand["leaseId"]),
      type: "open_exercise",
      document: { path: exercisePath, template: { templateId: "light", templateVersion: 1 } },
      outcome: "succeeded",
      result: { snapshot: snapshotFor(sessionId, upstreamId) },
    });
    expect(openReceipt.status).toBe(200);
    const queued = await test.browser.call(
      "POST",
      `/local-blender/v1/attempts/${upstreamId}/commands`,
      { commandId: nextId(), type: "read_scene", stepId, ...(lesson === "space-02-overlap" && { intentId: "overlap" }) },
    );
    expect(queued.status).toBe(202);
    const polled = await desktop.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      document: {
        path: exercisePath,
        template: { templateId: "light", templateVersion: 1 },
      },
    });
    const command = polled.body["command"] as Record<string, unknown>;
    expect(command["type"]).toBe("read_scene");
    expect(typeof command["spaceCheckpointPath"]).toBe("string");
    const checkpointPath = String(command["spaceCheckpointPath"]);
    await mkdir(join(test.dataDir, "student-cache", "attempts", upstreamId, "space-checks"), { recursive: true });
    await writeFile(exercisePath, "旧版空间成图工程", "utf8");
    if (!missing) await writeFile(checkpointPath, "上游空间", "utf8");
    const needsMarks = lesson === "space-04-mark-layers";
    const baseline = snapshotFor(sessionId, upstreamId);
    const angle = Math.SQRT1_2;
    const snapshot = {
      ...baseline,
      objects: {
        ...(baseline["objects"] as Record<string, unknown>),
        "camera-main": { location: [0, -1.4, 0.2], rotationQuaternion: [angle, angle, 0, 0], scale: [1, 1, 1] },
      },
      cameras: { "camera-main": { lens: 35, sensorWidth: 36, aspect: 16 / 9,
        dof: { enabled: true, focus: "middle", aperture: 2.8 } } },
      cameraAlignDeg: 0,
      added: ["front", "middle", "back"].map((role, index) => ({
        role, name: role, primitive: "cube",
        location: [[-0.04, 0, 0.17][index], index * 0.24, [0.07, 0.21, 0.27][index]],
        dimensions: [0.2, 0.2, 0.2], rotationDeg: [0, 0, 0],
      })),
    };
    const png = grayPng(1200, 900);
    if (needsMarks) {
      await mkdir(join(test.dataDir, "student-cache", "frames", upstreamId), { recursive: true });
      await writeFile(String(command["framePath"]), png);
    }
    const receipt = await desktop.call("POST", "/local-blender/v1/extension/receipts", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      sessionId,
      attemptId: upstreamId,
      templateId: "light",
      templateVersion: 1,
      commandId: String(command["commandId"]),
      leaseId: String(command["leaseId"]),
      type: "read_scene",
      document: { path: exercisePath, template: { templateId: "light", templateVersion: 1 } },
      outcome: "succeeded",
      result: { ...(needsMarks ? { frame: {
        path: command["framePath"], width: 1200, height: 900, bytes: png.length, captureMs: 12,
        source: "viewport_area", status: "ok", annotationRegions: { columns: 3, rows: 1, tiles: "123" },
      } } : {}), snapshot },
    });
    expect(receipt.status).toBe(200);
    const checked = await test.browser.call("GET", `/local-blender/v1/attempts/${upstreamId}/commands/${command["commandId"]}`);
    const frameId = (checked.body["result"] as { frame?: { frameId: string } }).frame?.frameId;
    const saved = await test.browser.call("POST", `/local-blender/v1/attempts/${upstreamId}/homework`, {
      homeworkId: nextId(),
      commandId: String(command["commandId"]),
      stepId,
      score: 1,
      passed: !failed,
      ...(needsMarks ? { annotation: { frameId, marks: ["前景", "中景", "后景"].map((label, index) => ({
        label, kind: "point", at: [(index + 0.5) / 3, 0.5],
      })) } } : {}),
    });
    expect(saved.status).toBe(201);
    expect(saved.body["passed"]).toBe(!failed);
    if (lesson === "space-02-overlap") expect(saved.body["intentId"]).toBe("overlap");

    const recovered = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
      lessonId: next,
    });
    expect(recovered.status).toBe(200);
    if (noFinish || partial || failed || (missing && !legacy)) {
      expect(recovered.body["practiceSource"]).toBe("preset");
      expect(recovered.body["attemptId"]).toBe(earlyId);
      return;
    }
    expect(recovered.body["practiceSource"]).toBe("previous-lesson");
    expect(recovered.body["attemptId"]).not.toBe(earlyId);
    if (next === "creation-01") {
      const state = JSON.parse(await readFile(join(test.dataDir, "state.json"), "utf8"));
      expect(state.attempts[recovered.body["attemptId"] as string].sourceHomeworkId).toBe(saved.body["homeworkId"]);
      expect(state.attempts[earlyId].sourceHomeworkId).toBeUndefined();
    }
    expect(
      await readFile(join(test.dataDir, "student-cache", "attempts", String(recovered.body["attemptId"]), "exercise.blend"), "utf8"),
    ).toBe(missing ? "旧版空间成图工程" : "上游空间");
  });

});
