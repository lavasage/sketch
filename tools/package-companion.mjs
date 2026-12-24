import { platformOrigins, checkPlatformOrigins } from "./platform-origins.mjs";
/** node tools/package-companion.mjs --out <空目录> --origins platform */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { parseArgs } from "node:util";
import { parseRemoteOrigins } from "../services/local-connector/src/connector/http.ts";
import { CLASSROOM_ADDON_VERSION } from "../services/local-connector/src/protocol.ts";
import { copy, copyConnector, digest, files, portableCheck, verifyPlugin } from "./package-portable.mjs";

const repo = resolve(import.meta.dirname, "..");
const distribution = join(import.meta.dirname, "distribution");
const addon = join(repo, "extensions/sketch_classroom");
const { values } = parseArgs({
  options: Object.fromEntries(["out", "origins", "templates", "node", "downloads", "blender-dir"].map((key) => [key, { type: "string" }])),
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
const downloads = resolve(values.downloads ?? join(repo, "apps/web/public/downloads"));
const plugin = join(downloads, "sketch_classroom.zip");
const checkPortable = portableCheck(repo, homedir(), out, templates);
if (values.origins === "platform") values.origins = platformOrigins.join(",");
const origins = parseRemoteOrigins(values.origins ?? "");
if (values.origins?.split(",").some((origin) => parseRemoteOrigins(origin).length !== 1)) {
  throw new Error("--origins 只接受逗号分隔的精确 HTTPS 来源。");
}

checkPlatformOrigins(origins, true);

async function resolveOutput(path) {
  try {
    return await realpath(path);
  } catch (error) {
    if (error.code !== "ENOENT" || dirname(path) === path) throw error;
    return join(await resolveOutput(dirname(path)), basename(path));
  }
}

const blenderDir = values["blender-dir"] === undefined ? null : await realpath(resolve(values["blender-dir"]));
const blenderExecutable = "blender/blender.exe";
const blenderDownload = blenderDir ? undefined : {
  version: "4.5.17",
  sha256: "282b9bfc14065d6341c0d70d83992f80bde09d99e0099bff260c94bbec93803d",
  urls: [
    "https://mirrors.aliyun.com/blender/release/Blender4.5/blender-4.5.17-windows-x64.zip",
    "https://mirrors.tuna.tsinghua.edu.cn/blender/release/Blender4.5/blender-4.5.17-windows-x64.zip",
    "https://download.blender.org/release/Blender4.5/blender-4.5.17-windows-x64.zip",
  ],
};
let blenderSource;
if (blenderDir) {
  const source = (blenderDir + sep).toLowerCase();
  const output = ((await resolveOutput(out)) + sep).toLowerCase();
  if (source.startsWith(output) || output.startsWith(source)) {
    throw new Error("输出目录不能与 --blender-dir 重叠。");
  }
  const executable = join(blenderDir, "blender.exe");
  if (!(await stat(executable).catch((error) => {
    if (error.code !== "ENOENT") throw error;
    return null;
  }))?.isFile()) throw new Error("--blender-dir 必须包含 blender.exe。");
  const response = execFileSync(executable, ["--version"], {
    cwd: blenderDir, encoding: "utf8", windowsHide: true, timeout: 20_000,
  });
  const version = /^Blender\s+(\d+\.\d+\.\d+)\b/m.exec(response)?.[1];
  if (!version?.startsWith("4.5.")) throw new Error("--blender-dir 必须是 Blender 4.5.x。");
  blenderSource = { version, sha256: await digest(executable) };
}
const nodeVersion = run(runtime, ["-p", "process.platform === 'win32' && process.version"]);
if (!/^v24\./.test(nodeVersion)) throw new Error("本机助手需要 Windows Node 24。");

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
  await copy(plugin, join(root, "extension/sketch_classroom.zip"));
  await copy(join(downloads, "sketch_classroom-update.json"), join(root, "extension/sketch_classroom-update.json"));

  await mkdir(join(root, "tools"));
  for (const script of ["install-companion", "launch-companion"]) {
    const source = await readFile(join(distribution, script + ".ps1"), "utf8");
    await writeFile(join(root, "tools", script + ".ps1"), "\uFEFF" + source.replace(/^\uFEFF/, ""));
  }
  const entry = join(root, "安装并启动助手.exe");
  const launcher = join(dirname(root), "Installer.cs");
  const source = await readFile(join(distribution, "Installer.cs"), "utf8");
  await writeFile(launcher, "\uFEFF" + source.replace("INSTALL_HASH", await digest(join(root, "tools/install-companion.ps1"))));
  run(join(process.env.SystemRoot, "Microsoft.NET/Framework64/v4.0.30319/csc.exe"), [
    "/nologo", "/target:exe", "/platform:x64", "/win32icon:" + join(distribution, "studio.ico"), "/out:" + entry, launcher,
  ]);
  const thumbprint = process.env.SKETCH_SIGN_THUMBPRINT;
  if (thumbprint) {
    run("signtool.exe", ["sign", "/sha1", thumbprint, "/fd", "SHA256", "/tr", "http://timestamp.digicert.com", "/td", "SHA256", entry]);
    run("signtool.exe", ["verify", "/pa", entry]);
  } else console.warn("未配置代码签名证书，安装入口仅供测试。");
  await copy(join(distribution, "companion-readme.txt"), join(root, "licenses/使用说明.txt"));

  if (blenderDir) await cp(blenderDir, join(root, "blender"), { recursive: true });
  const records = [];
  let blenderFileCount = 0;
  for await (const file of files(root)) {
    if (blenderSource && file.startsWith("blender/")) {
      blenderFileCount++;
      continue;
    }
    const path = join(root, file);
    checkPortable(file, await readFile(path));
    records.push({ file, bytes: (await stat(path)).size, sha256: await digest(path) });
  }
  records.sort((a, b) => a.file < b.file ? -1 : a.file > b.file ? 1 : 0);
  let bundledBlender;
  if (blenderSource) {
    const executable = join(root, blenderExecutable);
    if (!(await stat(executable)).isFile() || await digest(executable) !== blenderSource.sha256) {
      throw new Error("包内 blender.exe 校验失败。");
    }
    bundledBlender = { version: blenderSource.version, executable: blenderExecutable,
      sha256: blenderSource.sha256, fileCount: blenderFileCount };
  }
  const buildContents = { files: records, bundledBlender, blenderDownload };
  const packageBuild = createHash("sha256").update(JSON.stringify(buildContents)).digest("hex");
  await writeFile(join(root, "产物清单.json"), JSON.stringify({
    commit, packageBuild, addonVersion: CLASSROOM_ADDON_VERSION, ...buildContents,
  }, null, 2) + "\n");
}

await verifyPlugin(repo, downloads, plugin, checkPortable);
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
