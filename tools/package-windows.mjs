/**
 * node tools/package-windows.mjs --out <空目录>
 * 使用当前提交、Vite 构建产物和对应下载清单，生成 Windows 离线目录、ZIP 及 SHA-256。
 */
import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { gunzipSync, zstdDecompressSync } from "node:zlib";
import { dirname, join, relative, resolve, sep } from "node:path";
import { parseArgs } from "node:util";
import { MANUAL_FILENAME } from "../apps/web/src/classroom/student-manual.ts";

const repoRoot = resolve(import.meta.dirname, "..");
const { values } = parseArgs({
  options: Object.fromEntries(
    ["out", "version", "web", "templates", "zip", "downloads", "node"].map((key) => [
      key,
      { type: "string" },
    ]),
  ),
});
function run(file, args, cwd = repoRoot) {
  return execFileSync(file, args, { cwd, encoding: "utf8", windowsHide: true }).trim();
}
const commit = run("git", ["rev-parse", "HEAD"]);
const version = values.version ?? run("git", ["rev-parse", "--short", "HEAD"]);
if (!/^[a-f0-9]{7,40}$/.test(version) || !commit.startsWith(version)) {
  throw new Error("--version 必须是当前 Git 提交号或它的缩写。");
}
const outRoot = resolve(
  values.out ?? join(repoRoot, "../../../Sandbox/Verify/Sketch", `release-v1-${version}`),
);
const name = `Sketch课堂-${version}`;
const webDir = resolve(values.web ?? join(repoRoot, "apps/web/dist"));
const templates = resolve(values.templates ?? join(repoRoot, "apps/web/public/blender-lessons"));
const downloads = resolve(values.downloads ?? join(repoRoot, "apps/web/public/downloads"));
const builtManual = join(webDir, "downloads", MANUAL_FILENAME);
const plugin = resolve(values.zip ?? join(downloads, "sketch_classroom.zip"));
const node = resolve(values.node ?? process.execPath);
const distribution = join(import.meta.dirname, "distribution");

async function digest(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

async function copy(source, target) {
  await mkdir(dirname(target), { recursive: true });
  await copyFile(source, target);
}

async function* files(root, prefix = "") {
  for (const entry of await readdir(join(root, prefix), { withFileTypes: true })) {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) yield* files(root, path);
    else if (entry.isFile()) yield path;
    else throw new Error(`不能打包特殊文件：${join(root, path)}`);
  }
}

// Blender compresses blocks as concatenated zstd frames; inspecting just the first
// frame misses paths saved by file browsers in inactive workspaces.
function unpackBlend(buffer) {
  if (buffer.subarray(0, 7).toString() === "BLENDER") return buffer;
  if (buffer.readUInt16BE() === 0x1f8b) return gunzipSync(buffer);
  const frames = [];
  while (buffer.length) {
    if ((buffer.readUInt32LE() >>> 4) === (0x184d2a50 >>> 4)) {
      buffer = buffer.subarray(8 + buffer.readUInt32LE(4));
      continue;
    }
    const frame = zstdDecompressSync(buffer, { info: true });
    frames.push(frame.buffer);
    buffer = buffer.subarray(frame.engine.bytesWritten);
  }
  return Buffer.concat(frames);
}

const buildRoots = [repoRoot, homedir(), outRoot].flatMap((root) =>
  [root.replaceAll("\\", "/"), root.replaceAll("/", "\\")].flatMap((spelling) =>
    ["utf8", "utf16le"].map(encoding => Buffer.from(spelling, encoding)),
  ),
);

function checkPortable(file, bytes) {
  const payload = file.endsWith(".blend") ? unpackBlend(bytes) : bytes;
  if (buildRoots.some(root => payload.includes(root))) {
    throw new Error(`分发文件含构建机路径：${file}`);
  }
}

