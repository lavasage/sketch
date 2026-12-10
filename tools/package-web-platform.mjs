/** node tools/package-web-platform.mjs --web <dist> --origins <HTTPS 来源> --out <空目录> [--zip] */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve, sep } from "node:path";
import { parseArgs } from "node:util";
import { copy, digest, files } from "./package-portable.mjs";

const repo = resolve(import.meta.dirname, "..");
const { values } = parseArgs({
  options: {
    ...Object.fromEntries(["web", "companion", "origins", "out", "blender-dir"].map((key) => [key, { type: "string" }])),
    zip: { type: "boolean" },
  },
});
if (Boolean(values.companion) === Boolean(values.origins)) {
  throw new Error("请用 --companion 指定已构建的助手 ZIP，或用 --origins 指定精确 HTTPS 来源来构建助手。");
}
if (values["blender-dir"] !== undefined && !values.origins) {
  throw new Error("--blender-dir 需要与 --origins 一起使用。");
}

const sha = execFileSync("git", ["rev-parse", "--short=7", "HEAD"], {
  cwd: repo, encoding: "utf8", windowsHide: true,
}).trim();
const web = await realpath(resolve(values.web ?? join(repo, "apps/web/dist")));
const out = resolve(values.out ?? join(repo, "../../../Sandbox/Verify/Sketch", "web-platform-" + sha));
const companion = values.companion ? await realpath(resolve(values.companion)) : null;
const filename = "sketch-companion-win64.zip";

if (!(await stat(join(web, "index.html"))).isFile()) throw new Error("网页构建缺少 index.html。");
if (companion && (!(await stat(companion)).isFile() || !companion.toLowerCase().endsWith(".zip"))) {
  throw new Error("--companion 必须指向助手 ZIP 文件。");
}
function assertOutsideWeb(directory) {
  if ((directory + sep).toLowerCase().startsWith((web + sep).toLowerCase())) {
    throw new Error("输出目录不能位于网页构建目录内。");
  }
}
assertOutsideWeb(out);
await mkdir(out, { recursive: true });
const outputRoot = await realpath(out);
assertOutsideWeb(outputRoot);
if ((await readdir(outputRoot)).length) throw new Error("目标目录必须为空：" + out);
const zipPath = outputRoot + ".zip";
if (values.zip && (existsSync(zipPath) || existsSync(zipPath + ".sha256"))) {
  throw new Error("目标部署 ZIP 或校验文件已存在：" + zipPath);
}

const stage = await mkdtemp(join(outputRoot, ".building-"));
try {
  let archive = companion;
  if (!archive) {
    const companionOut = join(stage, "companion");
    const blenderArgs = values["blender-dir"] === undefined ? [] : ["--blender-dir", values["blender-dir"]];
    execFileSync(process.execPath, [
      join(import.meta.dirname, "package-companion.mjs"), "--out", companionOut, "--origins", values.origins,
      ...blenderArgs,
    ], { cwd: repo, stdio: "inherit", windowsHide: true });
    const [name] = (await readdir(companionOut)).filter((file) => file.endsWith(".zip"));
    if (!name) throw new Error("助手构建没有生成 ZIP。");
    archive = join(companionOut, name);
  }

  const site = join(stage, "web");
  for await (const file of files(web)) await copy(join(web, file), join(site, file));
  const target = join(site, "downloads", filename);
  await copy(archive, target);
  const hash = await digest(target);
  await writeFile(target + ".sha256", hash + "  " + filename + "\n");
  if (values.zip) {
    const stagedZip = join(stage, "deployment.zip");
    execFileSync("tar.exe", [
      "-a", "--options", "zip:hdrcharset=UTF-8", "-cf", stagedZip, "-C", site, ".",
    ], { windowsHide: true, stdio: "inherit" });
    const zipHash = await digest(stagedZip);
    await writeFile(stagedZip + ".sha256", zipHash + "  " + basename(zipPath) + "\n");
    await rename(stagedZip, zipPath);
    await rename(stagedZip + ".sha256", zipPath + ".sha256");
    console.log("ZIP", zipPath);
    console.log("ZIP SHA256", zipHash);
  }
  for (const entry of await readdir(site)) await rename(join(site, entry), join(outputRoot, entry));
  console.log("PACKAGED", out);
  console.log("DOWNLOAD", "/downloads/" + filename);
  console.log("SHA256", hash);
} finally {
  if (dirname(resolve(stage)) === outputRoot && stage.startsWith(join(outputRoot, ".building-"))) {
    await rm(stage, { recursive: true, force: true });
  }
}
