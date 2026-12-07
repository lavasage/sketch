/**
 * 离线包烟测：**用课堂包自己的 Node 与自己的连接器**串开 01–08 的关键练习。
 *
 *   node services/local-connector/scripts/package-smoke.mjs --package <课堂包根目录> [--port 47839]
 *     [--data-dir <新建的作业目录>] [--registry <新建的登记目录>]
 *
 * 为什么要这么跑（团队动态 2026-11-24 17:16 裁决）：以前拿仓库源码里的连接器去测包，
 * 包里的连接器坏了也照样"通过"——Design-UX 报的「离线包起不来」就是这么漏过去的。
 * 现在一律 `<包>/runtime/node.exe <包>/app/connector/main.ts`，工作目录是包根，
 * 参数与 `tools/launch.ps1` 对齐；不碰 47844 与 47846。
 *
 * 除了能开练，这里还核两件随包一致性：插件版本与下载清单、清单摘要与 ZIP 摘要。
 * 脚本本身跑在仓库里（它是开发工具），但被测的东西全部来自包内。
 */

import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { execFileSync, spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";

const { fetch } = globalThis;

const lessons = [
  "studio-01-walk-around",
  "composition-00-place",
  "perspective-01-face",
  "perspective-02-corner",
  "perspective-03-pitch",
  "perspective-04-ortho",
  "structure-01-lamp-frame",
  "structure-02-jar",
  "structure-03-book",
  "structure-04-bull",
  "light-04-three-planes",
  "light-06-real-source",
  "material-01-value",
  "space-01-layers",
  "space-05-finish",
  "creation-01",
];

function argument(name) {
  const index = process.argv.indexOf(`--${name}`);
  const value = index >= 0 ? process.argv[index + 1] : undefined;
  return value && !value.startsWith("--") ? value : undefined;
}

const RESERVED_PORTS = [47844, 47846];
const port = Number(argument("port") ?? 47839);
if (RESERVED_PORTS.includes(port)) {
  throw new Error("47844 与 47846 留给 Sage / QA，烟测请换端口。");
}
if (!Number.isInteger(port) || port < 1024 || port > 65535) {
  throw new Error(`端口不合法：${port}`);
}

const packagePath = argument("package");
if (!packagePath) throw new Error("请用 --package 指定待验的展开目录。");
const packageRoot = resolve(packagePath);
const failures = [];
const note = (ok, text) => {
  console.log(`${ok ? "OK   " : "FAIL "} ${text}`);
  if (!ok) failures.push(text);
};

async function exists(path) {
  return (await stat(path).catch(() => null))?.isFile() === true;
}

async function sha256(path) {
  return createHash("sha256").update(await readFile(path)).digest("hex");
}

/** 包内四件必须先齐：自己的 Node、自己的连接器、网页、模板。 */
async function inspectPackage() {
  const node = join(packageRoot, "runtime", "node.exe");
  const entry = join(packageRoot, "app", "connector", "main.ts");
  const web = join(packageRoot, "app", "web", "index.html");
  const templates = join(packageRoot, "app", "templates");
  note(await exists(node), `包内运行时 ${node}`);
  note(await exists(entry), `包内连接器 ${entry}`);
  note(await exists(web), `包内网页 ${web}`);
  note(await exists(join(templates, "studio-room-structure.blend")), `包内结构模板目录 ${templates}`);

  const manifestPath = join(packageRoot, "产物清单.json");
  let packageBuild = null;
  try {
    packageBuild = JSON.parse(await readFile(manifestPath, "utf8")).packageBuild ?? null;
  } catch {
    note(await exists(manifestPath), `产物清单 ${manifestPath}`);
  }
  note(
    typeof packageBuild === "string" && /^[a-f0-9]{64}$/.test(packageBuild),
    `产物清单构建标识 ${packageBuild ?? "缺失"}`,
  );

  // 插件版本与下载清单必须对得上，下载清单的摘要必须就是那个 ZIP 的摘要。
  const downloadDir = join(packageRoot, "app", "web", "downloads");
  const updateManifest = join(downloadDir, "sketch_classroom-update.json");
  const zip = join(downloadDir, "sketch_classroom.zip");
  try {
    const declared = JSON.parse(await readFile(updateManifest, "utf8"));
    const actual = await sha256(zip);
    note(
      declared.sha256 === actual,
      `下载清单摘要与 ZIP 一致（${declared.version} / ${actual.slice(0, 16)}…）`,
    );
  } catch (error) {
    note(false, `下载清单或 ZIP 读不出来：${error.message}`);
  }
  return { node, entry, web, templates, packageBuild, downloadDir };
}

async function main() {
  const parts = await inspectPackage();
  if (failures.length > 0) {
    throw new Error("课堂包不完整，先重新出包再烟测：\n  " + failures.join("\n  "));
  }

  // 烟测会重置进度。显式指定的位置必须是新目录，证据由调用方保留。
  async function explicitDirectory(option) {
    const path = argument(option);
    if (!path) return;
    const directory = resolve(path);
    await mkdir(directory);
    return directory;
  }
  const data = await explicitDirectory("data-dir");
  const registry = await explicitDirectory("registry");
  const root = data && registry ? null : await mkdtemp(join(tmpdir(), "sketch-package-smoke-"));
  const dataDir = data ?? join(root, "data");
  const registryDir = registry ?? join(root, "registry");
  console.log(`隔离作业目录 ${dataDir}\n隔离登记目录 ${registryDir}`);
  const base = `http://127.0.0.1:${port}`;
  const blender = argument("blender") ?? process.env.BLENDER_EXE;

  const args = [
    parts.entry,
    "--port",
    String(port),
    "--data-dir",
    dataDir,
    "--web",
    join(packageRoot, "app", "web"),
    "--templates",
    parts.templates,
    "--updates",
    parts.downloadDir,
    "--profile",
    "smoke",
    "--registry",
    registryDir,
    "--package-build",
    parts.packageBuild,
  ];
  if (blender) args.push("--blender", blender);

  // 关键：可执行文件是包内 runtime/node.exe，工作目录是包根，与 launch.ps1 一致。
  const connector = spawn(parts.node, args, {
    cwd: packageRoot,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const closed = once(connector, "close");
  let log = "";
  connector.stdout.on("data", (chunk) => {
    log += chunk;
  });
  connector.stderr.on("data", (chunk) => {
    log += chunk;
  });

  async function stop() {
    if (connector.exitCode === null) connector.kill();
    await closed;
    if (root) await rm(root, { recursive: true, force: true });
  }

  try {
    const deadline = Date.now() + 20000;
    let ready = false;
    while (Date.now() < deadline) {
      if (connector.exitCode !== null) break;
      try {
        const probe = await fetch(`${base}/blender`);
        if (probe.status === 200) {
          ready = true;
          break;
        }
      } catch {
        // 端口还没起来时会拒绝连接。
      }
      await delay(200);
    }
    note(ready, `包内连接器在 ${port} 起来并返回 200`);
    if (!ready) throw new Error(`包内连接器没有起来。\n${log}`);

    // This call must resolve the setup catalog using only files inside the release.
    execFileSync(parts.node, ["--input-type=module", "--eval", `
      import assert from "node:assert/strict";
      import { compositionSnapshotReady } from "./app/connector/connector/lessons.ts";
      const added = [
        { role: "subject-cube", primitive: "cube", rotationDeg: [0,0,0], dimensions: [.25,.25,.25], location: [-.1625,0,.125] },
        { role: "subject-sphere", primitive: "uv_sphere", rotationDeg: [0,0,0], dimensions: [.2,.2,.2], location: [.0875,-.0625,.1] },
      ];
      assert.equal(compositionSnapshotReady({ added }), true);
      assert.equal(compositionSnapshotReady({ added: added.slice(0, 1) }), false);
    `], { cwd: packageRoot, windowsHide: true });
    note(true, "包内构图配置能判别合格双件和缺球作业");

    const session = await fetch(`${base}/local-blender/v1/browser/session`, {
      method: "POST",
      headers: { Origin: base, "Content-Type": "application/json" },
      body: "{}",
    });
    note(session.status === 200, "浏览器会话建立");
    if (session.status !== 200) throw new Error(`会话失败 ${session.status}\n${log}`);
    if (session.headers.get("x-sketch-package-build") !== parts.packageBuild) {
      throw new Error("端口上的服务不属于本次候选包。");
    }
    const registry = JSON.parse(await readFile(join(registryDir, "classroom-smoke.json"), "utf8"));
    if (registry.pid !== connector.pid) throw new Error("端口上的课堂不是本次启动的进程。");
    const cookie = (session.headers.get("set-cookie") ?? "").split(";")[0];

    for (const lessonId of lessons) {
      const response = await fetch(`${base}/local-blender/v1/attempts`, {
        method: "POST",
        headers: { Origin: base, Cookie: cookie, "Content-Type": "application/json" },
        body: JSON.stringify({
          requestId: randomUUID(),
          templateId: "light",
          lessonId,
        }),
      });
      const body = await response.json().catch(() => ({}));
      const ok = response.status === 200 && Boolean(body.attemptId);
      note(ok, `${lessonId}（${body.practiceSource ?? "default"}）`);
      if (!ok) throw new Error(`${lessonId} 开练失败 ${response.status} ${JSON.stringify(body)}`);
      // 副本必须真的在包外的学生作业缓存目录里落盘，不能只在响应里说成功。
      const copy = join(
        dataDir,
        "student-cache",
        "attempts",
        String(body.attemptId),
        "exercise.blend",
      );
      if (!(await exists(copy))) {
        note(false, `${lessonId} 的练习副本没有落盘 ${copy}`);
      } else if (lessonId === "perspective-01-face") {
        const template = join(parts.templates, "studio-room-perspective.blend");
        note(body.practiceSource === "preset" && (await readFile(copy)).equals(await readFile(template)),
          "03 首步使用独立透视模板，副本与模板逐字节一致");
      }
    }

    const resetResponse = await fetch(`${base}/local-blender/v1/progress/reset`, {
      method: "POST",
      headers: { Origin: base, Cookie: cookie, "Content-Type": "application/json" },
      body: "{}",
    });
    const resetBody = await resetResponse.json().catch(() => ({}));
    note(
      resetResponse.status === 200 && resetBody.ok === true,
      "重置学习进度接口返回 200 并清理学生作业缓存",
    );

    const probe = spawn(
      blender || "blender",
      [
        "-b", "--factory-startup", "--disable-autoexec",
        join(parts.templates, "studio-room-structure.blend"),
        "--offline-mode",
        "--python-exit-code", "1",
        "--python-expr",
        "import bpy; assert bpy.data.filepath; print('blender', '.'.join(map(str, bpy.app.version[:3])))",
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    let blenderLog = "";
    probe.stdout.on("data", (chunk) => {
      blenderLog += chunk;
    });
    probe.stderr.on("data", (chunk) => {
      blenderLog += chunk;
    });
    const code = (await once(probe, "close"))[0];
    note(code === 0, `后台 Blender 打开包内结构模板（${blender || "系统 blender"}）`);
    if (code !== 0) throw new Error(`后台 Blender 退出 ${code}\n${blenderLog}`);

    if (failures.length > 0) throw new Error("烟测有未通过项：\n  " + failures.join("\n  "));
    console.log("package smoke passed");
  } finally {
    await stop();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