async function verifiedPlugin() {
  const declared = JSON.parse(
    await readFile(join(downloads, "sketch_classroom-update.json"), "utf8"),
  );
  const hash = await digest(plugin);
  if (
    hash !== declared.sha256 ||
    hash !== (await digest(join(downloads, "sketch_classroom.zip")))
  ) {
    throw new Error("插件安装 ZIP、下载 ZIP 与清单 SHA-256 必须一致。");
  }
  const built = join(webDir, "downloads");
  const builtManifest = JSON.parse(
    await readFile(join(built, "sketch_classroom-update.json"), "utf8"),
  );
  if (
    builtManifest.version !== declared.version ||
    builtManifest.sha256 !== hash ||
    (await digest(join(built, "sketch_classroom.zip"))) !== hash
  ) {
    throw new Error("网页构建产物中的插件与下载清单已过期，请重新构建网页。");
  }
  const src = join(repoRoot, "extensions/sketch_classroom");
  // 同版本插件也可能修订过。核对实际模块和静物，避免只看版本号放行旧下载。
  const modules = (await readdir(src)).filter((file) => file.endsWith(".py"));
  const assets = (await readdir(join(src, "still-life-assets")))
    .filter((file) => file.endsWith(".blend"))
    .map((file) => `still-life-assets/${file}`);
  for (const file of [...modules, ...assets]) {
    const archived = execFileSync("tar.exe", ["-xOf", plugin, file], { windowsHide: true, maxBuffer: 32 * 1024 * 1024 });
    checkPortable(file, archived);
    if (!archived.equals(await readFile(join(src, file)))) {
      throw new Error(`插件中的 ${file} 与源码不同，请重新生成下载 ZIP。`);
    }
  }
  for (const [file, pattern] of [
    ["blender_manifest.toml", /^version\s*=\s*"([^"]+)"/m],
    ["api.py", /^ADDON_VERSION\s*=\s*"([^"]+)"/m],
  ]) {
    const source = await readFile(join(src, file), "utf8");
    const archived = run("tar.exe", ["-xOf", plugin, file]);
    if (
      !/^\d+\.\d+\.\d+$/.test(declared.version) ||
      ![source, archived].every((content) => pattern.exec(content)?.[1] === declared.version)
    ) {
      throw new Error(`插件源码、ZIP 内 ${file} 与更新清单的版本不一致。`);
    }
  }
  return { version: declared.version, sha256: hash };
}

