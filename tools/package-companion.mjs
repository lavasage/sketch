/** node tools/package-companion.mjs --out <空目录> --origins https://course.example */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { parseRemoteOrigins } from "../services/local-connector/src/connector/http.ts";
import { CLASSROOM_ADDON_VERSION } from "../services/local-connector/src/protocol.ts";
import { copy, copyConnector, digest, files, portableCheck } from "./package-portable.mjs";

const repo = resolve(import.meta.dirname, "..");
const distribution = join(import.meta.dirname, "distribution");
const addon = join(repo, "extensions/sketch_classroom");
const { values } = parseArgs({
  options: Object.fromEntries(["out", "origins", "templates", "node"].map((key) => [key, { type: "string" }])),
});
function run(file, args, cwd = repo) {
  return execFileSync(file, args, { cwd, encoding: "utf8", windowsHide: true }).trim();
}
const commit = run("git", ["rev-parse", "HEAD"]);
const sha = commit.slice(0, 7);
const out = resolve(values.out ?? join(repo, "../../../Sandbox/Verify/Sketch", "companion-v1-" + sha));
const name = "Sketch光影助手-" + sha;
const archive = "3D光影画室本机助手-" + sha + ".zip";
const runtime = resolve(values.node ?? process.execPath);
const templates = resolve(values.templates ?? join(repo, "apps/web/public/blender-lessons"));
const checkPortable = portableCheck(repo, homedir(), out, templates);
const origins = parseRemoteOrigins(values.origins ?? "");
if (values.origins?.split(",").some((origin) => parseRemoteOrigins(origin).length !== 1)) {
  throw new Error("--origins 只接受逗号分隔的精确 HTTPS 来源。");
}
const nodeVersion = run(runtime, ["-p", "process.platform === 'win32' && process.version"]);
if (!/^v24\./.test(nodeVersion)) throw new Error("本机助手需要 Windows Node 24。");

async function packPlugin(root) {
  const version = CLASSROOM_ADDON_VERSION;
  for (const [file, pattern] of [
    ["blender_manifest.toml", /^version\s*=\s*"([^"]+)"/m],
    ["api.py", /^ADDON_VERSION\s*=\s*"([^"]+)"/m],
  ]) {
    if (pattern.exec(await readFile(join(addon, file), "utf8"))?.[1] !== version) {
      throw new Error("连接器与插件源码版本不一致：" + file);
    }
  }
  const directory = join(root, "extension");
  await mkdir(directory);
  const path = join(directory, "sketch_classroom.zip");
  const modules = (await readdir(addon)).filter((file) => file.endsWith(".py")).sort();
  const assets = [];
  for await (const file of files(addon, "still-life-assets")) {
    if (/\.(?:blend|md)$/.test(file)) assets.push(file);
  }
  const entries = ["README.md", "blender_manifest.toml", ...modules, ...assets.sort()];
  for (const file of entries) checkPortable(file, await readFile(join(addon, file)));
  run("tar.exe", ["-a", "-cf", path, ...entries], addon);
  const sha256 = await digest(path);
  await writeFile(join(directory, "sketch_classroom-update.json"), JSON.stringify({ version, sha256 }) + "\n");
}

async function build(root) {
  const connector = join(root, "app/connector");
  await copyConnector(repo, root, join(connector, "scoring"));
  await writeFile(join(connector, "companion-config.json"), JSON.stringify({
    allowedOrigins: origins, allowPrivateNetwork: true,
  }, null, 2) + "\n");

  for (const file of await readdir(templates)) {
    if (file.endsWith(".blend")) await copy(join(templates, file), join(root, "app/templates", file));
  }
  await copy(runtime, join(root, "runtime/node.exe"));
  const nodeLicense = join(dirname(runtime), "LICENSE");
  await copy(existsSync(nodeLicense) ? nodeLicense : join(distribution, "licenses", "node-" + nodeVersion + ".txt"),
    join(root, "licenses/Node.txt"));
  await copy(join(distribution, "licenses/GPL-3.0-or-later.txt"), join(root, "licenses/GPL-3.0-or-later.txt"));
  await copy(join(addon, "still-life-assets/ASSET-LICENSES.md"), join(root, "licenses/静物模型.md"));
  await packPlugin(root);

  await mkdir(join(root, "tools"));
  for (const [script, entry] of [
    ["install-companion", "安装并启动助手"],
    ["launch-companion", "启动助手"],
  ]) {
    const source = await readFile(join(distribution, script + ".ps1"), "utf8");
    await writeFile(join(root, "tools", script + ".ps1"), "\uFEFF" + source.replace(/^\uFEFF/, ""));
    await writeFile(join(root, entry + ".cmd"), [
      "@echo off", "setlocal",
      'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\\' + script + '.ps1" %*',
      'if errorlevel 1 (pause & exit /b 1)', "",
    ].join("\r\n"), "ascii");
  }
  await copy(join(distribution, "companion-readme.txt"), join(root, "licenses/使用说明.txt"));

  const records = [];
  for await (const file of files(root)) {
    const path = join(root, file);
    checkPortable(file, await readFile(path));
    records.push({ file, bytes: (await stat(path)).size, sha256: await digest(path) });
  }
  records.sort((a, b) => a.file < b.file ? -1 : a.file > b.file ? 1 : 0);
  const packageBuild = createHash("sha256").update(JSON.stringify(records)).digest("hex");
  await writeFile(join(root, "产物清单.json"), JSON.stringify({
    commit, packageBuild, addonVersion: CLASSROOM_ADDON_VERSION, files: records,
  }, null, 2) + "\n");
}

await mkdir(out, { recursive: true });
if ((await readdir(out)).length) throw new Error("目标目录必须为空：" + out);
const stage = await mkdtemp(join(out, ".building-"));
try {
  await build(join(stage, name));
  run("tar.exe", ["-a", "--options", "zip:hdrcharset=UTF-8", "-cf", archive, name], stage);
  const hash = await digest(join(stage, archive));
  await writeFile(join(stage, archive + ".sha256"), hash + "  " + archive + "\n");
  for (const file of [name, archive, archive + ".sha256"]) await rename(join(stage, file), join(out, file));
  console.log("PACKAGED", join(out, name));
  console.log("ZIP", join(out, archive));
  console.log("SHA256", hash);
} finally {
  // Only the private staging directory returned by mkdtemp is eligible for cleanup.
  if (dirname(resolve(stage)) === out && /^\.building-/.test(stage.slice(out.length + 1))) {
    await rm(stage, { recursive: true, force: true });
  }
}
