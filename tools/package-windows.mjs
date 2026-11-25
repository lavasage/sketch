/**
 * 打 Windows 离线课堂包（P0-26）。
 *
 *   node tools/package-windows.mjs --out <输出目录> [--web <dist>] [--templates <目录>]
 *        --zip <扩展 zip> --downloads <下载目录> [--node <node.exe>] [--version <标签>]
 *
 * 产物是一棵可直接拷给学生机的目录：
 *
 *   Sketch课堂-<版本>/
 *     app/connector/        连接器（TypeScript 源码，靠随包 Node 24 直接跑）
 *     app/web/              课程网页构建产物
 *     app/templates/        Blender 练习副本
 *     runtime/node.exe      随包 Node 运行时（学生机不用另装）
 *     extension/            课堂插件 ZIP
 *     app/web/downloads/    随包更新：插件 ZIP + 更新清单（网页可取，插件也读它）
 *     启动课堂.cmd          双击入口
 *     说明.md / 教师验收步骤.md
 *     产物清单.json          每个文件的 sha256，便于核对拿到的是哪一版
 *
 * 为什么这么装：连接器没有第三方运行时依赖，Node 24 能直接跑 .ts（类型剥离），
 * 所以只需要 node.exe + 源码即可，不用编译、不用装 pnpm。
 */

import { createHash } from "node:crypto";
import { copyFile, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import process from "node:process";

const repoRoot = resolve(import.meta.dirname, "..");

function argument(name) {
  const index = process.argv.indexOf(`--${name}`);
  if (index < 0) return null;
  const value = process.argv[index + 1];
  return value && !value.startsWith("--") ? value : null;
}

const outRoot = resolve(
  argument("out") ?? join(repoRoot, "..", "..", "Sandbox", "Verify", "SKETCH-P0-26", "candidate"),
);
const webDir = resolve(argument("web") ?? join(repoRoot, "apps", "web", "dist"));
const templatesDir = resolve(
  argument("templates") ?? join(repoRoot, "apps", "web", "public", "blender-lessons"),
);
const extensionZip = argument("zip") === null ? null : resolve(argument("zip"));
const downloadsDir = downloadsArgument();
const nodeExe = argument("node") ?? "C:\\Program Files\\nodejs\\node.exe";
const version = argument("version") ?? "candidate-20261119";

const isExcludedConnectorSource = (name) =>
  name.endsWith(".test.ts") ||
  name.endsWith(".test-helpers.ts") ||
  name === "validate-protocol.ts";
const isRuntimeScoringSource = (name) =>
  name.endsWith(".mjs") &&
  !name.endsWith(".test.mjs") &&
  !name.startsWith("check-") &&
  name !== "verify.mjs" &&
  name !== "score-live.mjs" &&
  name !== "score-structure-snapshots.mjs";
const packageDir = join(outRoot, `Sketch课堂-${version}`);

/**
 * 随包更新目录：协议第 10 节要求课堂包在 `downloads/` 放插件 ZIP 与更新清单。
 * 给了 `--zip` 就必须给 `--downloads`，否则学生机上的「检查更新」永远没有清单，
 * 与其静默少一件，不如在出包时就报错。
 */
function downloadsArgument() {
  const value = argument("downloads");
  if (value === null) {
    if (argument("zip") !== null) {
      throw new Error("给了 --zip 就要同时给 --downloads（随包更新清单与 ZIP 所在目录）。");
    }
    return null;
  }
  return resolve(value);
}

async function copyTree(source, target, filter = () => true) {
  await mkdir(target, { recursive: true });
  const entries = await readdir(source, { withFileTypes: true });
  for (const entry of entries) {
    const from = join(source, entry.name);
    const to = join(target, entry.name);
    if (entry.isDirectory()) {
      await copyTree(from, to, filter);
      continue;
    }
    if (!filter(entry.name)) continue;
    await copyFile(from, to);
  }
}

async function digest(path) {
  return createHash("sha256")
    .update(await readFile(path))
    .digest("hex");
}

async function walk(dir, base = dir, list = []) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) await walk(path, base, list);
    else list.push(relative(base, path).replaceAll("\\", "/"));
  }
  return list;
}

/**
 * 双击入口只做一件事：把 PowerShell 叫起来。
 *
 * 批处理按控制台的 OEM 代码页解码，中文提示在 UTF-8／GBK 之间必有一边乱码——实测连
 * `set "DATA=%LOCALAPPDATA%\Sketch\课堂数据"` 都会被拆坏。所以 .cmd 保持**纯 ASCII**，
 * 所有中文提示与逻辑放进 `tools/launch.ps1`（UTF-8 带 BOM，Windows PowerShell 5.1 认 BOM）。
 */
