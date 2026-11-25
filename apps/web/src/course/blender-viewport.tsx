import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  getViewportStatus,
  syncViewport,
  type ViewportMode,
  type ViewportStatus,
} from "../blender-classroom-live";
import { LocalImage } from "./local-image";
import "./blender-viewport.css";

export type StageTab = "live" | "media";

/** 舞台下方的紧凑实机状态与反馈条（P1-4）。 */
export type StageFeedback = {
  /** 最近一次实机检查原图地址（优先 homework.frameUrl）。 */
  imageUrl?: string | undefined;
  imageAlt?: string | undefined;
  /** 拍摄时间或来源短标签。 */
  capturedAt?: string | undefined;
  /** 红笔批注（≤ 2 行）。 */
  verdict?: string | undefined;
  passed?: boolean | undefined;
  /** 截图状态说明。 */
  shotStatus?: string | undefined;
  /** 「重新截图」入口回调。 */
  onRetryShot?: (() => void) | undefined;
  retryDisabled?: boolean | undefined;
  retryReason?: string | undefined;
};

type Props = {
  /** 当前关卡名称，显示在 16:9 视窗顶栏状态条里。 */
  lessonTitle: string;
  /** 是否已经连上本机 Blender（打开练习后或顶栏已连接）。 */
  connected: boolean;
  /** 默认页签：独立窗口主架构下默认展示「示范与回图」。 */
  defaultTab?: StageTab;
  /** 外部强制切换（例如检查完自动切到回图对照）。 */
  activeTab?: StageTab;
  onTabChange?: (tab: StageTab) => void;
  /** 「示范与回图」页签里渲染的内容（对照范例、实机原图回传、图上点选等）。 */
  mediaContent: ReactNode;
  /** 未连接或尚未打开练习时，在舞台里提供的快捷动作（打开练习 / 启动并连接 Blender）。 */
  onOpenExercise?: () => void;
  openDisabled?: boolean;
  openLabel?: string;
  /** 全屏模式顶部条上的快捷「检查」按钮。 */
  onQuickCheck?: (() => void) | undefined;
  quickCheckLabel?: string;
  quickCheckDisabled?: boolean;
  /** 当前步骤简短提示，在全屏模式顶部条里持续可见。 */
  stepHint?: string;
  /** 舞台下方紧凑反馈条：最近一次实机原图、红笔批注与重新截图入口。 */
  feedbackStrip?: StageFeedback | undefined;
  /** 视窗回执上抛：左栏状态句与右栏顶栏读同一份，避免左右不一致。 */
  onStatusChange?: (report: {
    status?: ViewportStatus | undefined;
    detached: boolean;
    docked: boolean;
  }) => void;
};

