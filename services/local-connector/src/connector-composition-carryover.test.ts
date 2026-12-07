import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { DESKTOP_SESSION as DESKTOP, HttpClient, attachBody, blankDocument, exerciseDocument, grayPng, harness, nextId, snapshotFor, windowClient } from "./connector.test-helpers.ts";

describe("构图共享副本与承接检查 v0.2", () => {
  it.each(["仅打开", "只改尺寸", "尺寸与位置均合格"])("构图过关后，03-1 %s时选择正确的观察起点", async (progress) => {
    const test = await harness({ withCompositionTemplate: true });
    await test.browser.bootstrap();
    const desktop = windowClient(test, DESKTOP, "0.2.12");
    const attached = await desktop.call("POST", "/local-blender/v1/extension/attach",
      attachBody(test, DESKTOP, blankDocument, { addonVersion: "0.2.12" }));
    expect(attached.status).toBe(200);
    desktop.bearer = String(attached.body["accessToken"]);

    const start = async (lessonId: string) => {
      const attempt = await test.browser.call("POST", "/local-blender/v1/attempts", {
        requestId: nextId(), templateId: "light", lessonId,
      });
      expect(attempt.status).toBe(200);
      const id = String(attempt.body["attemptId"]);
      return {
        url: `/local-blender/v1/attempts/${id}`,
        id,
        sessionId: String(attempt.body["sessionId"]),
        source: attempt.body["practiceSource"],
        path: join(test.dataDir, "student-cache", "attempts", id, "exercise.blend"),
      };
    };
    const cube = {
      name: "构图方体", role: "subject-cube", primitive: "cube",
      location: [-0.1625, 0, 0.125], dimensions: [0.25, 0.25, 0.25], rotationDeg: [0, 0, 0],
    };
    const sphere = {
      name: "构图球体", role: "subject-sphere", primitive: "uv_sphere",
      location: [0.0875, -0.0625, 0.1], dimensions: [0.2, 0.2, 0.2], rotationDeg: [0, 0, 0],
    };
    let document: unknown = blankDocument;
    const run = async (
      attempt: Awaited<ReturnType<typeof start>>, lessonId: string,
      type: "open_exercise" | "read_scene", added: unknown[], stepId?: string,
    ) => {
      const commandId = nextId();
      const queued = await test.browser.call("POST", `${attempt.url}/commands`, {
        commandId, type, lessonId, ...(stepId === undefined ? {} : { stepId }),
      });
      expect(queued.status).toBe(202);
      const polled = await desktop.call("POST", "/local-blender/v1/extension/poll", {
        protocolVersion: "0.2", instanceId: test.instanceId, document,
      });
      const command = polled.body["command"] as Record<string, unknown>;
      expect(command["commandId"]).toBe(commandId);
      document = exerciseDocument(String(command["exercisePath"]));
      if (typeof command["checkpointPath"] === "string") {
        await mkdir(dirname(command["checkpointPath"]), { recursive: true });
        await writeFile(command["checkpointPath"], "合格构图检查点");
      }
      const receipt = await desktop.call("POST", "/local-blender/v1/extension/receipts", {
        protocolVersion: "0.2", instanceId: test.instanceId, attemptId: attempt.id,
        sessionId: attempt.sessionId, templateId: "light", templateVersion: 1,
        commandId, leaseId: command["leaseId"], type, document, outcome: "succeeded",
        result: { snapshot: { ...snapshotFor(attempt.sessionId, attempt.id), added } },
      });
      expect(receipt.status).toBe(200);
      return commandId;
    };

    const place = "composition-00-place";
    const composition = await start(place);
    await run(composition, place, "open_exercise", []);
    const commandId = await run(composition, place, "read_scene", [cube, sphere], place);
    expect((await test.browser.call("POST", `${composition.url}/homework`, {
      homeworkId: nextId(), commandId, lessonId: place, stepId: place, score: 1, passed: true,
    })).status).toBe(201);

    const box = "perspective-00-box";
    const draft = await start(box);
    expect(draft.source).toBe("composition");
    await run(draft, box, "open_exercise", [cube]);
    const ready = progress === "尺寸与位置均合格";
    if (progress !== "仅打开") {
      await writeFile(draft.path, "学生自建长方盒");
      await run(draft, box, "read_scene", [{
        ...cube, name: "学生自建长方盒", dimensions: [0.24, 0.16, 0.14],
        location: ready ? [0, 0, 0.07] : cube.location,
      }], ready ? "size" : "add");
    }

    const observation = await start("perspective-01-face");
    expect(observation.source).toBe(ready ? "previous-lesson" : "composition");
    expect(await readFile(observation.path, "utf8")).toBe(ready ? "学生自建长方盒" : "合格构图检查点");
    expect(await readFile(draft.path, "utf8")).toBe(progress === "仅打开" ? "合格构图检查点" : "学生自建长方盒");
  });

  it("构图共享副本，意图和成图能归档，光影沿用过关作品", async () => {
    // 画室副本要在连接器启动前就位（它扫一次模板目录），事后补写不算。
    const test = await harness({ withCompositionTemplate: true, withRoomTemplates: true });
    await test.browser.bootstrap();
    const desktop = windowClient(test, DESKTOP, "0.2.12");
    const attached = await desktop.call(
      "POST",
      "/local-blender/v1/extension/attach",
      attachBody(test, DESKTOP, blankDocument, { addonVersion: "0.2.12" }),
    );
    expect(attached.status).toBe(200);
    desktop.bearer = String(attached.body["accessToken"]);

    const createShadow = () =>
      test.browser.call("POST", "/local-blender/v1/attempts", {
        requestId: nextId(),
        templateId: "light",
        lessonId: "light-01-shadow-tile",
      });
    const preset = await createShadow();
    expect(preset.status).toBe(200);

    const lessons = ["composition-00-place", "composition-01-how-big", "composition-02-where"];
    const attempts = [];
    for (const lessonId of lessons) {
      const response = await test.browser.call("POST", "/local-blender/v1/attempts", {
        requestId: nextId(),
        templateId: "light",
        lessonId,
      });
      expect(response.status).toBe(200);
      expect(response.body["lessonId"]).toBe(lessonId);
      attempts.push(response.body);
    }
    expect(new Set(attempts.map((attempt) => attempt["attemptId"])).size).toBe(1);
    const attemptId = String(attempts[0]?.["attemptId"]);
    const sessionId = String(attempts[0]?.["sessionId"]);
    const url = `/local-blender/v1/attempts/${attemptId}`;
    let document = blankDocument as unknown;
    const renderPaths = new Map<string, string>();
    const stillLife = [
      {
        name: "学生方体",
        role: "subject-cube",
        primitive: "cube",
        location: [-0.1625, 0, 0.125],
        dimensions: [0.25, 0.25, 0.25],
        rotationDeg: [0, 0, 0],
      },
      {
        name: "学生球体",
        role: "subject-sphere",
        primitive: "uv_sphere",
        location: [0.0875, -0.0625, 0.1],
        dimensions: [0.2, 0.2, 0.2],
        rotationDeg: [0, 0, 0],
      },
    ];
    async function run(type: string, lessonId: string, options: Record<string, unknown> = {}) {
      const commandId = nextId();
      const queued = await test.browser.call("POST", `${url}/commands`, {
        commandId,
        type,
        lessonId,
        ...options,
      });
      expect(queued.status).toBe(202);
      const poll = await desktop.call("POST", "/local-blender/v1/extension/poll", {
        protocolVersion: "0.2",
        instanceId: test.instanceId,
        document,
      });
      const command = poll.body["command"] as Record<string, unknown>;
      expect(command["lessonId"]).toBe(lessonId);
      if (options["goalGhost"]) expect(command["goalGhost"]).toEqual(options["goalGhost"]);
      document = exerciseDocument(String(command["exercisePath"]));
      const initial = snapshotFor(sessionId, attemptId);
      const result: Record<string, unknown> = { snapshot: initial };
      if (type === "read_scene") {
        result["snapshot"] = {
          ...initial,
          added: stillLife,
          ...(lessonId === "composition-02-where" ? {
            objects: {
              ...(initial["objects"] as Record<string, unknown>),
              "camera-main": {
                location: [0.03, -1.55, 0.51],
                // Euler X = 79°, Z = -6° gives left alignment with generous top space.
                rotationQuaternion: [0.7705671, 0.6352065, -0.0332898, -0.0403837],
                scale: [1, 1, 1],
              },
            },
            cameras: { "camera-main": { lens: 46, sensorWidth: 36, aspect: 4 / 3 } },
          } : {}),
        };
        const checkpointPath = String(command["checkpointPath"]);
        await mkdir(join(test.dataDir, "student-cache", "attempts", attemptId, "composition-checks"), {
          recursive: true,
        });
        await writeFile(checkpointPath, commandId);
        const path = String(command["framePath"]);
        const preview = grayPng(1200, 900);
        await mkdir(join(test.dataDir, "student-cache", "frames", attemptId), { recursive: true });
        await writeFile(path, preview);
        renderPaths.set(commandId, String(command["renderPath"]));
        result["renderState"] = "rendering";
        result["frame"] = { path, width: 1200, height: 900, bytes: preview.length, captureMs: 100 };
      }
      const receipt = await desktop.call("POST", "/local-blender/v1/extension/receipts", {
        protocolVersion: "0.2",
        instanceId: test.instanceId,
        attemptId,
        sessionId,
        templateId: "light",
        templateVersion: 1,
        commandId,
        leaseId: command["leaseId"],
        type,
        document,
        outcome: "succeeded",
        result,
      });
      expect(receipt.status).toBe(200);
      return commandId;
    }
    await run("open_exercise", "composition-00-place");
    const previewId = await run("read_scene", "composition-00-place", {
      goalGhost: { roles: ["subject-cube"] },
    });
    await run("open_exercise", "composition-02-where");
    const commandId = await run("read_scene", "composition-02-where", {
      intentId: ["left", "top-loose"],
    });
    const ack = await test.browser.call("GET", `${url}/commands/${commandId}`);
    expect(ack.body["intentId"]).toEqual(["left", "top-loose"]);
    const homework = { homeworkId: nextId(), commandId, score: 1, passed: true };
    const wrong = await test.browser.call("POST", `${url}/homework`, {
      ...homework,
      lessonId: "composition-01-how-big",
    });
    expect(wrong.status).toBe(409);
    const saved = await test.browser.call("POST", `${url}/homework`, homework);
    expect(saved.status).toBe(201);
    expect(saved.body["lessonId"]).toBe("composition-02-where");
    expect(saved.body["intentId"]).toEqual(["left", "top-loose"]);
    expect(saved.body["imageState"]).toBe("rendering");
    await mkdir(join(test.dataDir, "student-cache", "renders", attemptId), { recursive: true });
    await writeFile(renderPaths.get(commandId) ?? "", grayPng(1200, 900));
    test.clock.advance(20_001);
    const frames = await test.browser.call("GET", `${url}/frames`);
    expect(frames.body["frames"]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ commandId: previewId, imageState: "preview" }),
        expect.objectContaining({ commandId, imageState: "ready" }),
      ]),
    );

    const another = new HttpClient(test.base);
    await another.bootstrap();
    const list = await another.call(
      "GET",
      "/local-blender/v1/homework?lessonId=composition-02-where",
    );
    expect(list.body["homework"]).toMatchObject([
      {
        homeworkId: homework.homeworkId,
        intentId: ["left", "top-loose"],
        imageState: "ready",
        score: 1,
      },
    ]);
    // 真实窗口每秒轮询一次；这里为了看渲染状态把时钟推快过，先补一次心跳再开练。
    await desktop.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      document,
    });
    const carried = await createShadow();
    expect(carried.status).toBe(200);
    expect(carried.body["attemptId"]).not.toBe(preset.body["attemptId"]);
    const shadowId = String(carried.body["attemptId"]);
    const opened = await test.browser.call(
      "POST",
      `/local-blender/v1/attempts/${shadowId}/commands`,
      {
        commandId: nextId(),
        type: "open_exercise",
      },
    );
    expect(opened.status).toBe(202);
    const carryPoll = await desktop.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      document,
    });
    const carryCommand = carryPoll.body["command"] as Record<string, unknown>;
    const source = carryCommand["compositionSource"] as Record<string, unknown>;
    expect(source["sourceId"]).toBe(commandId);
    expect(source["objects"]).toEqual(
      stillLife.map(({ name, role, location, dimensions }) => ({
        name,
        role,
        location,
        dimensions,
      })),
    );
    expect(await readFile(String(source["path"]), "utf8")).toBe(commandId);
    await desktop.call("POST", "/local-blender/v1/extension/receipts", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      attemptId: shadowId,
      sessionId,
      templateId: "light",
      templateVersion: 1,
      commandId: carryCommand["commandId"],
      leaseId: carryCommand["leaseId"],
      type: "open_exercise",
      document,
      outcome: "succeeded",
      result: { snapshot: snapshotFor(sessionId, shadowId) },
    });

    // 后到的单步通过不能顶掉已经完整通过的作业。
    const stepCommand = await run("read_scene", "composition-02-where", {
      intentId: ["left", "top-loose"],
    });
    const stepSaved = await test.browser.call("POST", `${url}/homework`, {
      homeworkId: nextId(),
      commandId: stepCommand,
      score: 1,
      passed: true,
      stepId: "framing",
    });
    expect(stepSaved.status).toBe(201);
    expect(stepSaved.body["stepId"]).toBe("framing");
    await desktop.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      document,
    });
    const afterStep = await createShadow();
    const afterId = String(afterStep.body["attemptId"]);
    const afterOpen = await test.browser.call(
      "POST",
      `/local-blender/v1/attempts/${afterId}/commands`,
      {
        commandId: nextId(),
        type: "open_exercise",
      },
    );
    expect(afterOpen.status).toBe(202);
    const afterPoll = await desktop.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      document,
    });
    const afterSource = (afterPoll.body["command"] as Record<string, unknown>)[
      "compositionSource"
    ] as Record<string, unknown>;
    expect(afterSource["sourceId"]).toBe(commandId);
  });


  it.each([undefined, "composition-00-place"])("摆静物通过（stepId=%s）后，坏方体不能盖住合格作品", async (stepId) => {
    const test = await harness({ withCompositionTemplate: true, withRoomTemplates: true, withStructureTemplates: true });
    await test.browser.bootstrap();
    const desktop = windowClient(test, DESKTOP, "0.2.27");
    const attached = await desktop.call(
      "POST",
      "/local-blender/v1/extension/attach",
      attachBody(test, DESKTOP, blankDocument, { addonVersion: "0.2.27" }),
    );
    expect(attached.status).toBe(200);
    desktop.bearer = String(attached.body["accessToken"]);

    const placed = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
      lessonId: "composition-00-place",
    });
    expect(placed.status).toBe(200);
    const attemptId = String(placed.body["attemptId"]);
    const sessionId = String(placed.body["sessionId"]);
    let exercisePath = "";
    const still = (cubeX: number) => [
      {
        name: "立方体",
        primitive: "cube",
        role: "subject-cube",
        location: [cubeX, 0, 0.125],
        tableLocation: [cubeX, 0, 0.125],
        rotationDeg: [0, 0, 0],
        dimensions: [0.25, 0.25, 0.25],
      },
      {
        name: "球体",
        primitive: "uv_sphere",
        role: "subject-sphere",
        location: [0.0875, -0.0625, 0.1],
        tableLocation: [0.0875, -0.0625, 0.1],
        rotationDeg: [0, 0, 0],
        dimensions: [0.2, 0.2, 0.2],
      },
    ];
    async function check(cubeX: number, fileText: string | null, passed = true) {
      const opened = await test.browser.call("POST", `/local-blender/v1/attempts/${attemptId}/commands`, {
        commandId: nextId(),
        type: "open_exercise",
        lessonId: "composition-00-place",
      });
      if (opened.status === 202) {
        const openPoll = await desktop.call("POST", "/local-blender/v1/extension/poll", {
          protocolVersion: "0.2",
          instanceId: test.instanceId,
          document: blankDocument,
        });
        const openCommand = openPoll.body["command"] as Record<string, unknown>;
        exercisePath = String(openCommand["exercisePath"]);
        const openReceipt = await desktop.call("POST", "/local-blender/v1/extension/receipts", {
          protocolVersion: "0.2",
          instanceId: test.instanceId,
          sessionId,
          attemptId,
          templateId: "light",
          templateVersion: 1,
          commandId: String(openCommand["commandId"]),
          leaseId: String(openCommand["leaseId"]),
          type: "open_exercise",
          document: {
            path: String(openCommand["exercisePath"]),
            template: { templateId: "light", templateVersion: 1 },
          },
          outcome: "succeeded",
          result: { snapshot: snapshotFor(sessionId, attemptId) },
        });
        expect(openReceipt.status).toBe(200);
      }
      const queued = await test.browser.call("POST", `/local-blender/v1/attempts/${attemptId}/commands`, {
        commandId: nextId(),
        type: "read_scene",
        stepId,
        lessonId: "composition-00-place",
      });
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
      const checkpoint = String(command["checkpointPath"]);
      await mkdir(join(test.dataDir, "student-cache", "attempts", attemptId, "composition-checks"), { recursive: true });
      if (fileText !== null) await writeFile(checkpoint, fileText, "utf8");
      const receipt = await desktop.call("POST", "/local-blender/v1/extension/receipts", {
        protocolVersion: "0.2",
        instanceId: test.instanceId,
        sessionId,
        attemptId,
        templateId: "light",
        templateVersion: 1,
        commandId: String(command["commandId"]),
        leaseId: String(command["leaseId"]),
        type: "read_scene",
        document: {
          path: String(command["exercisePath"]),
          template: { templateId: "light", templateVersion: 1 },
        },
        outcome: "succeeded",
        result: { snapshot: { ...snapshotFor(sessionId, attemptId), added: still(cubeX) } },
      });
      expect(receipt.status).toBe(200);
      const saved = await test.browser.call("POST", `/local-blender/v1/attempts/${attemptId}/homework`, {
        homeworkId: nextId(),
        commandId: String(command["commandId"]),
        lessonId: "composition-00-place",
        stepId,
        score: 1,
        passed,
      });
      expect(saved.status).toBe(201);
      return checkpoint;
    }

    const original = await check(-0.1625, "合格构图");
    test.clock.advance(1000);
    await check(-0.4, "坏构图");
    await check(-0.1625, "未通过的作业", false);
    await check(-0.1625, null);
    await check(-0.1625, "");

    for (const lessonId of ["perspective-00-box", "structure-01-lamp-frame", "light-04-three-planes"]) {
      const opened = await test.browser.call("POST", "/local-blender/v1/attempts", {
        requestId: nextId(), templateId: "light", lessonId,
      });
      expect(opened.body["practiceSource"]).toBe("composition");
      const copy = join(test.dataDir, "student-cache", "attempts", String(opened.body["attemptId"]), "exercise.blend");
      expect(await readFile(copy, "utf8")).toBe("合格构图");
      await writeFile(copy, "下游编辑", "utf8");
      expect(await readFile(original, "utf8")).toBe("合格构图");
    }
  });

  it("只有改坏的方体整关时，光影不承接这幅构图", async () => {
    const test = await harness({ withCompositionTemplate: true, withRoomTemplates: true });
    await test.browser.bootstrap();
    const desktop = windowClient(test, DESKTOP, "0.2.27");
    const attached = await desktop.call(
      "POST",
      "/local-blender/v1/extension/attach",
      attachBody(test, DESKTOP, blankDocument, { addonVersion: "0.2.27" }),
    );
    expect(attached.status).toBe(200);
    desktop.bearer = String(attached.body["accessToken"]);
    const placed = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
      lessonId: "composition-00-place",
    });
    const attemptId = String(placed.body["attemptId"]);
    const sessionId = String(placed.body["sessionId"]);
    const opened = await test.browser.call("POST", `/local-blender/v1/attempts/${attemptId}/commands`, {
      commandId: nextId(),
      type: "open_exercise",
      lessonId: "composition-00-place",
    });
    expect(opened.status).toBe(202);
    const openPoll = await desktop.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      document: blankDocument,
    });
    const openCommand = openPoll.body["command"] as Record<string, unknown>;
    expect(
      (
        await desktop.call("POST", "/local-blender/v1/extension/receipts", {
          protocolVersion: "0.2",
          instanceId: test.instanceId,
          sessionId,
          attemptId,
          templateId: "light",
          templateVersion: 1,
          commandId: String(openCommand["commandId"]),
          leaseId: String(openCommand["leaseId"]),
          type: "open_exercise",
          document: {
            path: String(openCommand["exercisePath"]),
            template: { templateId: "light", templateVersion: 1 },
          },
          outcome: "succeeded",
          result: { snapshot: snapshotFor(sessionId, attemptId) },
        })
      ).status,
    ).toBe(200);
    const queued = await test.browser.call("POST", `/local-blender/v1/attempts/${attemptId}/commands`, {
      commandId: nextId(),
      type: "read_scene",
      lessonId: "composition-00-place",
    });
    expect(queued.status).toBe(202);
    const polled = await desktop.call("POST", "/local-blender/v1/extension/poll", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      document: {
        path: String(openCommand["exercisePath"]),
        template: { templateId: "light", templateVersion: 1 },
      },
    });
    const command = polled.body["command"] as Record<string, unknown>;
    const checkpoint = String(command["checkpointPath"]);
    await mkdir(join(test.dataDir, "student-cache", "attempts", attemptId, "composition-checks"), { recursive: true });
    await writeFile(checkpoint, "坏构图", "utf8");
    expect(
      (
        await desktop.call("POST", "/local-blender/v1/extension/receipts", {
          protocolVersion: "0.2",
          instanceId: test.instanceId,
          sessionId,
          attemptId,
          templateId: "light",
          templateVersion: 1,
          commandId: String(command["commandId"]),
          leaseId: String(command["leaseId"]),
          type: "read_scene",
          document: {
            path: String(command["exercisePath"]),
            template: { templateId: "light", templateVersion: 1 },
          },
          outcome: "succeeded",
          result: {
            snapshot: {
              ...snapshotFor(sessionId, attemptId),
              added: [
                {
                  name: "立方体",
                  primitive: "cube",
                  role: "subject-cube",
                  location: [-0.4, 0, 0.125],
                  tableLocation: [-0.4, 0, 0.125],
                  rotationDeg: [0, 0, 0],
                  dimensions: [0.25, 0.25, 0.25],
                },
                {
                  name: "球体",
                  primitive: "uv_sphere",
                  role: "subject-sphere",
                  location: [0.0875, -0.0625, 0.1],
                  tableLocation: [0.0875, -0.0625, 0.1],
                  rotationDeg: [0, 0, 0],
                  dimensions: [0.2, 0.2, 0.2],
                },
              ],
            },
          },
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await test.browser.call("POST", `/local-blender/v1/attempts/${attemptId}/homework`, {
          homeworkId: nextId(),
          commandId: String(command["commandId"]),
          lessonId: "composition-00-place",
          score: 1,
          passed: true,
        })
      ).status,
    ).toBe(201);
    const light = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
      lessonId: "light-04-three-planes",
    });
    expect(light.status).toBe(200);
    expect(light.body["practiceSource"]).toBe("preset");
    expect(
      await readFile(join(test.dataDir, "student-cache", "attempts", String(light.body["attemptId"]), "exercise.blend"), "utf8"),
    ).toBe("画室光影台");
  });

});