function launcher() {
  const lines = [
    "@echo off",
    "rem Keep this file ASCII-only. cmd decodes batch text in the OEM code page, so any",
    "rem non-ASCII here breaks paths on a GBK console. Logic and messages live in",
    "rem tools\\launch.ps1 (UTF-8 with BOM).",
    "setlocal",
    'powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\\launch.ps1" %*',
    "if errorlevel 1 pause",
    "exit /b %errorlevel%",
  ];
  return lines.join("\r\n");
}

function launchScript() {
  const lines = [
    "param([int]$Port = 0, [string]$Url = '')",
    "",
    "# Sketch 课堂启动器。支持本机离线课堂与未来自有域名服务器（通过 -Url 或 SKETCH_COURSE_URL）。",
    "# 本文件必须存成 UTF-8 **带 BOM**：Windows PowerShell 5.1 读无 BOM 的脚本会按 ANSI 解码。",
    "",
    '$ErrorActionPreference = "Stop"',
    '$ProgressPreference = "SilentlyContinue"',
    "",
    "function Open-ClassroomWindow([string]$TargetUrl) {",
    "  $edgeCandidates = @(",
    '    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",',
    '    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe"',
    "  )",
    "  $edge = $edgeCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1",
    "  if ($edge) {",
    '    $profileDir = Join-Path $env:LOCALAPPDATA "Sketch\\AppWindowProfile"',
    '    Start-Process -FilePath $edge -ArgumentList @("--app=$TargetUrl", "--start-maximized", "--user-data-dir=$profileDir")',
    "  } else {",
    "    Start-Process $TargetUrl",
    "  }",
    "}",
    "",
    "if ($Port -le 0) {",
    "  $Port = if ($env:SKETCH_PORT) { [int]$env:SKETCH_PORT } else { 47821 }",
    "}",
    "$root = Split-Path -Parent $PSScriptRoot",
    '$url = if ($Url) { $Url } elseif ($env:SKETCH_COURSE_URL) { $env:SKETCH_COURSE_URL } else { "http://127.0.0.1:$Port/blender" }',
    '$manifestPath = Join-Path $root "产物清单.json"',
    'if (-not (Test-Path -LiteralPath $manifestPath)) { throw "课堂包缺少产物清单，请重新解压完整的课堂包。" }',
    "$packageBuild = (Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json).packageBuild",
    'if ($packageBuild -cnotmatch "^[a-f0-9]{64}$") { throw "课堂包构建标识无效，请重新解压。" }',
    "",
    "# 端口上已经有人：先问它是不是本课堂、是不是这一版，再决定开桌面课堂窗还是停下。",
    '$probe = & (Join-Path $PSScriptRoot "probe-classroom.ps1") -Port $Port -PackageBuild $packageBuild',
    "",
    'if ($probe -eq "classroom-ok") {',
    "  Open-ClassroomWindow $url",
    '  Write-Host "课堂已经在运行：$url"',
    "  exit 0",
    "}",
    'if ($probe -eq "old-classroom") {',
    '  Write-Host "端口 $Port 上运行的是另一份课堂构建。"',
    '  Write-Host "请关掉那个课堂的服务窗口，再双击本启动器；本程序不会覆盖正在运行的服务。"',
    "  Read-Host 按回车关闭",
    "  exit 2",
    "}",
    'if ($probe -eq "other-service") {',
    '  Write-Host "端口 $Port 被别的程序占用，它不是本课堂。"',
    '  Write-Host "换端口：先执行  set SKETCH_PORT=47822  再双击启动器；或关掉占用端口的程序。"',
    "  Read-Host 按回车关闭",
    "  exit 3",
    "}",
    "",
    "# free：起服务。同一台机器只跑一份课堂；登记写进 %LOCALAPPDATA%\\Sketch\\classroom.json。",
    '$data = Join-Path $env:LOCALAPPDATA "Sketch\\课堂数据"',
    "New-Item -ItemType Directory -Force -Path $data | Out-Null",
    '$node = Join-Path $root "runtime\\node.exe"',
    "",
    "$arguments = @(",
    '  (Join-Path $root "app\\connector\\main.ts"),',
    '  "--port", "$Port",',
    '  "--data-dir", $data,',
    '  "--web", (Join-Path $root "app\\web"),',
    '  "--templates", (Join-Path $root "app\\templates"),',
    '  "--updates", (Join-Path $root "app\\web\\downloads"),',
    '  "--profile", "student",',
    '  "--package-build", $packageBuild',
    ")",
    "",
    "# 构建机上检测到过 Blender 就带上；换机器时删掉 blender-path.txt，改在网页里选。",
    '$blenderFile = Join-Path $root "blender-path.txt"',
    "if (Test-Path $blenderFile) {",
    "  $blender = (Get-Content $blenderFile -TotalCount 1).Trim()",
    '  if ($blender) { $arguments += @("--blender", $blender) }',
    "}",
    "",
    "# Start-Process 不替我们加引号：路径带空格时逐个补上，否则连接器收到半截路径。",
    '$quoted = $arguments | ForEach-Object { if ($_ -match "\\s") { "`"" + $_ + "`"" } else { $_ } }',
    "$service = Start-Process -FilePath $node -ArgumentList $quoted -WorkingDirectory $root -PassThru",
    'Write-Host "课堂服务已启动（进程 $($service.Id)）：$url"',
    'Write-Host "关掉那个「Sketch 课堂服务」窗口即停课。"',
    "Start-Sleep -Seconds 2",
    "Open-ClassroomWindow $url",
    'Write-Host "插件 ZIP 在 extension\\ 目录下，Blender 里用「从磁盘安装」。"',
    'Write-Host "网页里点「启动并连接 Blender」即可，不用抄配对码。"',
    "exit 0",
  ];
  return lines.join("\r\n");
}