/** 暖纸占位里的自绘画架线稿（P1-3：24 网格 1.5px 铅笔线，不做暗块）。 */
function EaselSketch() {
  return (
    <svg
      className="bv-easel-art"
      viewBox="0 0 120 88"
      width="120"
      height="88"
      fill="none"
      aria-hidden="true"
    >
      <path d="M44 18 L60 8 L76 18" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <rect
        x="26"
        y="18"
        width="68"
        height="44"
        rx="1.5"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      <path
        d="M36 52 L50 36 L61 46 L72 32 L84 52"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray="3 2.5"
      />
      <path d="M22 62 H98" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M44 62 L34 82 M76 62 L86 82 M60 62 V80" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

/** 槽位相对当前浏览器客户区的比例。宿主再用窗口句柄换成物理像素。 */
export function slotRatio(
  box: { left: number; top: number; width: number; height: number },
  viewport: { width: number; height: number },
) {
  const width = viewport.width || 1;
  const height = viewport.height || 1;
  return {
    left: box.left / width,
    top: box.top / height,
    width: box.width / width,
    height: box.height / height,
  };
}

function measureSlotRatio(element: HTMLElement) {
  const box = element.getBoundingClientRect();
  return slotRatio(box, { width: window.innerWidth, height: window.innerHeight });
}

const stateLabels: Record<string, string> = {
  disconnected: "还没连上 Blender",
  connected: "Blender 在独立窗口",
  viewport_ready: "已嵌在右侧",
  input_active: "已嵌在右侧 · 正在操作",
  fullscreen: "全屏操作中",
  released: "窗口已取出到桌面",
};

/** 后端/宿主的原因码翻成中文；认不出来的一律说清「没说明」，不把英文键名抛给学生。 */
const detailLabels: Record<string, string> = {
  blender_window_missing: "没找到 Blender 窗口，可能已经被关掉了。",
  window_not_found: "没找到 Blender 窗口，可能已经被关掉了。",
  window_hidden: "Blender 窗口被隐藏了，还没显示出来。",
  window_minimized: "Blender 窗口最小化了，还没还原。",
  window_offscreen: "Blender 窗口跑到屏幕外了，还没挪回来。",
  focus_denied: "系统没让 Blender 抢到前台，点一下任务栏里的 Blender 也能继续。",
  unsupported_platform: "这台电脑的系统还不支持自动唤起窗口，请从任务栏切过去。",
  host_not_running: "本机贴合宿主没有启动。",
  host_launch_failed: "本机贴合宿主启动失败。",
  invalid_slot: "网页给的槽位无效，请刷新页面再试。",
  slot_too_small: "右侧槽位太小，还没有可贴的区域。",
  geometry_mismatch: "窗口位置没对上槽位。",
  idle: "宿主还没收到摆放指令。",
  input_active: "学生正在视窗里操作。",
};

/**
 * 这一屏的视窗状态：左右栏读同一份回执，不再各说各的。
 * 0.2.28 起后端直接给中文 `message` 与独立窗口实测 `desktopReady`，优先照它显示；
 * 老回执缺字段时退回 `docked`／`state`，都没有就如实说「在独立窗口但没确认可用」。
 */
export function viewportStatusLine(input: {
  connected: boolean;
  detached: boolean;
  fullscreen: boolean;
  status?: ViewportStatus | undefined;
}): { label: string; detail: string; docked: boolean } {
  const status = input.status;
  const docked = status?.docked === true;
  const desktopReady = status?.desktopReady === true;
  const message = typeof status?.message === "string" ? status.message.trim() : "";
  if (!input.connected) {
    return {
      label: "还没连上 Blender",
      detail: "先在舞台上打开练习并连上本机 Blender。",
      docked: false,
    };
  }
  if (docked) {
    return input.fullscreen
      ? {
          label: message || stateLabels["fullscreen"] || "全屏操作中",
          detail: "Blender 铺满课堂画面，按 Esc 或点「退出全屏」回到双栏。",
          docked: true,
        }
      : {
          label: message || stateLabels["viewport_ready"] || "已嵌在右侧",
          detail: "真实 Blender 画面贴在这个槽里，鼠标、滚轮与快捷键都是原生操作。",
          docked: true,
        };
  }
  if (input.detached) {
    return desktopReady
      ? {
          label: message || "Blender 在独立窗口",
          detail: "Blender 已在桌面独立运行，可直接操作；回到网页点「检查」即可取回画面。",
          docked: false,
        }
      : {
          label: message || "Blender 在独立窗口，但还没确认可用",
          detail: `${viewportFailureReason(status)}可点「打开或切到 Blender 独立窗口」重试。`,
          docked: false,
        };
  }
  return {
    label: message || "视窗还没贴上槽位",
    detail: "连接还在，但原生窗口没有落进这个槽。可重试贴合、改用独立窗口，或看诊断详情。",
    docked: false,
  };
}

/** 把回执里能说清的失败原因翻成一句中文；没有原因时如实说没有。 */
export function viewportFailureReason(status?: ViewportStatus | undefined): string {
  const failure = typeof status?.failure === "string" ? status.failure : "";
  const detail = status?.detail ?? "";
  const code = failure || detail;
  const desktop = status?.desktop;
  if (code && detailLabels[code]) return detailLabels[code];
  if (desktop?.minimized) return "Blender 窗口最小化了，还没还原。";
  if (desktop?.visible === false) return "Blender 窗口不可见，还没显示出来。";
  if (desktop?.onScreen === false) return "Blender 窗口跑到屏幕外了，还没挪回来。";
  if (!code) return "宿主没有回具体原因。";
  return "宿主回的说明见下方诊断详情。";
}

/**
 * 右侧固定 16:9 舞台（REQ-004 独立窗口主架构）：
 *
 * - 默认页签是「示范与回图」：对照范例 + 学生自己的实机原图回传，不假装嵌了 Blender；
 * - Blender 在桌面上独立运行。舞台只留一个固定尺寸的槽位和一句真实窗口状态，
 *   主按钮「打开或切到 Blender 独立窗口」发 `{ mode: "detached", focus: true }`；
 * - 需要内嵌时由学生显式点「尝试贴进网页」（旧路径保留，但不再默认，也不自动抢焦点）；
 * - 顶栏状态一律读连接器回执（`message` / `desktopReady` / `docked`），不写死文案。
 */
export function BlenderViewportStage({
  lessonTitle,
  connected,
  defaultTab = "media",
  activeTab,
  onTabChange,
  mediaContent,
  onOpenExercise,
  openDisabled,
  openLabel = "启动并连接 Blender",
  onQuickCheck,
  quickCheckLabel = "检查这一步",
  quickCheckDisabled,
  stepHint,
  feedbackStrip,
  onStatusChange,
}: Props) {
  const [internalTab, setInternalTab] = useState<StageTab>(defaultTab);
  const tab = activeTab ?? internalTab;
  const setTab = (next: StageTab) => {
    setInternalTab(next);
    onTabChange?.(next);
  };

  const [fullscreen, setFullscreen] = useState(false);
  const [vpStatus, setVpStatus] = useState<ViewportStatus>();
  /** 学生显式要求贴进网页时才走内嵌（旧路径）；不是主路径，也不默认抢焦点。 */
  const [inlineAttempt, setInlineAttempt] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionNote, setActionNote] = useState("");
  const [stripRetryTick, setStripRetryTick] = useState(0);
  const slotRef = useRef<HTMLDivElement>(null);
  const lastRectKey = useRef("");

  const docked = vpStatus?.docked === true;
  const desktopReady = vpStatus?.desktopReady === true;
  const line = viewportStatusLine({
    connected,
    detached: connected && !docked,
    fullscreen,
    status: vpStatus,
  });

  /** 只读回执：不再每 450ms 往宿主推 inline 槽位。 */
  useEffect(() => {
    if (!connected) {
      setVpStatus(undefined);
      setInlineAttempt(false);
      return;
    }
    let active = true;
    const poll = () => {
      void getViewportStatus().then((status) => {
        if (active && status) setVpStatus(status);
      });
    };
    poll();
    const timer = window.setInterval(poll, 1000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [connected]);

  /** 内嵌（旧路径）：只有学生点了「尝试贴进网页」才把槽位推给宿主。 */
  const pushSlot = useCallback((mode: ViewportMode, focus = false) => {
    const element = slotRef.current;
    if (!element) return;
    const slot = measureSlotRatio(element);
    if (slot.width < 0.05 || slot.height < 0.05) return;
    const key = `${mode}:${slot.left.toFixed(4)},${slot.top.toFixed(4)},${slot.width.toFixed(4)},${slot.height.toFixed(4)}`;
    if (!focus && key === lastRectKey.current) return;
    lastRectKey.current = key;
    void syncViewport({
      mode,
      slot,
      hostTitle: document.title || "素描场景",
      focus,
    }).then((next) => {
      if (next) setVpStatus(next);
    });
  }, []);

  useEffect(() => {
    if (!connected || !inlineAttempt || tab !== "live") return;
    const desiredMode: ViewportMode = fullscreen ? "fullscreen" : "inline";
    pushSlot(desiredMode, fullscreen);

    const element = slotRef.current;
    const observer =
      element && typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => pushSlot(desiredMode))
        : undefined;
    if (element && observer) observer.observe(element);

    const onWindowChange = () => pushSlot(desiredMode);
    window.addEventListener("resize", onWindowChange);
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      pushSlot(desiredMode);
    }, 900);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", onWindowChange);
      window.clearInterval(timer);
    };
  }, [connected, fullscreen, inlineAttempt, pushSlot, tab]);

  /** 离开实练页时把窗口交还给桌面，而不是藏起来——学生还要在 Blender 里继续。 */
  useEffect(() => {
    return () => {
      void syncViewport({ mode: "detached", hostTitle: document.title || "素描场景" });
    };
  }, []);

  useEffect(() => {
    onStatusChange?.({ status: vpStatus, detached: connected && !docked, docked });
  }, [connected, docked, onStatusChange, vpStatus]);

  useEffect(() => {
    if (!fullscreen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setFullscreen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [fullscreen]);

  /** 打开或切到独立窗口：带 focus，宿主据此还原最小化窗口并前置。 */
  async function openDesktop() {
    setBusy(true);
    setActionNote("");
    try {
      const next = await syncViewport({
        mode: "detached",
        hostTitle: document.title || "素描场景",
        focus: true,
      });
      if (next) setVpStatus(next);
      else setActionNote("连接器没有回应取窗请求，请确认课堂连接器还在运行。");
      setInlineAttempt(false);
      setFullscreen(false);
    } finally {
      setBusy(false);
    }
  }

  /** 旧路径：把这个槽位交给宿主做无边框贴合。 */
  async function tryInline() {
    setBusy(true);
    setActionNote("");
    try {
      setInlineAttempt(true);
      setTab("live");
      const element = slotRef.current;
      if (!element) return;
      const slot = measureSlotRatio(element);
      const next = await syncViewport({
        mode: "inline",
        slot,
        hostTitle: document.title || "素描场景",
        focus: true,
      });
      if (next) setVpStatus(next);
    } finally {
      setBusy(false);
    }
  }

  /** 从网页槽位里取出窗口，回到桌面独立运行。 */
  async function backToDesktop() {
    setInlineAttempt(false);
    lastRectKey.current = "";
    setBusy(true);
    try {
      const next = await syncViewport({
        mode: "detached",
        hostTitle: document.title || "素描场景",
        focus: true,
      });
      if (next) setVpStatus(next);
      setTab("media");
    } finally {
      setBusy(false);
    }
  }

  const diagnostics = vpStatus?.diagnostics;

  return (
    <div
      className={`bv-stage${fullscreen ? " bv-stage-fullscreen" : ""}`}
      data-mode={fullscreen ? "fullscreen" : tab}
    >
      <div className="bv-bar">
        <div className="bv-bar-left">
          <span
            className="bv-dot"
            data-live={connected && (docked || desktopReady) ? "on" : "off"}
            aria-hidden="true"
          />
          <span className="bv-status" title={line.detail}>
            {line.label}
          </span>
          <span className="bv-sep" aria-hidden="true" />
          <span className="bv-lesson">{lessonTitle}</span>
          {fullscreen && stepHint && <span className="bv-step-hint">· {stepHint}</span>}
        </div>
        <div className="bv-bar-actions">
          {!fullscreen && (
            <div className="bv-tabs" role="tablist" aria-label="右侧舞台切换">
              <button
                type="button"
                role="tab"
                aria-selected={tab === "media"}
                className="bv-tab"
                onClick={() => setTab("media")}
              >
                示范与回图
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "live"}
                className="bv-tab"
                onClick={() => setTab("live")}
              >
                实时视窗
              </button>
            </div>
          )}
          {fullscreen && onQuickCheck && (
            <button
              type="button"
              className="bv-btn bv-btn-primary"
              disabled={quickCheckDisabled}
              onClick={onQuickCheck}
            >
              {quickCheckLabel}
            </button>
          )}
          {/* 控件位置固定：切到示范页也不消失，暂时不能用就置灰并写明原因。 */}
          {!fullscreen && connected && (
            <button
              type="button"
              className="bv-btn"
              disabled={busy}
              onClick={() => void (docked ? backToDesktop() : openDesktop())}
              title={
                docked
                  ? "把 Blender 取出到桌面独立窗口"
                  : "打开或切到 Blender 独立窗口：还原最小化的窗口并前置聚焦"
              }
            >
              {docked ? "取出独立窗口" : "打开或切到 Blender 独立窗口"}
            </button>
          )}
          {!fullscreen && !docked && (
            <button
              type="button"
              className="bv-btn"
              disabled={!connected || busy}
              title={connected ? "旧路径：把 Blender 无边框贴进这个槽位" : "先打开练习连上 Blender"}
              onClick={() => void tryInline()}
            >
              尝试贴进网页
            </button>
          )}
          {!fullscreen && (
            <button
              type="button"
              className="bv-btn"
              disabled={!connected || !docked}
              title={
                !connected
                  ? "先打开练习连上 Blender"
                  : !docked
                    ? "贴进网页后才能放大；独立窗口请直接在桌面上放大"
                    : "在课堂画面内放大 Blender（Esc 退出）"
              }
              onClick={() => setFullscreen((prev) => !prev)}
            >
              {fullscreen ? "退出全屏 (Esc)" : "放大"}
            </button>
          )}
        </div>
      </div>

      {tab === "live" ? (
        <div
          className="bv-canvas-frame"
          ref={slotRef}
          data-connected={connected || undefined}
          data-docked={connected && docked ? "true" : undefined}
          data-desktop={docked ? undefined : "true"}
        >
          {connected && docked ? null : (
            <div className="bv-placeholder">
              <EaselSketch />
              {connected ? (
                <>
                  <p className="bv-placeholder-title">
                    {desktopReady ? "去 Blender 独立窗口操作" : "等待 Blender 窗口就位"}
                  </p>
                  <p className="bv-placeholder-sub">
                    {desktopReady
                      ? "在 Blender 独立窗口做好这一步，再回到这里点「检查这一步」取回实机画面。"
                      : line.detail}
                  </p>
                  {!desktopReady && (
                    <p className="bv-placeholder-reason" role="status">
                      原因：{viewportFailureReason(vpStatus)}
                    </p>
                  )}
                  {actionNote && (
                    <p className="bv-placeholder-reason" role="status">
                      {actionNote}
                    </p>
                  )}
                  <div className="bv-placeholder-actions">
                    <button
                      type="button"
                      className="bv-btn bv-btn-stage"
                      disabled={busy}
                      onClick={() => void openDesktop()}
                    >
                      {desktopReady ? "打开或切到 Blender 独立窗口" : "重试唤起 Blender 独立窗口"}
                    </button>
                    {onOpenExercise && (
                      <button
                        type="button"
                        className="bv-btn bv-btn-stage"
                        disabled={openDisabled}
                        onClick={onOpenExercise}
                      >
                        {openLabel}
                      </button>
                    )}
                    <button
                      type="button"
                      className="bv-btn bv-btn-stage"
                      onClick={() => setTab("media")}
                    >
                      看示范与回图
                    </button>
                  </div>
                  <details className="bv-diagnostics">
                    <summary>看诊断详情</summary>
                    <dl>
                      <div>
                        <dt>视窗进程</dt>
                        <dd>{vpStatus?.pid ?? "无"}</dd>
                      </div>
                      <div>
                        <dt>Blender 窗口句柄</dt>
                        <dd>{vpStatus?.desktop?.hwnd ?? diagnostics?.hwnd ?? "无"}</dd>
                      </div>
                      <div>
                        <dt>窗口在前台</dt>
                        <dd>{vpStatus?.desktop?.foreground ? "是" : "否"}</dd>
                      </div>
                      <div>
                        <dt>在屏幕内</dt>
                        <dd>
                          {vpStatus?.desktop?.onScreen === undefined
                            ? "未回报"
                            : vpStatus.desktop.onScreen
                              ? "是"
                              : "否"}
                        </dd>
                      </div>
                      <div>
                        <dt>落位误差</dt>
                        <dd>
                          {typeof diagnostics?.errorPx === "number" && diagnostics.errorPx >= 0
                            ? `${diagnostics.errorPx} 像素`
                            : "宿主未回报"}
                        </dd>
                      </div>
                      <div>
                        <dt>屏幕缩放</dt>
                        <dd>
                          {diagnostics?.dpi
                            ? `${Math.round((diagnostics.dpi / 96) * 100)}%`
                            : "未回报"}
                        </dd>
                      </div>
                    </dl>
                    <p className="bv-diagnostics-note">
                      把这些数字报给老师，可以判断是窗口被最小化、句柄变了，还是屏幕缩放没对上。
                    </p>
                  </details>
                </>
              ) : (
                <>
                  <p className="bv-placeholder-title">还没连上 Blender</p>
                  <p className="bv-placeholder-sub">
                    点下方按钮启动并连接。去 Blender 独立窗口操作，做好后回到这里点「检查这一步」。
                  </p>
                  <div className="bv-placeholder-actions">
                    {onOpenExercise && (
                      <button
                        type="button"
                        className="course-primary bv-btn-stage"
                        disabled={openDisabled}
                        onClick={onOpenExercise}
                      >
                        {openLabel}
                      </button>
                    )}
                    <a className="bv-btn bv-btn-stage" href="#prepare">
                      打开准备工具
                    </a>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="bv-media-frame">{mediaContent}</div>
      )}

      {!fullscreen && (
        <aside className="bv-feedback-strip" aria-label="实机状态与反馈">
          <div className="bv-fb-thumb">
            {feedbackStrip?.imageUrl ? (
              <LocalImage
                key={`${feedbackStrip.imageUrl}:${stripRetryTick}`}
                src={feedbackStrip.imageUrl}
                alt={feedbackStrip.imageAlt ?? "最近一次实机检查画面"}
              />
            ) : (
              <span className="bv-fb-thumb-empty">我的画</span>
            )}
          </div>
          <div className="bv-fb-body" aria-live="polite">
            <p
              className="bv-fb-verdict"
              data-passed={
                feedbackStrip?.passed === undefined ? undefined : String(feedbackStrip.passed)
              }
            >
              {actionNote ||
                feedbackStrip?.verdict ||
                "检查后，这里会留下最近一次实机画面与红笔批注。"}
            </p>
            <p className="bv-fb-meta">
              {feedbackStrip?.capturedAt
                ? `${feedbackStrip.capturedAt} · ${feedbackStrip.shotStatus ?? "实机原图"}`
                : feedbackStrip?.shotStatus ??
                  (connected
                    ? "Blender 在独立窗口，做好后点左栏「检查这一步」"
                    : "未连接 Blender · 先启动并连接再开始练习")}
            </p>
          </div>
          <div className="bv-fb-actions">
            {feedbackStrip?.onRetryShot ? (
              <>
                <button
                  type="button"
                  className="bv-fb-retry"
                  disabled={feedbackStrip.retryDisabled}
                  aria-describedby={
                    feedbackStrip.retryDisabled && feedbackStrip.retryReason
                      ? "bv-fb-retry-reason"
                      : undefined
                  }
                  onClick={() => {
                    setStripRetryTick((t) => t + 1);
                    feedbackStrip.onRetryShot?.();
                  }}
                >
                  重新截图
                </button>
                {feedbackStrip.retryDisabled && feedbackStrip.retryReason && (
                  <span id="bv-fb-retry-reason" className="bv-fb-reason">
                    {feedbackStrip.retryReason}
                  </span>
                )}
              </>
            ) : (
              <span className="bv-fb-reason">
                {connected ? "就绪 · 随时检查" : "连上后可截图"}
              </span>
            )}
          </div>
        </aside>
      )}
    </div>
  );
}
