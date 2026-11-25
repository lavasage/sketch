/**
 * 本机 Blender 独立窗口唤起与状态汇报桥。
 *
 * REQ-009 已彻底移除过期的无边框内嵌贴槽（SketchViewportHost.exe / docked）路径：
 * 统一收口为纯粹的「独立窗口唤起与状态汇报」，收到任何旧内嵌/隐藏请求一律降级按
 * `detached` 独立窗口处理，绝不把 Blender 改成无边框或藏起来。
 */

export type ViewportMode = "inline" | "fullscreen" | "hidden" | "detached" | "docked";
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

/** 保留旧请求字段类型兼容，独立窗口模式下不再用于像素贴槽。 */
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
};

export interface ViewportSyncRequest {
  mode: ViewportMode;
  slot?: ViewportSlot;
  rect?: ViewportRect;
  hostTitle?: string;
  focus?: boolean;
}

export interface ViewportSessionView {
  supported: boolean;
  state: ViewportSessionState;
  mode: "detached";
  docked: false;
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
  fullscreenExitRequested: false;
  diagnostics: null;
}

/** 连接器发给插件的视窗请求：插件据此把自己的独立窗口叫到前面。 */
export interface ViewportHint {
  revision: number;
  mode: "detached";
  focus: boolean;
}

export function deriveViewportState(input: {
  activePid: number | null;
  mode?: ViewportMode;
  docked?: boolean;
  hostDetail?: string;
}): ViewportSessionState {
  if (input.activePid === null || input.activePid <= 0) return "disconnected";
  return "connected";
}

export class ViewportBridge {
  private rect: ViewportRect | null = null;
  private slot: ViewportSlot | null = null;
  private desktop: ViewportDesktopView | null = null;
  private hint: ViewportHint | null = null;
  private pendingFocus: number | null = null;

  constructor(_executable?: string | null) {
    // 独立窗口模式不再拉起 SketchViewportHost.exe。
  }

  get supported(): boolean {
    return false;
  }

  sync(pid: number | null, request: ViewportSyncRequest): ViewportSessionView {
    if (request.rect) this.rect = request.rect;
    if (request.slot) this.slot = request.slot;
    // 任何旧内嵌/全屏/隐藏/docked 请求一律降级为 detached 独立窗口，绝不改无边框或隐藏。
    const focus = request.focus !== false;
    this.hint = {
      revision: Math.max(Date.now(), (this.hint?.revision ?? 0) + 1),
      mode: "detached",
      focus,
    };
    this.pendingFocus = pid && pid > 0 && focus ? this.hint.revision : null;

    if (pid === null || pid <= 0) {
      this.desktop = null;
      return this.status(null);
    }

    return this.status(pid);
  }

  detach(): void {
    this.pendingFocus = null;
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
    return this.desktop?.failure ?? null;
  }

  private messageFor(state: ViewportSessionState, failure: string | null): string {
    if (state === "disconnected") return "Blender 尚未连接";
    if (failure) return DESKTOP_FAILURE_TEXT[failure] ?? "独立窗口没起来";
    if (this.desktopReady()) return "已切到独立窗口，可以直接操作";
    return "正在把 Blender 窗口叫到前面";
  }

  private desktopReady(): boolean {
    return (
      this.pendingFocus === null &&
      this.desktop !== null &&
      !this.desktop.failure &&
      this.desktop.visible &&
      !this.desktop.minimized &&
      this.desktop.onScreen
    );
  }

  status(activePid: number | null): ViewportSessionView {
    const state = deriveViewportState({ activePid });
    const failure = state === "disconnected" ? null : this.desktopFailure();
    return {
      supported: false,
      state,
      mode: "detached",
      docked: false,
      pid: activePid !== null && activePid > 0 ? activePid : null,
      rect: this.rect,
      slot: this.slot,
      detail: state === "disconnected" ? "Blender 尚未连接" : state,
      message: this.messageFor(state, failure),
      failure,
      desktopReady: state !== "disconnected" && this.desktopReady(),
      desktop: this.desktop,
      fullscreenExitRequested: false,
      diagnostics: null,
    };
  }

  async close(): Promise<void> {
    // 无外部宿主子进程需要清理。
  }
}