const README = `# Sketch 课堂（离线包）

## 装之前

- 需要 **Blender 4.5 LTS**（已安装即可，不用装 Node、pnpm、Git、数据库）。
- 整台机器离线也能用：网页、连接器、练习副本、插件都在这个目录里。

## 上课

1. 双击 **启动课堂.cmd**，浏览器会打开课堂页。端口上已经有本课堂在跑时，它只开浏览器，不会再起第二个。
2. Blender → \`Edit → Preferences → Add-ons → Install from Disk…\`，选 \`extension\` 目录里的 ZIP。
3. 回网页点「启动并连接 Blender」：连接器会拉起 Blender，并把这扇窗口自动接上课堂——**不用填配对码**。
   桌面上已经开着的 Blender，就在那扇窗口的侧栏 \`N → 课堂\` 里点「接入此窗口」。
4. 点「打开练习」，跟着网页一步步做。

## 同一台机器只开一份课堂

- 再双击一次「启动课堂.cmd」不会起第二个进程；它会先确认端口上是本课堂，再只把浏览器指过去。
- 端口被别的程序占着，或占着的是旧版课堂：启动器会明说是哪一种，并停在这里，不会把人带到别人的页面，也不动正在运行的那个服务。
- 课堂只用学生选定的那一扇 Blender。换窗口请在目标窗口里点「接入此窗口」，网页上会显示窗口短号与当前文件名。

## 数据在哪

- 练习、画面、作业都在 \`%LOCALAPPDATA%\\Sketch\\课堂数据\`。要备份就整目录拷走。
- 本机登记在 \`%LOCALAPPDATA%\\Sketch\\classroom.json\`：桌面上的 Blender 靠它找到课堂，删掉不影响已有练习。

## 插件更新

- Blender 侧栏「课堂」里有「检查更新」：课堂包 \`downloads/\` 里带着清单与固定 ZIP，不联网。
- 装完提示保存工程、从课堂重新启动 Blender——插件不会被热替换。

## 出问题

见 **教师验收步骤.md** 的五种情况。
`;

