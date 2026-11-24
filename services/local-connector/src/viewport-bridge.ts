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

/** 相对课堂浏览器窗口客户区的比例，0 到 1。宿主自己换成物理像素。 */
export interface ViewportSlot {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface ViewportPixelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ViewportDiagnostics {
  hwnd: number;
  hostHwnd: number;
  hostClientRect: ViewportPixelRect | null;
  dpi: number;
  errorPx: number;
  target: ViewportPixelRect | null;
  actual: ViewportPixelRect | null;
  actualRect: ViewportPixelRect | null;
}

export interface ViewportSyncRequest {
  mode: ViewportMode;
  /** 有 slot 时忽略 rect。rect 只留给还没改完的旧页面。 */
  slot?: ViewportSlot;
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
  slot: ViewportSlot | null;
  detail: string;
  fullscreenExitRequested: boolean;
  diagnostics: ViewportDiagnostics | null;
}

export function deriveViewportState(input: {
  activePid: number | null;
  mode: ViewportMode;
  docked: boolean;
  hostDetail: string;
}): ViewportSessionState {
  if (input.activePid === null || input.activePid <= 0) return "disconnected";
  if (input.mode === "hidden") return "released";
  if (input.mode === "detached" || !input.docked) return "connected";
  if (input.mode === "fullscreen") return "fullscreen";
  if (input.hostDetail === "input_active") return "input_active";
  return "viewport_ready";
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
  private slot: ViewportSlot | null = null;
  private pid: number | null = null;
  private docked = false;
  private hostStatus = "idle";
  private hostDetail = "";
  private fullscreenExitRequested = false;
  private diagnostics: ViewportDiagnostics | null = null;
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
        escape?: boolean;
        hwnd?: number;
        hostHwnd?: number;
        dpi?: number;
        errorPx?: number;
        target?: { x?: number; y?: number; w?: number; h?: number };
        actual?: { x?: number; y?: number; w?: number; h?: number };
        hostClientRect?: { x?: number; y?: number; w?: number; h?: number };
      };
      if (typeof parsed.status === "string") this.hostStatus = parsed.status;
      if (typeof parsed.detail === "string") this.hostDetail = parsed.detail;
      if (typeof parsed.docked === "boolean") this.docked = parsed.docked;
      if (parsed.escape === true) this.fullscreenExitRequested = true;
      const rectOf = (value: { x?: number; y?: number; w?: number; h?: number } | undefined) =>
        value && [value.x, value.y, value.w, value.h].every((item) => typeof item === "number")
          ? { x: value.x as number, y: value.y as number, w: value.w as number, h: value.h as number }
          : null;
      const actual = rectOf(parsed.actual);
      this.diagnostics = {
        hwnd: typeof parsed.hwnd === "number" ? parsed.hwnd : 0,
        hostHwnd: typeof parsed.hostHwnd === "number" ? parsed.hostHwnd : 0,
        hostClientRect: rectOf(parsed.hostClientRect),
        dpi: typeof parsed.dpi === "number" ? parsed.dpi : 0,
        errorPx: typeof parsed.errorPx === "number" ? parsed.errorPx : -1,
        target: rectOf(parsed.target),
        actual,
        actualRect: actual,
      };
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
    if (request.slot) this.slot = request.slot;
    if (request.mode !== "fullscreen") this.fullscreenExitRequested = false;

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
      const payload: Record<string, unknown> = {
        cmd: "sync",
        pid,
        mode: request.mode,
        hostTitle: request.hostTitle ?? "素描场景",
        focus: request.focus === true,
      };
      if (this.slot) payload["slot"] = this.slot;
      else {
        payload["x"] = Math.round(this.rect?.x ?? 0);
        payload["y"] = Math.round(this.rect?.y ?? 0);
        payload["w"] = Math.round(this.rect?.width ?? 0);
        payload["h"] = Math.round(this.rect?.height ?? 0);
      }
      this.send(payload);
    }
    return this.status(pid);
  }

  detach(): void {
    this.mode = "detached";
    this.docked = false;
    this.fullscreenExitRequested = false;
    if (this.child) {
      this.send({ cmd: "detach" });
    }
  }

  status(activePid: number | null): ViewportSessionView {
    const state = deriveViewportState({
      activePid,
      mode: activePid === null || activePid <= 0 ? "detached" : this.mode,
      docked: this.docked,
      hostDetail: this.hostDetail,
    });
    return {
      supported: this.supported,
      state,
      mode: activePid === null || activePid <= 0 ? "detached" : this.mode,
      docked: state === "disconnected" ? false : this.docked,
      pid: activePid !== null && activePid > 0 ? activePid : null,
      rect: this.rect,
      slot: this.slot,
      detail: activePid === null || activePid <= 0 ? "Blender 尚未连接" : this.hostDetail || state,
      fullscreenExitRequested: this.fullscreenExitRequested,
      diagnostics: this.diagnostics,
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
