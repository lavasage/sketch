/**
 * 本机 Blender 原生视窗贴合桥（Windows 像素级无边框贴合，兼容本机与未来远程域名服务器）。
 *
 * 状态机清晰区分五种态：
 * - disconnected：尚无在线的已选 Blender 进程
 * - connected：Blender 已连接，等待进入内嵌视窗或独立运行
 * - viewport_ready：原生 Blender 已无边框贴合到网页右侧 16:9 槽位
 * - input_active：学生正在原生 Blender 视窗内操作
 * - fullscreen：原生 Blender 已铺满课堂窗口（顶部留网页退出条）
 * - released：视窗已隐藏停泊或已恢复独立系统边框
 */

import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";

export type ViewportMode = "inline" | "fullscreen" | "hidden" | "detached";
export type ViewportSessionState =
  | "disconnected"
  | "connected"
  | "viewport_ready"
  | "input_active"
  | "fullscreen"
  | "released";

export interface ViewportRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ViewportSyncRequest {
  mode: ViewportMode;
  rect?: ViewportRect;
  hostTitle?: string;
  focus?: boolean;
}

export interface ViewportSessionView {
  supported: boolean;
  state: ViewportSessionState;
  mode: ViewportMode;
  docked: boolean;
  pid: number | null;
  rect: ViewportRect | null;
  detail: string;
}

export function resolveViewportHostExecutable(explicit?: string | null): string | null {
  if (process.platform !== "win32") return null;
  const candidates = [
    explicit ?? "",
    join(process.cwd(), "runtime", "SketchViewportHost.exe"),
    join(import.meta.dirname, "..", "..", "runtime", "SketchViewportHost.exe"),
    join(import.meta.dirname, "..", "..", "..", "tools", "viewport-host", "SketchViewportHost.exe"),
  ].filter((item) => item.length > 0);
  for (const path of candidates) {
    if (existsSync(path)) return path;
  }
  return null;
}

export class ViewportBridge {
  private readonly executable: string | null;
  private child: ChildProcessWithoutNullStreams | null = null;
  private mode: ViewportMode = "detached";
  private rect: ViewportRect | null = null;
  private pid: number | null = null;
  private docked = false;
  private hostStatus = "idle";
  private hostDetail = "";
  private buffer = "";

  constructor(executable?: string | null) {
    this.executable = executable === null ? null : resolveViewportHostExecutable(executable);
  }

  get supported(): boolean {
    return this.executable !== null;
  }

  private ensureChild(): ChildProcessWithoutNullStreams | null {
    if (this.executable === null) return null;
    if (this.child && !this.child.killed && this.child.exitCode === null) {
      return this.child;
    }
    try {
      const child = spawn(this.executable, [], {
        stdio: ["pipe", "pipe", "pipe"],
        shell: false,
        windowsHide: true,
      });
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        this.buffer += chunk;
        let newline = this.buffer.indexOf("\n");
        while (newline >= 0) {
          const line = this.buffer.slice(0, newline).trim();
          this.buffer = this.buffer.slice(newline + 1);
          if (line) this.handleHostLine(line);
          newline = this.buffer.indexOf("\n");
        }
      });
      child.on("exit", () => {
        if (this.child === child) {
          this.child = null;
          this.docked = false;
        }
      });
      this.child = child;
      return child;
    } catch {
      return null;
    }
  }

  private handleHostLine(line: string): void {
    try {
      const parsed = JSON.parse(line) as {
        status?: string;
        detail?: string;
        docked?: boolean;
      };
      if (typeof parsed.status === "string") this.hostStatus = parsed.status;
      if (typeof parsed.detail === "string") this.hostDetail = parsed.detail;
      if (typeof parsed.docked === "boolean") this.docked = parsed.docked;
    } catch {
      // 忽略非 JSON 行
    }
  }

  private send(payload: Record<string, unknown>): void {
    const child = this.ensureChild();
    if (!child || !child.stdin.writable) return;
    try {
      child.stdin.write(`${JSON.stringify(payload)}\n`);
    } catch {
      // 子进程已退出，下次 sync 自动重建
    }
  }

  sync(pid: number | null, request: ViewportSyncRequest): ViewportSessionView {
    this.pid = pid;
    this.mode = request.mode;
    if (request.rect) this.rect = request.rect;

    if (pid === null || pid <= 0) {
      if (this.child) this.send({ cmd: "detach" });
      this.docked = false;
      return this.status(null);
    }

    if (request.mode === "detached") {
      if (this.child) this.send({ cmd: "detach" });
      this.docked = false;
      return this.status(pid);
    }

    if (this.supported) {
      this.send({
        cmd: "sync",
        pid,
        mode: request.mode,
        x: Math.round(this.rect?.x ?? 0),
        y: Math.round(this.rect?.y ?? 0),
        w: Math.round(this.rect?.width ?? 0),
        h: Math.round(this.rect?.height ?? 0),
        hostTitle: request.hostTitle ?? "素描场景",
        focus: request.focus === true,
      });
    }
    return this.status(pid);
  }

  detach(): void {
    this.mode = "detached";
    this.docked = false;
    if (this.child) {
      this.send({ cmd: "detach" });
    }
  }

  status(activePid: number | null): ViewportSessionView {
    if (activePid === null || activePid <= 0) {
      return {
        supported: this.supported,
        state: "disconnected",
        mode: "detached",
        docked: false,
        pid: null,
        rect: this.rect,
        detail: "Blender 尚未连接",
      };
    }
    let state: ViewportSessionState = "connected";
    if (this.mode === "hidden" || this.mode === "detached") {
      state = this.mode === "hidden" ? "released" : "connected";
    } else if (this.mode === "fullscreen") {
      state = "fullscreen";
    } else if (this.hostStatus === "inline" && this.hostDetail === "input_active") {
      state = "input_active";
    } else if (this.docked || this.mode === "inline") {
      state = "viewport_ready";
    }
    return {
      supported: this.supported,
      state,
      mode: this.mode,
      docked: this.docked,
      pid: activePid,
      rect: this.rect,
      detail: this.hostDetail || state,
    };
  }

  async close(): Promise<void> {
    const child = this.child;
    this.child = null;
    this.docked = false;
    if (!child) return;
    try {
      if (child.stdin.writable) {
        child.stdin.write('{"cmd":"quit"}\n');
        child.stdin.end();
      }
    } catch {
      // ignore
    }
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        try {
          child.kill();
        } catch {
          // ignore
        }
        resolve();
      }, 1500);
      child.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
}