function teacherSteps(addonVersion) {
  const versionLabel = addonVersion ? `v${addonVersion}` : "当前版本";
  return `# 教师验收步骤（一页）

记录环境：Windows 版本 ______ ｜ 浏览器 ______ ｜ Blender ______ ｜ 连接器端口 ______

| 步骤 | 怎么做 | 应该看到 | 用时 |
| --- | --- | --- | --- |
| 1 | 双击「启动课堂.cmd」 | 浏览器打开课堂页，黑窗口里打印地址与「支持指令」一行 | ______ |
| 2 | Blender 装插件 ZIP 并启用 | 侧栏 \`N → 课堂\` 首行显示 \`插件 ${versionLabel} · 会话 xxxx\` | ______ |
| 3 | 网页点「启动并连接 Blender」 | Blender 自己打开并接上，不用填码；网页显示窗口短号与当前文件名 | ______ |
| 3b | 关掉网页再打开一个桌面 Blender，在那扇里点「课堂 → 接入此窗口」 | 显示「已接入此窗口」；若另一扇还在用，会先问「确认换到本窗口？」 | ______ |
| 4 | 点「打开练习」，绕静物走三个位置各拍一张 | 网页 0/3 → 3/3；三张按顺序进入「比」 | ______ |
| 5 | 点「检查」，再刷新页面 | 有分数与星级；刷新后仍是 3/3 | ______ |
| 6 | 断网后再做一次检查 | 网页照常出分，作业留在本机 | ______ |

## 五种情况怎么恢复

| 情况 | 现象 | 恢复 |
| --- | --- | --- |
| Blender 装在别处 | 网页提示找不到 Blender | 网页「准备工具」里重新选 Blender 路径，或编辑 \`blender-path.txt\` 写一行完整路径 |
| 插件没启用 | 网页显示「等待选窗口」，Blender 里没有「课堂」侧栏 | 偏好设置里勾上「Sketch 课堂」，**完全退出 Blender 重开**（插件不热替换），再点「接入此窗口」 |
| 端口被占 | 黑窗口说「被别的程序占用」，或说「是旧版课堂」 | 换端口：\`set SKETCH_PORT=47822\` 后再双击；旧版课堂要关掉它的服务窗口 |
| Blender 被关掉 | 网页显示「已选窗口离线」 | 回到网页点「启动并连接 Blender」，或手动开 Blender 点「接入此窗口」；练习与成绩都在 |
| 开了两个 Blender | 网页显示「本机还连着 N 扇窗口」 | 在你要用的那一扇里点「接入此窗口」并确认换窗；另一扇不会被关闭 |

## 换 Blender 路径

编辑包里的 \`blender-path.txt\`（没有就新建一行），写完整的 \`blender.exe\` 路径，保存后再双击启动器。
网页「准备工具」里也能现选，选完会记在本机配置里。

## 启动器怎么判断「已经开着了」

它不只查端口有没有人听，还会用课堂自己的接口认门：能建会话、能读状态，且版本与指令对得上，才算「本课堂」，
这时只开浏览器。认出是旧版课堂、或端口被别的程序占用时，它会明说是哪一种并停下，**不会动正在运行的服务**。
`;
}

