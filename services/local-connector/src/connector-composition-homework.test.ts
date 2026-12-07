import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { DESKTOP_SESSION as DESKTOP, HttpClient, attachBody, blankDocument, exerciseDocument, grayPng, harness, nextId, snapshotFor, windowClient } from "./connector.test-helpers.ts";

it("构图三步共享副本，意图与实机画面按关卡归档", async () => {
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
});
