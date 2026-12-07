import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";
import { DESKTOP_SESSION, attachBody, blankDocument, harness, nextId, windowClient } from "./connector.test-helpers.ts";
import { CLASSROOM_ADDON_VERSION } from "./protocol.ts";

it("八单元分别复制自己的预设，同单元连续步骤保留学生操作，重新开练可取回干净模板", async () => {
  const test = await harness({ withRoomTemplates: true, withCompositionTemplate: true, withStructureTemplates: true });
  await test.browser.bootstrap();
  async function start(lessonId: string, restartFromAttemptId?: string) {
    const reply = await test.browser.call("POST", "/local-blender/v1/attempts", {
      templateId: "light", requestId: nextId(), lessonId, restartFromAttemptId,
    });
    expect(reply.status, JSON.stringify(reply.body)).toBe(200);
    const id = String(reply.body["attemptId"]);
    return { id, path: join(test.dataDir, "student-cache", "attempts", id, "exercise.blend") };
  }
  const starts = [
    ["studio-01-walk-around", "studio-room-walk-around"],
    ["composition-00-place", "studio-room-composition"],
    ["perspective-01-face", "studio-room-perspective"],
    ["structure-01-lamp-frame", "studio-room-structure"],
    ["light-01-shadow-tile", "studio-room-shadow-tile"],
    ["material-01-value", "studio-room-structure"],
    ["space-01-layers", "studio-room-structure"],
    ["creation-01", "studio-room-creation"],
  ] as const;
  for (const [lessonId, template] of starts) {
    const first = await start(lessonId);
    const preset = await readFile(join(test.templatesDir, template + ".blend"));
    expect(await readFile(first.path)).toEqual(preset);
    await writeFile(first.path, lessonId);
    expect((await start(lessonId)).id).toBe(first.id);
    if (lessonId === "structure-01-lamp-frame") {
      const jar = await start("structure-02-jar");
      expect(await readFile(jar.path, "utf8")).toBe(lessonId);
      const setup = JSON.parse(await readFile(join(dirname(jar.path), "setup.json"), "utf8"));
      expect(setup.objects[0].role).toBe("jar");
    }
    if (lessonId === "space-01-layers") {
      const next = await start("space-02-overlap");
      expect(next.id).toBe(first.id);
      expect(await readFile(next.path, "utf8")).toBe(lessonId);
      await writeFile(next.path, "学生自由摆放");
      const finish = await start("space-05-finish");
      expect(await readFile(finish.path, "utf8")).toBe("学生自由摆放");
      expect((await start("space-01-layers")).id).toBe(finish.id);
      const fresh = await start("space-05-finish", finish.id);
      expect(await readFile(fresh.path)).toEqual(preset);
      expect((await start("space-01-layers")).id).toBe(fresh.id);
    }
  }
});

it("旧插件会看到更新提示，安装后重新接入同一练习可继续开练", async () => {
  const test = await harness({ withStructureTemplates: true });
  await test.browser.bootstrap();
  async function connect(version: string) {
    const client = windowClient(test, DESKTOP_SESSION, version);
    const attached = await client.call("POST", "/local-blender/v1/extension/attach",
      attachBody(test, DESKTOP_SESSION, blankDocument, { addonVersion: version }));
    expect(attached.status).toBe(200);
  }
  await connect("0.2.48");
  const commands: string[] = [];
  for (const lessonId of ["material-01-value", "space-01-layers", "creation-01"]) {
    const attempt = await test.browser.call("POST", "/local-blender/v1/attempts", {
      templateId: "light", requestId: nextId(), lessonId,
    });
    const route = `/local-blender/v1/attempts/${String(attempt.body["attemptId"])}/commands`;
    commands.push(route);
    const reply = await test.browser.call("POST", route, { type: "open_exercise", commandId: nextId() });
    expect(reply.status).toBe(409);
    expect(reply.body["error"]).toMatchObject({ code: "extension_outdated", message: expect.stringContaining("准备工具") });
  }
  await connect(CLASSROOM_ADDON_VERSION);
  for (const route of commands) {
    expect((await test.browser.call("POST", route, { type: "open_exercise", commandId: nextId() })).status).toBe(202);
  }
});
