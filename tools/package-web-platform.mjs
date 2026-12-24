import { checkPlatformOrigins } from "./platform-origins.mjs";
/** node tools/package-web-platform.mjs --web <dist> --origins platform --out <空目录> [--zip] */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve, sep } from "node:path";
import { parseArgs } from "node:util";
import { parseRemoteOrigins } from "../services/local-connector/src/connector/http.ts";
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

function readCompanionJson(archive, path) {
  // Pass Unicode paths directly to tar.exe. On Windows its listing uses the system code page.
  for (const member of [path, `./${path}`, `*/${path}`]) {
    const result = spawnSync("tar.exe", ["-xOf", archive, member], { encoding: "utf8", windowsHide: true });
    if (result.error) throw result.error;
    if (result.status !== 0) continue;
    try {
      return JSON.parse(result.stdout.replace(/^\uFEFF/, ""));
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
  }
}

function deploymentReadme(archive, hash) {
  const config = readCompanionJson(archive, "app/connector/companion-config.json");
  const override = companion ? readCompanionJson(archive, "allowed-origins.json") : undefined;
  const manifest = readCompanionJson(archive, "产物清单.json");
  const readOrigins = (value) => Array.isArray(value)
    ? parseRemoteOrigins(value.filter((origin) => typeof origin === "string").join(","))
    : [];
  const overriddenOrigins = readOrigins(Array.isArray(override) ? override : override?.allowedOrigins);
  const origins = overriddenOrigins.length ? overriddenOrigins : readOrigins(config?.allowedOrigins);
  const originsText = origins.length ? origins.map((origin) => `\`${origin}\``).join("、")
    : config || override ? "无精确 HTTPS 来源" : "未读取到助手包的来源配置";
  const pna = override?.allowPrivateNetwork ?? config?.allowPrivateNetwork;
  checkPlatformOrigins(origins, pna);
  const pnaText = typeof pna === "boolean" ? `\`allowPrivateNetwork: ${pna}\`` : "未读取到 PNA 配置";
  const blender = manifest?.bundledBlender?.version;
  const downloadVersion = blender ? undefined : manifest?.blenderDownload?.version;
  const assistantPackage = downloadVersion ? "Windows 本地助手安装包" : "Windows 本地助手离线安装包";
  const blenderText = downloadVersion ? `Blender 获取方式：自动联网下载便携版 Blender ${downloadVersion}`
    : `内置便携版 Blender ${blender ?? (manifest ? "未内置" : "助手清单未提供版本")}`;
  const install = downloadVersion
    ? `。未检测到本机 Blender 4.5 时，安装器会自动联网下载并部署便携版 Blender ${downloadVersion}（国内镜像优先，失败时回退至官方源，并校验 SHA-256）。随后安装或升级课程插件并启动本地连接器。学生无需手动前往官网下载 Blender。`
    : `，即可${blender ? "自动部署内置便携版 Blender、" : ""}安装或升级课程插件并启动本地连接器。${blender ? "学生无需另行下载 Blender。" : "实操需要可用的 Blender。"}`;
  return `# 3D 光影画室（Sketch）飞书接入包

本包包含静态 Web 课程应用和 ${assistantPackage}。网页可嵌入飞书或在线平台，学生通过本机助手连接 Blender 完成 3D 实操。

## 文件

- \`index.html\` 是课程入口，\`assets/\` 包含站点脚本、样式和资源。
- \`./downloads/${filename}\` 是 Windows 本机助手，含课程插件。同名 \`.sha256\` 文件用于校验。
- \`./downloads/sketch_classroom.zip\` 是独立的 Blender 课程插件包。
- \`./blender-lessons/...\` 是课程静态资源。
- \`README.md\` 是本接入说明。

## 接入与运行

- 课程为纯前端静态 SPA，使用哈希路由。首页 \`#/\`、准备页 \`#prepare\`、课堂 \`#/unit/...\`、我的画册 \`#/portfolio\`。站点无服务端 API，无需后端路由重写。
- 网页构建使用 \`base: "./"\`，资源与下载链接均使用相对路径。可直接部署在任意子目录（例如 \`/courses/sketch-3d-studio/\`）或网站根目录。部署到子目录时无需占用站点根路径，请使用带末尾斜杠的子目录地址或直接访问该目录下的 \`index.html\`。
- 学生进入 \`#prepare\` 后，网页检测本机助手，默认地址为 \`http://127.0.0.1:47821\`。首次使用时，学生从准备页下载助手 ZIP，解压后运行 \`安装并启动助手.exe\`${install}
- 助手通过 \`app/connector/companion-config.json\` 配置精确 HTTPS 来源和私有网络访问（PNA）。网页向本机 \`POST /local-blender/v1/browser/session\` 获取会话令牌，后续请求携带 \`Authorization: Bearer <token>\`。若网页的最终 HTTPS 来源变化，在助手包根目录更新 \`allowed-origins.json\`，或使用 \`--origins\` 重打包。

## 本包构建信息

- 提交 \`${sha}\`
- 助手包 SHA-256 \`${hash}\`
- HTTPS 允许来源 ${originsText}
- 私有网络访问 ${pnaText}
- ${blenderText}
`;
}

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
  await writeFile(join(site, "README.md"), deploymentReadme(target, hash), "utf8");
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
  console.log("DOWNLOAD", "./downloads/" + filename);
  console.log("SHA256", hash);
} finally {
  if (dirname(resolve(stage)) === outputRoot && stage.startsWith(join(outputRoot, ".building-"))) {
    await rm(stage, { recursive: true, force: true });
  }
}
