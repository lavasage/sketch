/** QA：从 HTTP 创建练习，真实后台 Blender 回读四次，按参考实现检查判分。 */

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { checkSetup, scoreLevel } from "../../../docs/design/levels/tools/score.mjs";
import { Connector } from "../src/connector.ts";

const [blender, isolationDir, portArg] = process.argv.slice(2);
const port = Number(portArg ?? 47850);
assert.ok(
  blender && isolationDir,
  "用法：node check-studio-room.mjs <blender.exe> <P0-48 验证目录> [47850–47859]",
);
assert.ok(
  Number.isInteger(port) && port >= 47850 && port <= 47859,
  "请选择 47850–47859 的空闲端口",
);
const probe = createServer();
await new Promise((done, reject) => probe.once("error", reject).listen(port, "127.0.0.1", done));
await new Promise((done, reject) => probe.close((error) => (error ? reject(error) : done())));

const top = resolve(import.meta.dirname, "../../..");
await mkdir(isolationDir, { recursive: true });
const runDir = await mkdtemp(join(resolve(isolationDir), "composition-"));
const user = join(runDir, "blender-user");
await mkdir(user);
const setupFile = join(runDir, "setup-readback.json");
const connector = await Connector.open({
  dataDir: join(runDir, "data"),
  registryDir: join(runDir, "registry"),
  profile: "p048-qa",
  webRoot: join(top, "apps/web/dist"),
  templatesDir: join(top, "apps/web/public/blender-lessons"),
  blenderPath: blender,
  hooks: { probeBlender: async () => "4.5.16" },
});

let child;
let exit;
try {
  await connector.listen(port);
  const origin = `http://127.0.0.1:${port}`;
  const driver = join(top, "extensions/sketch_classroom/tools/check_studio_room.py");
  child = spawn(
    blender,
    [
      "-b",
      "--factory-startup",
      "--offline-mode",
      "--disable-autoexec",
      "--python-exit-code",
      "1",
      "--python",
      driver,
      "--",
      origin,
      setupFile,
    ],
    {
      stdio: ["ignore", "inherit", "inherit"],
      windowsHide: true,
      env: {
        ...process.env,
        BLENDER_USER_RESOURCES: user,
        BLENDER_USER_CONFIG: join(user, "config"),
        BLENDER_USER_SCRIPTS: join(user, "scripts"),
        BLENDER_USER_EXTENSIONS: join(user, "extensions"),
      },
    },
  );
  let blenderStatus;
  exit = new Promise((done) => {
    child.once("error", (error) => {
      blenderStatus = error.message;
      done(blenderStatus);
    });
    child.once("exit", (code, signal) => {
      blenderStatus = code ?? signal;
      done(blenderStatus);
    });
  });
  let cookie = "";
  async function api(path, body) {
    const response = await globalThis.fetch(origin + "/local-blender/v1" + path, {
      method: body === undefined ? "GET" : "POST",
      headers: { origin, cookie, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (response.headers.has("set-cookie"))
      cookie = response.headers.get("set-cookie").split(";")[0];
    const result = await response.json();
    assert.ok(response.ok, `${response.status} ${path} ${JSON.stringify(result)}`);
    return result;
  }
  async function waitFor(probe, label) {
    for (let attempt = 0; attempt < 150; attempt++) {
      const result = await probe();
      if (result) return result;
      assert.equal(blenderStatus, undefined, `等待 ${label} 时 Blender 已退出：${blenderStatus}`);
      await delay(200);
    }
    throw new Error(`等待 ${label} 超时`);
  }

  await api("/browser/session", {});
  await waitFor(
    async () => (await api("/status")).extension.selection.state === "selected_online",
    "选定窗口",
  );
  const attempt = await api("/attempts", {
    requestId: randomUUID(),
    templateId: "light",
    lessonId: "p048-composition-sample",
  });
  const attemptPath = `/attempts/${attempt.attemptId}`;
  async function command(type) {
    const commandId = randomUUID();
    const path = `${attemptPath}/commands`;
    await api(path, { commandId, type });
    return waitFor(async () => {
      const item = await api(`${path}/${commandId}`);
      assert.notEqual(item.state, "failed", JSON.stringify(item.error));
      return item.result?.snapshot;
    }, type);
  }
  const initialSnapshot = await command("open_exercise");
  assert.deepEqual(initialSnapshot.added, []);
  assert.deepEqual(Object.keys(initialSnapshot.objects).sort(), ["camera-main", "key-light"]);
  const setup = await waitFor(
    async () =>
      readFile(setupFile, "utf8").catch((error) => {
        if (error.code === "ENOENT") return null;
        throw error;
      }),
    "摆放要求",
  ).then(JSON.parse);

  const wrong = await command("read_scene");
  const wrongSetup = checkSetup(setup, wrong);
  assert.equal(wrongSetup.passed, false);
  const offset = wrongSetup.items.find((item) => item.role === "subject-cube" && !item.ok);
  assert.equal(offset.axis, "x");
  assert.ok(Math.abs(offset.delta - 0.05) < 1e-6);
  assert.ok(wrong.added.some((object) => object.primitive === "cylinder" && object.role === null));
  assert.ok(wrong.added.some((object) => object.primitive === "cone" && object.role === null));
  assert.ok(wrong.added.some((object) => object.primitive === "unknown" && object.role === null));
  const placed = await command("read_scene");
  assert.equal(checkSetup(setup, placed).passed, true);

  const level = {
    id: "p048-composition-sample",
    scene: { objects: {} },
    setup,
    adjust: {
      operable: ["subject-sphere", "camera-main"],
      limits: {
        "subject-sphere": { maxOffset: 0.1875 },
        "camera-main": { rotateDeg: 20, lens: [18, 120] },
      },
    },
    scoring: {
      passScore: 0.8,
      stars: [{ minScore: 0.8 }],
      terms: [
        {
          id: "overlap",
          kind: "band",
          quantity: "frame.overlap",
          of: ["subject-sphere", "subject-cube"],
          target: 0.16,
          tol: 0.08,
          full: 0,
          zero: 0.08,
          weight: 1,
          advice: { low: "把球往方体一侧挪一点", high: "把球往外挪一点" },
        },
      ],
    },
  };
  const startScore = scoreLevel(level, placed, { initialSnapshot });
  assert.equal(startScore.passed, false);
  assert.equal(startScore.terms[0].direction, "low");
  const exceeded = await command("read_scene");
  assert.ok(
    exceeded.added.some(
      (object) => object.name === "学生改名的前景球" && object.role === "subject-sphere",
    ),
  );
  assert.equal(exceeded.added.filter((object) => object.role === "subject-sphere").length, 1);
  const overScore = scoreLevel(level, exceeded, { initialSnapshot });
  assert.equal(overScore.passed, false);
  assert.equal(overScore.terms[0].hit, 0);
  assert.equal(overScore.terms[0].reasons[0].code, "out_of_range");

  const corrected = await command("read_scene");
  const finalScore = scoreLevel(level, corrected, { initialSnapshot });
  assert.equal(await exit, 0);
  const record = { wrongSetup, placed, startScore, exceeded, overScore, corrected, finalScore };
  await writeFile(join(runDir, "result.json"), JSON.stringify(record, null, 2));
  assert.equal(finalScore.adjust.passed, true);
  assert.equal(finalScore.passed, true, JSON.stringify(finalScore));
  console.log(`通过：空台面 → 摆放差值 → 摆放到位 → 越界零分 → 范围内过关。证据 ${runDir}`);
} finally {
  if (child && child.exitCode === null && child.signalCode === null) child.kill();
  await exit;
  await connector.close();
}