async function copyConnector(root) {
  const source = join(repoRoot, "services/local-connector/src");
  const connector = join(root, "app/connector");
  const scoring = join(root, "app/scoring");
  for (const name of ["score.mjs", "score-mesh.mjs", "score-placement.mjs"]) {
    await copy(join(repoRoot, "docs/design/levels/tools", name), join(scoring, name));
  }
  const catalogs = ["modeling", "batch3", "batch4", "light-unit", "studio-frame"];
  for (const name of catalogs) {
    const file = `${name}.levels.json`;
    await copy(join(repoRoot, "docs/design/levels", file), join(scoring, file));
  }
  const catalogImport = new RegExp(`(?:\\.\\.\\/)+docs/design/levels/(${catalogs.join("|")})\\.levels\\.json`, "g");
  // 发布目录独立于仓库，需要将判分脚本导入指向随包副本。
  for await (const file of files(source)) {
    if (
      !file.endsWith(".ts") ||
      /\.test(?:-helpers)?\.ts$/.test(file) ||
      file === "validate-protocol.ts"
    )
      continue;
    const target = join(connector, file);
    const specifier = relative(dirname(target), join(scoring, "score.mjs")).split(sep).join("/");
    const code = await readFile(join(source, file), "utf8");
    await mkdir(dirname(target), { recursive: true });
    await writeFile(
      target,
      code.replace(
        /["'](?:\.\.\/)+docs\/design\/levels\/tools\/score\.mjs["']/g,
        JSON.stringify(specifier),
      ).replace(
        catalogImport,
        (_match, level) => specifier.replace("score.mjs", `${level}.levels.json`),
      ),
    );
  }
}

async function copyLicenses(root, nodeVersion) {
  const dest = join(root, "licenses");
  const localNotice = join(dirname(node), "LICENSE");
  await copy(
    existsSync(localNotice)
      ? localNotice
      : join(distribution, "licenses", `node-${nodeVersion}.txt`),
    join(dest, "Node.txt"),
  );
  await copy(
    join(distribution, "licenses/GPL-3.0-or-later.txt"),
    join(dest, "GPL-3.0-or-later.txt"),
  );
  await copy(
    join(repoRoot, "extensions/sketch_classroom/still-life-assets/ASSET-LICENSES.md"),
    join(dest, "静物模型.md"),
  );
  await copy(
    join(repoRoot, "apps/web/src/course/reference-materials.json"),
    join(dest, "参考图片来源.json"),
  );
  await copy(join(webDir, "licenses/markdown-reader.txt"), join(dest, "markdown-reader.txt"));
  const webRequire = createRequire(join(repoRoot, "apps/web/package.json"));
  const domRequire = createRequire(webRequire.resolve("react-dom/package.json"));
  for (const module of ["react", "react-dom", "scheduler"]) {
    const pkg = (module === "scheduler" ? domRequire : webRequire).resolve(
      `${module}/package.json`,
    );
    await copy(join(dirname(pkg), "LICENSE"), join(dest, `${module}.txt`));
  }
}

async function build(root, metadata) {
  await copyConnector(root);
  const site = join(root, "app/web");
  await copy(join(webDir, "index.html"), join(site, "index.html"));
  for (const folder of ["assets", "blender-lessons"]) {
    for await (const file of files(join(webDir, folder))) {
      await copy(join(webDir, folder, file), join(site, folder, file));
    }
  }
  // 连接器只从模板目录根部读取 .blend。课件图与字体仅需在网页中保留一份。
  for (const file of await readdir(templates)) {
    if (file.endsWith(".blend")) {
      if (await digest(join(templates, file)) !== await digest(join(site, "blender-lessons", file))) {
        throw new Error(`网页与连接器的 ${file} 不一致，请重新构建网页。`);
      }
      await copy(join(templates, file), join(root, "app/templates", file));
    }
  }
  await copy(node, join(root, "runtime/node.exe"));
  await copy(plugin, join(root, "extension/sketch_classroom.zip"));
  await copy(plugin, join(site, "downloads/sketch_classroom.zip"));
  await copy(
    join(downloads, "sketch_classroom-update.json"),
    join(site, "downloads/sketch_classroom-update.json"),
  );
  if (
    !existsSync(builtManual) ||
    (await digest(builtManual)) !==
      (await digest(join(repoRoot, "apps/web/public/downloads", MANUAL_FILENAME)))
  ) {
    throw new Error("网页构建产物中的学生自学手册缺失或已过期，请重新构建网页。");
  }
  await copy(builtManual, join(site, "downloads", MANUAL_FILENAME));
  await copyLicenses(root, metadata.runtime.node);
  await copy(
    join(import.meta.dirname, "launcher-probe.ps1"),
    join(root, "tools/probe-classroom.ps1"),
  );
  const launcher = await readFile(join(distribution, "launch.ps1"), "utf8");
  await writeFile(join(root, "tools/launch.ps1"), "\uFEFF" + launcher.replace(/^\uFEFF/, ""));
  // cmd.exe 按 OEM 代码页解析。入口保持 ASCII，中文提示由带 BOM 的 PowerShell 输出。
  const batch = [
    "@echo off",
    "setlocal",
    'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\\launch.ps1" %*',
    'set "status=%errorlevel%"',
    'if not "%status%"=="0" pause',
    "exit /b %status%",
    "",
  ];
  await writeFile(join(root, "启动课堂.cmd"), batch.join("\r\n"), "ascii");
  await copy(join(distribution, "install-menu.png"), join(root, "install-menu.png"));
  for (const file of ["README.md", "教师验收步骤.md"]) {
    const guide = await readFile(join(distribution, file), "utf8");
    await writeFile(
      join(root, file),
      guide.replaceAll("{{ADDON_VERSION}}", metadata.downloads.version),
    );
  }

  const records = [];
  for await (const file of files(root)) {
    const path = join(root, file);
    checkPortable(file, await readFile(path));
    records.push({ file, bytes: (await stat(path)).size, sha256: await digest(path) });
  }
  records.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
  const packageBuild = createHash("sha256")
    .update(JSON.stringify({ commit, records }))
    .digest("hex");
  const manifest = {
    version,
    commit,
    packageBuild,
    builtAt: new Date().toISOString(),
    ...metadata,
    files: records,
  };
  await writeFile(join(root, "产物清单.json"), JSON.stringify(manifest, null, 2) + "\n");
}

async function main() {
  const runtime = JSON.parse(
    run(node, [
      "-p",
      "JSON.stringify({node:process.version, os:process.platform, arch:process.arch})",
    ]),
  );
  if (!/^v24\./.test(runtime.node) || runtime.os !== "win32")
    throw new Error("请选择 Windows Node 24 运行时。");
  const addon = await verifiedPlugin();
  const webSource = resolve(webDir) + sep;
  if (
    [webSource, templates + sep, distribution + sep].some((src) =>
      (outRoot + sep).toLowerCase().startsWith(src.toLowerCase()),
    )
  ) {
    throw new Error("输出目录与打包源目录重叠。");
  }

  await mkdir(outRoot, { recursive: true });
  if ((await readdir(outRoot)).length) throw new Error(`目标目录必须为空：${outRoot}`);
  // 独占构建目录，失败只回收本次创建的产物。验证完成后再发布正式文件名。
  const staging = join(outRoot, ".building");
  await mkdir(staging);
  const published = [];
  try {
    await build(join(staging, name), {
      runtime,
      blender: "4.5.x",
      extensionZip: "sketch_classroom.zip",
      downloads: addon,
    });
    const archive = `3D 光影画室-${version}.zip`;
    run("tar.exe", ["-a", "--options", "zip:hdrcharset=UTF-8", "-cf", archive, name], staging);
    const checksum = await digest(join(staging, archive));
    await writeFile(join(staging, archive + ".sha256"), checksum + "  " + archive + "\n");
    for (const file of [name, archive, archive + ".sha256"]) {
      const target = join(outRoot, file);
      await rename(join(staging, file), target);
      published.push(target);
    }
    console.log("PACKAGED", join(outRoot, name));
    console.log("ZIP", join(outRoot, archive));
    console.log("SHA256", checksum);
  } catch (error) {
    for (const path of published) await rm(path, { recursive: true, force: true });
    throw error;
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

await main();
