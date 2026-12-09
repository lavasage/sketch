import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { copyFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
import { gunzipSync, zstdDecompressSync } from "node:zlib";
import { CLASSROOM_ADDON_VERSION } from "../services/local-connector/src/protocol.ts";

export async function digest(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

export async function copy(source, target) {
  await mkdir(dirname(target), { recursive: true });
  await copyFile(source, target);
}

export async function* files(root, prefix = "") {
  for (const entry of await readdir(join(root, prefix), { withFileTypes: true })) {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) yield* files(root, path);
    else if (entry.isFile()) yield path;
    else throw new Error(`不能打包特殊文件：${join(root, path)}`);
  }
}

export async function verifyPlugin(repoRoot, downloads, plugin, checkPortable) {
  const declared = JSON.parse(await readFile(join(downloads, "sketch_classroom-update.json"), "utf8"));
  const sha256 = await digest(plugin);
  if (sha256 !== declared?.sha256 || sha256 !== await digest(join(downloads, "sketch_classroom.zip"))) {
    throw new Error("插件安装 ZIP、下载 ZIP 与清单 SHA-256 必须一致。");
  }
  const version = declared.version;
  if (version !== CLASSROOM_ADDON_VERSION) {
    throw new Error("连接器与插件下载清单的版本不一致。");
  }

  const source = join(repoRoot, "extensions/sketch_classroom");
  const entries = new Map([
    ["blender_manifest.toml", /^version\s*=\s*"([^"]+)"/m],
    ["api.py", /^ADDON_VERSION\s*=\s*"([^"]+)"/m],
  ]);
  const expected = new Set(
    (await readdir(source, { withFileTypes: true }))
      .filter((entry) => entry.isFile() && /\.(py|blend)$/.test(entry.name))
      .map((entry) => entry.name),
  );
  for await (const file of files(source, "still-life-assets")) {
    if (/\.(py|blend)$/.test(file)) expected.add(file);
  }
  const tar = (args) => execFileSync("tar.exe", args, { windowsHide: true, maxBuffer: 32 * 1024 * 1024 });
  const members = tar(["-tf", plugin]).toString("utf8").trim().split(/\r?\n/);
  const codeAndAssets = members.filter((file) => /\.(py|blend)$/.test(file));
  if (codeAndAssets.length !== expected.size || new Set(codeAndAssets).size !== expected.size ||
      codeAndAssets.some((file) => !expected.has(file)) ||
      members.filter((file) => file === "blender_manifest.toml").length !== 1) {
    throw new Error("插件 ZIP 中的 Python 模块、静物模型或清单与源码列表不一致。");
  }
  for (const file of [...expected, "blender_manifest.toml"]) {
    const archived = tar(["-xOf", plugin, file]);
    checkPortable(file, archived);
    if (!archived.equals(await readFile(join(source, file)))) {
      throw new Error(`插件中的 ${file} 与源码不同，请重新生成下载 ZIP。`);
    }
    const pattern = entries.get(file);
    if (pattern && pattern.exec(archived.toString("utf8"))?.[1] !== version) {
      throw new Error(`插件源码、ZIP 内 ${file} 与更新清单的版本不一致。`);
    }
  }
  return { version, sha256 };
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

export async function copyConnector(repoRoot, root, scoring) {
  const source = join(repoRoot, "services/local-connector/src");
  const connector = join(root, "app/connector");
  for (const name of [
    "score.mjs", "score-geometry.mjs", "score-geometry-self-test.mjs", "score-mesh.mjs", "score-placement.mjs",
  ]) {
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
    if (!file.endsWith(".ts") || /\.test(?:-helpers)?\.ts$/.test(file)) continue;
    const target = join(connector, file);
    const relativeScore = relative(dirname(target), join(scoring, "score.mjs")).split(sep).join("/");
    const specifier = relativeScore.startsWith(".") ? relativeScore : "./" + relativeScore;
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


export function portableCheck(...roots) {
  const buildRoots = roots.flatMap((root) =>
    [root.replaceAll("\\", "/"), root.replaceAll("/", "\\")].flatMap((spelling) =>
      ["utf8", "utf16le"].map((encoding) => Buffer.from(spelling, encoding)),
    ),
  );
  return (file, bytes) => {
    const payload = file.endsWith(".blend") ? unpackBlend(bytes) : bytes;
    if (buildRoots.some((root) => payload.includes(root))) {
      throw new Error("分发文件含构建机路径：" + file);
    }
  };
}
