/** Check only by default. The Blender manifest owns the next source version. */
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import process from "node:process";

const root = resolve(import.meta.dirname, "..");
const source = path => readFile(resolve(root, path), "utf8");
const manifest = await source("extensions/sketch_classroom/blender_manifest.toml");
const version = /^version\s*=\s*"(\d+\.\d+\.\d+)"\s*$/m.exec(manifest)?.[1];
if (!version) throw new Error("插件清单缺少有效版本号");
const targets = [
  ["extensions/sketch_classroom/api.py", /^ADDON_VERSION = "(\d+\.\d+\.\d+)"$/m],
  ["services/local-connector/src/protocol.ts", /^export const CLASSROOM_ADDON_VERSION = "(\d+\.\d+\.\d+)";$/m],
];
const files = await Promise.all(targets.map(async ([path, pattern]) => {
  const text = await source(path);
  const match = pattern.exec(text);
  if (!match) throw new Error("找不到版本声明 " + path);
  return { path, text, declaration: match[0], value: match[1] };
}));
for (const { path, text, declaration, value } of files) {
  if (value === version) continue;
  if (!process.argv.includes("--sync")) throw new Error(path + " 与插件清单不一致，请运行 node tools/classroom-version.mjs --sync");
  await writeFile(resolve(root, path), text.replace(declaration, declaration.replace(value, version)));
}
const published = JSON.parse(await source("apps/web/public/downloads/sketch_classroom-update.json"));
console.log("课堂源码 v" + version + " · 当前下载包 v" + published.version);
if (process.argv.includes("--release") && published.version !== version) {
  throw new Error("封版前请先对齐下载包与源码版本。");
}