async function main() {
  if (!existsSync(webDir)) throw new Error(`找不到网页构建产物：${webDir}`);
  if (!existsSync(templatesDir)) throw new Error(`找不到练习副本目录：${templatesDir}`);
  if (!existsSync(nodeExe)) throw new Error(`找不到 Node 运行时：${nodeExe}`);
  if (extensionZip !== null && !existsSync(extensionZip)) {
    throw new Error(`找不到插件 ZIP：${extensionZip}`);
  }

  await mkdir(packageDir, { recursive: true });
  const connectorDstDir = join(packageDir, "app", "connector");
  await copyTree(
    join(repoRoot, "services", "local-connector", "src"),
    connectorDstDir,
    (name) => !isExcludedConnectorSource(name),
  );
  // 随包打入判分参考脚本，并把包内所有连接器模块中对 score.mjs 的跨仓相对导入改写为包内路径，
  // 确保脱离代码仓独立双击启动时不会报 ERR_MODULE_NOT_FOUND。
  const scoringSrcDir = join(repoRoot, "docs", "design", "levels", "tools");
  const scoringDstDir = join(packageDir, "app", "scoring");
  await copyTree(scoringSrcDir, scoringDstDir, isRuntimeScoringSource);
  const scoringDstFile = join(scoringDstDir, "score.mjs");
  for (const rel of await walk(connectorDstDir)) {
    if (!rel.endsWith(".ts")) continue;
    const filePath = join(connectorDstDir, rel);
    const source = await readFile(filePath, "utf8");
    const relativeScoring = relative(dirname(filePath), scoringDstFile).replaceAll("\\", "/");
    const targetSpecifier = JSON.stringify(
      relativeScoring.startsWith(".") ? relativeScoring : `./${relativeScoring}`,
    );
    const rewritten = source.replace(
      /["'](?:\.\.\/)+docs\/design\/levels\/tools\/score\.mjs["']/g,
      targetSpecifier,
    );
    if (rewritten !== source) {
      await writeFile(filePath, rewritten, "utf8");
    }
  }
  await copyTree(webDir, join(packageDir, "app", "web"));
  await copyTree(
    templatesDir,
    join(packageDir, "app", "templates"),
    (name) => !name.endsWith(".blend1"),
  );
  await mkdir(join(packageDir, "runtime"), { recursive: true });
  await copyFile(nodeExe, join(packageDir, "runtime", "node.exe"));

  if (extensionZip !== null) {
    await mkdir(join(packageDir, "extension"), { recursive: true });
    await copyFile(extensionZip, join(packageDir, "extension", extensionZip.split(/[\\/]/).pop()));
  }

  // 随包更新（协议第 10 节）：网页从 /downloads/ 取，插件靠 SKETCH_CLASSROOM_UPDATE_DIR 读。
  let downloads = null;
  if (downloadsDir !== null) {
    const updateZip = join(downloadsDir, "sketch_classroom.zip");
    const updateManifest = join(downloadsDir, "sketch_classroom-update.json");
    if (!existsSync(updateZip) || !existsSync(updateManifest)) {
      throw new Error(`下载目录里缺 sketch_classroom.zip 或更新清单：${downloadsDir}`);
    }
    // 网页下载的 ZIP 与 extension/ 里那份必须逐字节一致，否则学生装的与网页给的不是一版。
    if (extensionZip !== null && (await digest(updateZip)) !== (await digest(extensionZip))) {
      throw new Error("extension/ 的插件 ZIP 与 downloads/sketch_classroom.zip 不是同一份。");
    }
    const declaration = JSON.parse(await readFile(updateManifest, "utf8"));
    if (declaration.sha256 !== (await digest(updateZip))) {
      throw new Error("更新清单的 sha256 与 downloads/sketch_classroom.zip 不一致。");
    }
    await copyTree(
      downloadsDir,
      join(packageDir, "app", "web", "downloads"),
      (name) => name === "sketch_classroom.zip" || name === "sketch_classroom-update.json",
    );
    downloads = { version: declaration.version, sha256: declaration.sha256 };
  }

  await mkdir(join(packageDir, "tools"), { recursive: true });
  await copyFile(
    join(repoRoot, "tools", "launcher-probe.ps1"),
    join(packageDir, "tools", "probe-classroom.ps1"),
  );

  const blenderCandidates = [
    argument("blender") ?? "",
    "C:\\Program Files\\Blender Foundation\\Blender 4.5\\blender.exe",
    "C:\\Program Files\\Blender Foundation\\Blender 4.4\\blender.exe",
    "E:\\Sage\\Environment\\Sketch\\Blender\\blender-4.5.16-windows-x64\\blender.exe",
  ].filter((path) => path.length > 0);
  const blenderPath = blenderCandidates.find((path) => existsSync(path)) ?? null;
  if (blenderPath !== null) {
    // 只在构建机检测到就写一行；换机器时删掉这个文件，改由网页里选。
    await writeFile(join(packageDir, "blender-path.txt"), `${blenderPath}\r\n`, "utf8");
  }

  await writeFile(join(packageDir, "启动课堂.cmd"), launcher(), "utf8");
  // 带 BOM：PowerShell 5.1 靠它认出这是 UTF-8，否则中文提示与路径会按 ANSI 解码。
  await writeFile(join(packageDir, "tools", "launch.ps1"), `\uFEFF${launchScript()}`, "utf8");
  await writeFile(join(packageDir, "说明.md"), README, "utf8");
  await writeFile(
    join(packageDir, "教师验收步骤.md"),
    teacherSteps(downloads?.version ?? null),
    "utf8",
  );

  const files = await walk(packageDir);
  const manifest = {
    task: "SKETCH-P0-26",
    version,
    builtAt: new Date().toISOString(),
    blenderPath,
    extensionZip: extensionZip === null ? null : extensionZip.split(/[\\/]/).pop(),
    downloads,
    files: [],
  };
  const packageHash = createHash("sha256");
  packageHash.update(JSON.stringify({ version }));
  for (const file of files.sort()) {
    const absolute = join(packageDir, file);
    const info = await stat(absolute);
    const sha256 = await digest(absolute);
    packageHash.update(JSON.stringify([file, sha256]));
    manifest.files.push({
      file,
      bytes: info.size,
      sha256: sha256.slice(0, 16),
    });
  }
  manifest.packageBuild = packageHash.digest("hex");
  await writeFile(
    join(packageDir, "产物清单.json"),
    `${JSON.stringify(manifest, null, 1)}\n`,
    "utf8",
  );

  const total = manifest.files.reduce((sum, item) => sum + item.bytes, 0);
  console.log(`PACKAGED ${packageDir}`);
  console.log(
    `files=${manifest.files.length} bytes=${total} blender=${blenderPath ?? "(未检测到，网页里选)"}`,
  );
  if (downloads !== null) {
    console.log(`downloads=v${downloads.version} sha256=${downloads.sha256.slice(0, 16)}`);
  } else {
    console.log("downloads=(未放入，插件「检查更新」不可用)");
  }
}

await main();
