/**
 * 离线包烟测：空数据目录拉起连接器，串开 01–07 的关键练习，并用后台 Blender 打开一份模板。
 *
 *   node services/local-connector/scripts/package-smoke.mjs --package <课堂包目录>
 *
 * 默认端口 47839，不碰 47844 / 47846。连的是当前工作区的连接器源码，模板和网页用课堂包里的。
 */

import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";

const lessons = [
  "studio-01-walk-around",
  "composition-00-place",
  "perspective-00-box",
  "perspective-01-face",
  "perspective-02-corner",
  "structure-01-lamp-frame",
  "structure-02-jar",
  "structure-03-book",
  "structure-04-bull",
  "light-04-three-planes",
  "light-06-real-source",
  "material-01-value",
  "space-01-layers",
  "space-05-finish",
];

function argument(name) {
  const index = process.argv.indexOf(`--${name}`);
  const value = index >= 0 ? process.argv[index + 1] : undefined;
  return value && !value.startsWith("--") ? value : undefined;
}

const packageRoot =
  argument("package") ??
  "E:\\Sage\\Sandbox\\Verify\\Sketch\\release-v1-42a1bea\\Sketch课堂-42a1bea";
const port = Number(argument("port") ?? 47839);
const blender =
  argument("blender") ??
  "E:\\Sage\\Environment\\Sketch\\Blender\\blender-4.5.16-windows-x64\\blender.exe";
const repoRoot = join(import.meta.dirname, "..", "..", "..");

if (port === 47844 || port === 47846) {
  throw new Error("47844 和 47846 留给 Sage / QA，烟测请换端口。");
}

const root = await mkdtemp(join(tmpdir(), "sketch-package-smoke-"));
const dataDir = join(root, "data");
const registryDir = join(root, "registry");
const base = `http://127.0.0.1:${port}`;
const connector = spawn(
  process.execPath,
  [
    join(repoRoot, "services", "local-connector", "src", "main.ts"),
    "--port",
    String(port),
    "--data-dir",
    dataDir,
    "--web",
    join(packageRoot, "app", "web"),
    "--templates",
    join(packageRoot, "app", "templates"),
    "--profile",
    "smoke",
    "--registry",
    registryDir,
  ],
  { cwd: repoRoot, stdio: ["ignore", "pipe", "pipe"] },
);

let log = "";
connector.stdout.on("data", (chunk) => {
  log += chunk;
});
connector.stderr.on("data", (chunk) => {
  log += chunk;
});

async function stop() {
  if (connector.exitCode === null) connector.kill();
  await rm(root, { recursive: true, force: true });
}

try {
  const deadline = Date.now() + 15000;
  let ready = false;
  while (Date.now() < deadline) {
    try {
      const probe = await fetch(`${base}/blender`);
      if (probe.status === 200) {
        ready = true;
        break;
      }
    } catch {
      // 进程还在听端口之前会拒绝连接。
    }
    await new Promise((done) => setTimeout(done, 200));
  }
  if (!ready) throw new Error(`连接器没有在 ${port} 起来。\n${log}`);

  const session = await fetch(`${base}/local-blender/v1/browser/session`, {
    method: "POST",
    headers: { Origin: base, "Content-Type": "application/json" },
    body: "{}",
  });
  if (session.status !== 200) throw new Error(`会话失败 ${session.status}`);
  const cookie = (session.headers.get("set-cookie") ?? "").split(";")[0];

  for (const lessonId of lessons) {
    const response = await fetch(`${base}/local-blender/v1/attempts`, {
      method: "POST",
      headers: { Origin: base, Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({
        requestId: crypto.randomUUID(),
        templateId: "light",
        lessonId,
      }),
    });
    const body = await response.json();
    if (response.status !== 200) {
      throw new Error(`${lessonId} 开练失败 ${response.status} ${JSON.stringify(body)}`);
    }
    console.log(`${lessonId} ${body.practiceSource ?? "default"} ${body.attemptId}`);
  }

  await new Promise((resolve, reject) => {
    const probe = spawn(
      blender,
      ["-b", join(packageRoot, "app", "templates", "studio-room-structure.blend"), "--python-expr", "import bpy; assert bpy.data.filepath; print('blender', '.'.join(map(str, bpy.app.version[:3])))"],
      { stdio: ["ignore", "inherit", "inherit"] },
    );
    probe.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`后台 Blender 退出 ${code}`))));
  });
  console.log("package smoke passed");
} finally {
  await stop();
}
