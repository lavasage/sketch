import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { expect, it } from "vitest";
import {
  exerciseDocument,
  harness,
  nextId,
  openConnectedExercise,
  snapshotFor,
} from "./connector.test-helpers.ts";
import { validCreationPng, validCreationProject } from "./connector/creation.ts";

function pngChunk(name: string, data: Buffer) {
  const body = Buffer.concat([Buffer.from(name), data]);
  const length = Buffer.alloc(4);
  const crc = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

function render(attempt: string, command: string, grayscale16 = false) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(64, 0);
  header.writeUInt32BE(64, 4);
  header[8] = grayscale16 ? 16 : 8;
  header[9] = grayscale16 ? 0 : 2;
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    pngChunk("IHDR", header),
    pngChunk("tEXt", Buffer.from("sketch_creation_attempt\0" + attempt)),
    pngChunk("tEXt", Buffer.from("sketch_creation_submission\0" + command)),
    pngChunk("IDAT", deflateSync(Buffer.alloc(64 * ((grayscale16 ? 2 : 3) * 64 + 1)))),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

// Small block fixture for the archive reader. The plugin exercises real Blender reopening.
function project(attempt: string, command: string) {
  function block(code: string, data: Buffer) {
    const header = Buffer.alloc(24);
    header.write(code);
    header.writeUInt32LE(data.length, 4);
    return Buffer.concat([header, data]);
  }
  return Buffer.concat([
    Buffer.from("BLENDER-v405"),
    block("SC", Buffer.from("scene")),
    block(
      "DATA",
      Buffer.from(
        ["sketch_creation_attempt", attempt, "sketch_creation_submission", command].join("\0"),
      ),
    ),
    block("DNA1", Buffer.from("SDNA")),
    block("ENDB", Buffer.alloc(0)),
  ]);
}

it("拒绝截断、校验错误、跨尝试、错命令与画幅不符的结业文件", () => {
  const a = nextId(),
    c = nextId();
  const image = render(a, c);
  expect(validCreationPng(image, a, c, 1)).toBe(true);
  expect(validCreationPng(render(a, c, true), a, c, 1)).toBe(true);
  expect(validCreationPng(image, a, nextId(), 1)).toBe(false);
  expect(validCreationPng(image, a, c, 1.7)).toBe(false);
  expect(validCreationPng(image.subarray(0, -1), a, c, 1)).toBe(false);
  image[image.length - 18] = image[image.length - 18]! ^ 1;
  expect(validCreationPng(image, a, c, 1)).toBe(false);
  const blend = project(a, c);
  expect(validCreationProject(blend, a, c)).toBe(true);
  expect(validCreationProject(blend, nextId(), c)).toBe(false);
  expect(validCreationProject(blend.subarray(0, -1), a, c)).toBe(false);
});

it("从空档完成四步，按真实读数打分，关联两份终稿；缺文件、重复提交和重置均可恢复", async () => {
  const test = await harness({ withStructureTemplates: true });
  test.extension.identity!.addonVersion = "0.2.37";
  const { attemptId, sessionId, exercisePath } = await openConnectedExercise(test, {
    lessonId: "creation-01",
  });
  const api = "/local-blender/v1";
  const root = api + "/attempts/" + attemptId;
  const document = exerciseDocument(exercisePath);
  const snapshot = snapshotFor(sessionId, attemptId);
  const transform = { location: [0, 0, 2], rotationQuaternion: [1, 0, 0, 0], scale: [1, 1, 1] };
  Object.assign(snapshot["objects"] as object, { "camera-main": transform });
  const light = { type: "AREA", energy: 60, color: [1, 1, 1], size: 1 };
  Object.assign(snapshot, {
    cameras: { "camera-main": { aspect: 1, lens: 45, sensorWidth: 36 } },
    lights: { "key-light": light, "fill-light": { ...light, energy: 30 } },
    added: ["front", "middle", "back"].map((role, i) => ({
      role,
      name: role,
      primitive: "cube",
      dimensions: [0.1, 0.1, 0.1],
      location: [i * 0.1, i * 0.1, 0],
      rotationDeg: [0, 0, 0],
      material: { value: 0.7, metallic: i === 0 ? 0.9 : 0, transmission: 0, roughness: 0.5 },
    })),
  });
  async function enqueue(stepId: string, commandId: string) {
    return test.browser.call("POST", root + "/commands", { type: "read_scene", stepId, commandId });
  }
  async function check(stepId: string, scene: unknown) {
    const commandId = nextId();
    expect((await enqueue(stepId, commandId)).status).toBe(202);
    const polled = await test.extension.call("POST", api + "/extension/poll", {
      protocolVersion: "0.2",
      instanceId: test.instanceId,
      document,
    });
    const command = polled.body["command"] as Record<string, string>;
    expect(command["stepId"]).toBe(stepId);
    expect(
      (
        await test.extension.call("POST", api + "/extension/receipts", {
          protocolVersion: "0.2",
          instanceId: test.instanceId,
          sessionId,
          attemptId,
          templateId: "light",
          templateVersion: 1,
          type: "read_scene",
          commandId,
          leaseId: command["leaseId"],
          document,
          outcome: "succeeded",
          result: {
            snapshot: scene,
            ...(stepId === "submit"
              ? {
                  creationDigests: {
                    render: createHash("sha256").update(render(attemptId, commandId)).digest("hex"),
                    project: createHash("sha256")
                      .update(project(attemptId, commandId))
                      .digest("hex"),
                  },
                }
              : {}),
          },
        })
      ).status,
    ).toBe(200);
    const save = () =>
      test.browser.call("POST", root + "/homework", {
        homeworkId: commandId,
        commandId,
        stepId,
        lessonId: "creation-01",
        score: 1,
        stars: 3,
        passed: true,
        creation: { theme: "清晨", reflection: "较低的辅光使苹果的暗面仍可辨认。" },
      });
    return { command, save };
  }
  expect((await enqueue("submit", nextId())).status).toBe(409);
  const wrong = await check("theme", { ...snapshot, added: [] });
  expect((await wrong.save()).body["passed"]).toBe(false);
  for (const step of ["theme", "compose", "contrast"]) {
    const { save } = await check(step, snapshot);
    const reply = await save();
    expect(reply.body["passed"], JSON.stringify(reply.body)).toBe(true);
    if (step === "theme" || step === "contrast") {
      expect(reply.body["creation"]).toMatchObject({ reflection: "较低的辅光使苹果的暗面仍可辨认。" });
    }
  }
  const { command, save } = await check("submit", snapshot);
  expect((await save()).status).toBe(422);
  const image = render(attemptId, command.commandId!);
  await mkdir(dirname(command.creationRenderPath!), { recursive: true });
  await writeFile(command.creationRenderPath!, image);
  await writeFile(command.creationProjectPath!, project(nextId(), command.commandId!));
  expect((await save()).status).toBe(422);
  await writeFile(command.creationProjectPath!, project(attemptId, command.commandId!));
  const final = await save();
  expect(final.status, JSON.stringify(final.body)).toBe(201);
  const { renderUrl, projectUrl } = final.body["creation"] as Record<string, string>;
  const getFile = (url: string) =>
    fetch(test.base + url, { headers: { cookie: test.browser.cookie! } });
  expect(Buffer.from(await (await getFile(renderUrl!)).arrayBuffer())).toEqual(image);
  expect(Buffer.from(await (await getFile(projectUrl!)).arrayBuffer())).toEqual(
    await readFile(command.creationProjectPath!),
  );
  expect((await save()).body).toEqual(final.body);
  await writeFile(command.creationRenderPath!, render(attemptId, nextId()));
  expect((await getFile(projectUrl!)).status).toBe(404);
  const reset = await test.browser.call("POST", api + "/progress/reset", { confirm: true });
  expect(reset.status).toBe(200);
  expect((await getFile(renderUrl!)).status).toBe(404);
});
