/**
 * Blender 探测与启动。
 *
 * 三条口径来自任务卡和实测：
 * 1. 只有本机查到 4.5.x 才由连接器启动（`--version` 实探测，不猜文件名）。
 * 2. 启动成功只代表操作系统接受了进程，不代表练习已打开；后者只能由扩展回执确认。
 * 3. 不加 `--factory-startup`，否则用户显式启用的课堂扩展不会加载；仍带
 *    `--offline-mode --disable-autoexec`，断网可用且不执行场景内嵌脚本。
 */

import { spawn } from "node:child_process";
import { once } from "node:events";
import { access, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute } from "node:path";

/** 课堂支持的 Blender 系列；补丁版本不限。 */
export const SUPPORTED_BLENDER_SERIES = "4.5";

export interface LaunchedProcess {
  pid: number | null;
  /** 进程退出时兑现；连接器据此把 Blender 状态降级。 */
  exited: Promise<void>;
}

export async function probeBlenderVersion(executable: string, timeoutMs = 20_000): Promise<string> {
  if (!isAbsolute(executable)) throw new Error("Blender 路径必须是绝对路径。");
  await access(executable);
  const child = spawn(executable, ["--version"], {
    stdio: ["ignore", "pipe", "pipe"],
    shell: false,
    windowsHide: true,
  });
  let output = "";
  child.stdout?.setEncoding("utf8");
  child.stdout?.on("data", (chunk: string) => {
    output += chunk;
  });
  const timer = setTimeout(() => child.kill(), timeoutMs);
  try {
    await once(child, "close");
  } finally {
    clearTimeout(timer);
  }
  const match = /Blender\s+(\d+\.\d+\.\d+)/.exec(output);
  if (!match?.[1]) throw new Error(`无法从 ${basename(executable)} 读到 Blender 版本。`);
  return match[1];
}

export function isSupportedVersion(version: string): boolean {
  return version.startsWith(`${SUPPORTED_BLENDER_SERIES}.`);
}

export async function launchBlender(
  executable: string,
  exercisePath: string,
): Promise<LaunchedProcess> {
  if (!isAbsolute(executable) || !isAbsolute(exercisePath)) {
    throw new Error("启动参数必须是绝对路径。");
  }
  const child = spawn(executable, ["--offline-mode", "--disable-autoexec", exercisePath], {
    cwd: dirname(exercisePath),
    detached: true,
    stdio: "ignore",
    shell: false,
    windowsHide: false,
  });
  await once(child, "spawn");
  const exited = once(child, "exit").then(() => undefined);
  child.unref();
  return { pid: child.pid ?? null, exited };
}

/**
 * 用 Windows 自带的文件选择器挑 blender.exe。
 * 连接器不接收网页传来的路径，学生选的路径只在本机配置里落地。
 */
export async function pickBlenderExecutable(timeoutMs = 300_000): Promise<string | null> {
  const script = [
    "Add-Type -AssemblyName System.Windows.Forms | Out-Null",
    "$dialog = New-Object System.Windows.Forms.OpenFileDialog",
    "$dialog.Title = '选择 Blender 可执行文件'",
    "$dialog.Filter = 'Blender (blender.exe)|blender.exe|可执行文件 (*.exe)|*.exe'",
    "$dialog.CheckFileExists = $true",
    "if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $dialog.FileName }",
  ].join("; ");
  const child = spawn(
    "powershell.exe",
    ["-NoProfile", "-STA", "-NonInteractive", "-Command", script],
    { stdio: ["ignore", "pipe", "ignore"], shell: false, windowsHide: true },
  );
  let output = "";
  child.stdout?.setEncoding("utf8");
  child.stdout?.on("data", (chunk: string) => {
    output += chunk;
  });
  const timer = setTimeout(() => child.kill(), timeoutMs);
  try {
    await once(child, "close");
  } finally {
    clearTimeout(timer);
  }
  const chosen = output.trim().split(/\r?\n/).pop()?.trim() ?? "";
  return chosen.length > 0 ? chosen : null;
}

/** 学生在对话框里可能选中任意 exe；先确认它是常规文件，再交给版本探测。 */
export async function isUsableExecutable(path: string): Promise<boolean> {
  if (!isAbsolute(path)) return false;
  const info = await stat(path).catch(() => null);
  return info !== null && info.isFile() && info.size > 0;
}
