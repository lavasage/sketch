/**
 * 打 Windows 离线课堂包（P0-26）。
 *
 *   node tools/package-windows.mjs --out <输出目录> [--web <dist>] [--templates <目录>]
 *        [--zip <扩展 zip>] [--node <node.exe>] [--version <标签>]
 *
 * 产物是一棵可直接拷给学生机的目录：
 *
 *   Sketch课堂-<版本>/
 *     app/connector/        连接器（TypeScript 源码，靠随包 Node 24 直接跑）
 *     app/web/              课程网页构建产物
 *     app/templates/        Blender 练习副本
 *     runtime/node.exe      随包 Node 运行时（学生机不用另装）
 *     extension/            课堂插件 ZIP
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
import { join, relative, resolve } from "node:path";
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
const extensionZip = argument("zip");
const nodeExe = argument("node") ?? "C:\\Program Files\\nodejs\\node.exe";
const version = argument("version") ?? "candidate-20261119";

const SKIP = new Set(["connector.test.ts"]);
const packageDir = join(outRoot, `Sketch课堂-${version}`);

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

function launcher() {
  const lines = [
    "@echo off",
    "chcp 65001 >nul",
    "setlocal",
    "title Sketch 课堂启动器",
    'set "ROOT=%~dp0"',
    'if "%SKETCH_PORT%"=="" set "SKETCH_PORT=47821"',
    'set "URL=http://127.0.0.1:%SKETCH_PORT%/blender"',
    "",
    "rem 同一台机器只跑一份课堂：端口已在听，就只开浏览器，不再起第二个进程。",
    'netstat -ano | findstr ":%SKETCH_PORT% " | findstr "LISTENING" >nul',
    "if not errorlevel 1 goto open",
    "",
    'set "DATA=%LOCALAPPDATA%\\Sketch\\课堂数据"',
    'if not exist "%DATA%" mkdir "%DATA%"',
    'set "BLENDER_ARG="',
    'if exist "%ROOT%blender-path.txt" set /p BLENDER=<"%ROOT%blender-path.txt"',
    'if not "%BLENDER%"=="" set BLENDER_ARG=--blender "%BLENDER%"',
    "",
    "rem 服务和这个窗口分开：老师关掉服务窗口就停课，启动器自己可以退。",
    'start "Sketch 课堂服务（关掉此窗口即停课）" "%ROOT%runtime\\node.exe" ^',
    '  "%ROOT%app\\connector\\main.ts" ^',
    "  --port %SKETCH_PORT% ^",
    '  --data-dir "%DATA%" ^',
    '  --web "%ROOT%app\\web" ^',
    '  --templates "%ROOT%app\\templates" ^',
    "  %BLENDER_ARG%",
    "timeout /t 2 /nobreak >nul",
    "",
    ":open",
    'start "" "%URL%"',
    "echo.",
    "echo 课堂地址：%URL%",
    "echo 插件 ZIP 在 %ROOT%extension\\ 下，Blender 里用「从磁盘安装」。",
    "exit /b 0",
  ];
  return lines.join("\r\n");
}

const README = `# Sketch 课堂（离线包）

## 装之前

- 需要 **Blender 4.5 LTS**（已安装即可，不用装 Node、pnpm、Git、数据库）。
- 整台机器离线也能用：网页、连接器、练习副本、插件都在这个目录里。

## 上课

1. 双击 **启动课堂.cmd**，浏览器会打开课堂页。
2. Blender → \`Edit → Preferences → Add-ons → Install from Disk…\`，选 \`extension\` 目录里的 ZIP。
3. 网页里点「连接 Blender」拿六位配对码，填进 Blender 侧栏 \`N → 课堂\`。
4. 点「打开练习」，跟着网页一步步做。

## 同一台机器只开一份课堂

- 再双击一次「启动课堂.cmd」不会起第二个进程，它只会把浏览器指到已经开着的那一页。
- Blender 窗口也只会有一扇：连接器自己拉起、自己复用。想换练习就用网页上的按钮，不要手动再开 Blender 去打开别的文件。

## 数据在哪

- 练习、画面、作业都在 \`%LOCALAPPDATA%\\Sketch\\课堂数据\`。要备份就整目录拷走。

## 出问题

见 **教师验收步骤.md** 的五种情况。
`;

const TEACHER_STEPS = `# 教师验收步骤（一页）

记录环境：Windows 版本 ______ ｜ 浏览器 ______ ｜ Blender ______ ｜ 连接器端口 ______

| 步骤 | 怎么做 | 应该看到 | 用时 |
| --- | --- | --- | --- |
| 1 | 双击「启动课堂.cmd」 | 浏览器打开课堂页，黑窗口里打印地址与「支持指令」一行 | ______ |
| 2 | Blender 装插件 ZIP 并启用 | 侧栏 \`N → 课堂\` 首行显示 \`插件 v0.2.4 · 会话 xxxx\` | ______ |
| 3 | 网页生成配对码，填进 Blender | Blender 显示已连接；网页连接状态变「在线」 | ______ |
| 4 | 点「打开练习」，绕静物走三个位置各拍一张 | 网页 0/3 → 3/3；三张按顺序进入「比」 | ______ |
| 5 | 点「检查」，再刷新页面 | 有分数与星级；刷新后仍是 3/3 | ______ |
| 6 | 断网后再做一次检查 | 网页照常出分，作业留在本机 | ______ |

## 五种情况怎么恢复

| 情况 | 现象 | 恢复 |
| --- | --- | --- |
| Blender 装在别处 | 网页提示找不到 Blender | 网页「准备工具」里重新选 Blender 路径；或按下面「换 Blender 路径」 |
| 插件没启用 | 网页显示未配对 / 插件不在线 | Blender 偏好设置里勾上「Sketch 课堂」，重启 Blender 后再配对 |
| 端口被占 | 黑窗口报端口已被占用 | 换端口：\`set SKETCH_PORT=47822\` 后再双击启动 |
| Blender 被关掉 | 网页显示目标窗口离线 | 回网页点「打开练习」，连接器会重新拉起 Blender |
| 开了两个 Blender | 网页提示有多个窗口 | 关掉多余窗口；或用网页「重新配对」，只在你正在用的窗口里输入短码 |

## 换 Blender 路径

编辑 \`启动课堂.cmd\`，把最后一行 \`--blender\` 后面的路径改成你机器上的 \`blender.exe\`。
`;

async function main() {
  if (!existsSync(webDir)) throw new Error(`找不到网页构建产物：${webDir}`);
  if (!existsSync(templatesDir)) throw new Error(`找不到练习副本目录：${templatesDir}`);
  if (!existsSync(nodeExe)) throw new Error(`找不到 Node 运行时：${nodeExe}`);
  if (extensionZip !== null && !existsSync(extensionZip)) {
    throw new Error(`找不到插件 ZIP：${extensionZip}`);
  }

  await mkdir(packageDir, { recursive: true });
  await copyTree(
    join(repoRoot, "services", "local-connector", "src"),
    join(packageDir, "app", "connector"),
    (name) => !SKIP.has(name),
  );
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
  await writeFile(join(packageDir, "说明.md"), README, "utf8");
  await writeFile(join(packageDir, "教师验收步骤.md"), TEACHER_STEPS, "utf8");

  const files = await walk(packageDir);
  const manifest = {
    task: "SKETCH-P0-26",
    version,
    builtAt: new Date().toISOString(),
    blenderPath,
    files: [],
  };
  for (const file of files.sort()) {
    const absolute = join(packageDir, file);
    const info = await stat(absolute);
    manifest.files.push({
      file,
      bytes: info.size,
      sha256: (await digest(absolute)).slice(0, 16),
    });
  }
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
}

await main();
