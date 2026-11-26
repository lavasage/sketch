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
import { access } from "node:fs/promises";
import { basename, dirname, isAbsolute, join } from "node:path";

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

/**
 * 显式启动时交给子进程的三样东西（第 9.2 节、第 10 节）。
 *
 * 子进程里的插件靠它们自己完成配对：地址不必手填、一次性码不必手抄、
 * 随包更新目录也不必问学生。缺 `SKETCH_CLASSROOM_UPDATE_DIR` 时插件不提供更新。
 */
export interface ClassroomStartup {
  connectorUrl: string;
  pairingCode?: string;
  updatesDir: string;
  /** 本机登记的 profile：子进程里的插件读同名那一份登记，非 student 不碰学生的。 */
  profile?: string;
  /** 登记目录；隔离试产把目录也换掉时，子进程要知道去哪儿读。 */
  registryDir?: string;
}

export async function launchBlender(
  executable: string,
  exercisePath?: string,
  startup?: ClassroomStartup,
): Promise<LaunchedProcess> {
  if (!isAbsolute(executable) || (exercisePath !== undefined && !isAbsolute(exercisePath))) {
    throw new Error("启动参数必须是绝对路径。");
  }
  const args = ["--offline-mode", "--disable-autoexec"];
  // 显式启动不打开任何练习：只把 Blender 打开并接上课堂（第 9.2 节）。
  if (exercisePath) args.push(exercisePath);
  const child = spawn(executable, args, {
    cwd: dirname(exercisePath ?? executable),
    detached: true,
    stdio: "ignore",
    shell: false,
    windowsHide: false,
    ...(startup
      ? {
          env: {
            ...process.env,
            SKETCH_CLASSROOM_CONNECTOR: startup.connectorUrl,
            SKETCH_CLASSROOM_UPDATE_DIR: startup.updatesDir,
            ...(startup.profile ? { SKETCH_CLASSROOM_PROFILE: startup.profile } : {}),
            ...(startup.registryDir ? { SKETCH_CLASSROOM_REGISTRY_DIR: startup.registryDir } : {}),
            ...(startup.pairingCode ? { SKETCH_CLASSROOM_STARTUP_CODE: startup.pairingCode } : {}),
          },
        }
      : {}),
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
    "[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)",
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

/** Windows 安装程序的常见系统级与用户级目录。候选必须经过实际版本探测。 */
export function windowsBlenderCandidates(): string[] {
  if (process.platform !== "win32") return [];
  const programFiles = process.env["ProgramW6432"] ?? process.env["ProgramFiles"];
  const local = process.env["LOCALAPPDATA"];
  return [programFiles, local && join(local, "Programs")]
    .filter((base): base is string => !!base && isAbsolute(base))
    .map((base) => join(base, "Blender Foundation", "Blender 4.5", "blender.exe"));
}
