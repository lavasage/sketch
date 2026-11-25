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

/** 插件在自己进程里实测到的窗口状态（可见性、是否最小化、矩形、失败原因）。 */
export interface ViewportDesktopView {
  revision?: number;
  hwnd: number;
  pid: number;
  visible: boolean;
  minimized: boolean;
  foreground: boolean;
  onScreen: boolean;
  rect: ViewportPixelRect | null;
  failure: string | null;
}

/** 失败码统一在这里翻成平实中文，网页不用自己拼句子。 */
export const DESKTOP_FAILURE_TEXT: Record<string, string> = {
  blender_window_missing: "没找到 Blender 主窗口",
  window_minimized: "Blender 窗口还是最小化状态",
  window_hidden: "Blender 窗口被隐藏了",
  window_offscreen: "Blender 窗口跑到屏幕外面了",
  focus_denied: "系统没让 Blender 抢到前台",
  unsupported_platform: "这台机器不是 Windows，没法挪动原生窗口",
  host_window_missing: "没找到课堂窗口（浏览器那扇）",
  host_minimized: "课堂窗口被最小化了",
  slot_too_small: "右侧视窗槽位太小，贴不上",
  placement_mismatch: "窗口没贴准，误差超过 8 像素",
  blender_window_borderless_failed: "没能去掉窗口边框",
};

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
  /** 中文可读状态句，给网页直接显示。 */
  message: string;
  /** 失败码；没有失败为 null。 */
  failure: string | null;
  /** 独立窗口模式下，插件实测「窗口可见且没最小化、在屏幕内」。 */
  desktopReady: boolean;
  desktop: ViewportDesktopView | null;
  fullscreenExitRequested: boolean;
  diagnostics: ViewportDiagnostics | null;
}

/** 连接器发给插件的视窗请求：插件据此把自己的窗口摆到该有的样子。 */
export interface ViewportHint {
  revision: number;
  mode: ViewportMode;
  focus: boolean;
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
  private desktop: ViewportDesktopView | null = null;
  private hint: ViewportHint | null = null;
  private pendingFocus: number | null = null;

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
    // 每次网页同步都算一次新请求：插件按 revision 只执行一次，不做无谓的抢焦点。
    this.hint = {
      revision: Math.max(Date.now(), (this.hint?.revision ?? 0) + 1),
      mode: request.mode,
      // 「独立窗口」默认要把窗口叫到前台：网页老版本不带 focus，学生点了却什么都看不见。
      focus: request.mode === "detached" ? request.focus !== false : request.focus === true,
    };
    this.pendingFocus =
      pid && pid > 0 && this.mode === "detached" && this.hint.focus ? this.hint.revision : null;

    if (pid === null || pid <= 0) {
      if (this.child) this.send({ cmd: "detach" });
      this.docked = false;
      this.desktop = null;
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

  /** 插件心跳里带的窗口实测状态。只收选定窗口的，别被别的窗口刷掉。 */
  noteDesktop(report: ViewportDesktopView | null): void {
    if (this.pendingFocus !== null && report) {
      // 新插件明确应答本次请求；旧插件至少要实测到前台或给出失败原因。
      if (report.revision !== undefined && report.revision !== this.pendingFocus) return;
      if (report.foreground || report.failure) this.pendingFocus = null;
    }
    this.desktop = report;
  }

  /** 给插件的下一次轮询带上的视窗请求；插件按 revision 去重。 */
  pendingHint(): ViewportHint | null {
    return this.hint;
  }

  private desktopFailure(): string | null {
    if (this.pendingFocus !== null) return null;
    if (this.desktop?.failure) return this.desktop.failure;
    if (this.mode === "detached" || this.mode === "hidden") return null;
    if (this.docked) return null;
    // 宿主没贴上：按宿主自报的阶段给一个能指认原因的码，不留「什么都没发生」。
    if (this.hostDetail === "placement_mismatch") return "placement_mismatch";
    if (this.hostDetail === "minimized") return "host_minimized";
    if (this.hostDetail.startsWith("waiting for classroom client rect")) return "host_window_missing";
    if (this.hostDetail.startsWith("waiting for blender main window")) return "blender_window_missing";
    return null;
  }

  private messageFor(state: ViewportSessionState, failure: string | null): string {
    if (state === "disconnected") return "Blender 尚未连接";
    if (this.mode === "hidden") return "视窗已停泊";
    if (this.mode === "detached") {
      if (failure) return DESKTOP_FAILURE_TEXT[failure] ?? "独立窗口没起来";
      if (this.desktopReady()) return "已切到独立窗口，可以直接操作";
      return "正在把 Blender 窗口叫到前面";
    }
    if (this.docked) return state === "input_active" ? "正在视窗里操作" : "已嵌入右侧视窗";
    return failure ? DESKTOP_FAILURE_TEXT[failure] ?? "视窗还没贴上槽位" : "视窗还没贴上槽位";
  }

  private desktopReady(): boolean {
    return (
      this.mode === "detached" &&
      this.pendingFocus === null &&
      this.desktop !== null &&
      !this.desktop.failure &&
      this.desktop.visible &&
      !this.desktop.minimized &&
      this.desktop.onScreen
    );
  }

  status(activePid: number | null): ViewportSessionView {
    const state = deriveViewportState({
      activePid,
      mode: activePid === null || activePid <= 0 ? "detached" : this.mode,
      docked: this.docked,
      hostDetail: this.hostDetail,
    });
    const failure = state === "disconnected" ? null : this.desktopFailure();
    return {
      supported: this.supported,
      state,
      mode: activePid === null || activePid <= 0 ? "detached" : this.mode,
      docked: state === "disconnected" ? false : this.docked,
      pid: activePid !== null && activePid > 0 ? activePid : null,
      rect: this.rect,
      slot: this.slot,
      detail: activePid === null || activePid <= 0 ? "Blender 尚未连接" : this.hostDetail || state,
      message: this.messageFor(state, failure),
      failure,
      desktopReady: state !== "disconnected" && this.desktopReady(),
      desktop: this.desktop,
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
