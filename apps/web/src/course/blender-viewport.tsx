import { useEffect, useState, type ReactNode } from "react";
import {
  getViewportStatus,
  syncViewport,
  type ViewportStatus,
} from "../blender-classroom-live";
import { LocalImage } from "./local-image";
import { useBlenderConnection } from "./topbar";
import "./blender-viewport.css";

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
  /** 当前关卡名称，显示在舞台顶栏状态条里。 */
  lessonTitle: string;
  /** 当前这一练是否已在 Blender 中打开并就绪。 */
  connected: boolean;
  /** 舞台画框里渲染的内容（对照示范、实机原图回传、图上点选等）。 */
  mediaContent: ReactNode;
  /** 舞台头部右侧可选的干净切换控件（如「对照示范 / 我的画面」）。 */
  headerTabs?: ReactNode;
  /** 未连接或尚未打开本练时，舞台头部一键打开/启动入口。 */
  onOpenExercise?: () => void;
  openDisabled?: boolean;
  openLabel?: string;
  /** 舞台下方紧凑反馈条：最近一次实机原图、红笔批注与重新截图入口。 */
  feedbackStrip?: StageFeedback | undefined;
};

const detailLabels: Record<string, string> = {
  blender_window_missing: "没找到 Blender 窗口，可能已经被关掉了。",
  window_not_found: "没找到 Blender 窗口，可能已经被关掉了。",
  window_hidden: "Blender 窗口被隐藏了，还没显示出来。",
  window_minimized: "Blender 窗口最小化了，还没还原。",
  window_offscreen: "Blender 窗口跑到屏幕外了，还没挪回来。",
  focus_denied: "系统没让 Blender 抢到前台，点一下任务栏里的 Blender 也能继续。",
  unsupported_platform: "这台电脑的系统还不支持自动唤起窗口，请从任务栏切过去。",
  host_not_running: "本机窗口宿主没有启动。",
  host_launch_failed: "本机窗口宿主启动失败。",
};

/** 把回执里能说清的窗口原因翻成一句中文；没有原因时不吐英文键名。 */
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
  return "请点「打开或切到 Blender 独立窗口」重试，或从任务栏切过去。";
}

/**
 * 舞台头部真实连接状态（与顶栏同源）：
 * - 本机 Blender 未连接 → 「未连接 Blender」
 * - 本机 Blender 已连接、尚未打开本练 → 「已连接 · 待打开本练」
 * - 本机 Blender 已连接、本练已打开 → 「已连接 · 独立窗口」（优先显示宿主中文 message）
 */
export function viewportStatusLine(input: {
  blenderOnline: boolean;
  attemptReady: boolean;
  status?: ViewportStatus | undefined;
}): { label: string; detail: string; live: boolean } {
  if (!input.blenderOnline) {
    return {
      label: "未连接 Blender",
      detail: "先启动并连接本机 Blender，再开始练习。",
      live: false,
    };
  }
  if (!input.attemptReady) {
    return {
      label: "已连接 · 待打开本练",
      detail: "本机 Blender 已连上，点「打开这一练」即可在独立窗口载入本关场景。",
      live: true,
    };
  }
  const message = typeof input.status?.message === "string" ? input.status.message.trim() : "";
  if (input.status?.desktopReady === false) {
    return {
      label: message || "已连接 · 独立窗口待唤起",
      detail: viewportFailureReason(input.status),
      live: true,
    };
  }
  return {
    label: message || "已连接 · 独立窗口",
    detail: "Blender 在桌面独立窗口运行；做好后回到这里点「检查这一步」取回实机画面。",
    live: true,
  };
}

/**
 * 右侧固定 16:9 舞台（独立窗口架构）：
 * - 头部极简：左侧真实连接状态（与顶栏同源），右侧「对照示范 / 我的画面」切换 + 一键切到 Blender 独立窗口；
 * - 主画框：干净展示对照示范或学生实机回图；
 * - 下方：固定高度的实机状态与反馈条。
 */
export function BlenderViewportStage({
  lessonTitle,
  connected,
  mediaContent,
  headerTabs,
  onOpenExercise,
  openDisabled,
  openLabel,
  feedbackStrip,
}: Props) {
  const topbarConn = useBlenderConnection();
  const [vpStatus, setVpStatus] = useState<ViewportStatus>();
  const [busy, setBusy] = useState(false);
  const [actionNote, setActionNote] = useState("");
  const [stripRetryTick, setStripRetryTick] = useState(0);

  // 统一数据源：顶栏探测到断开时，即使页面还留着旧 attempt，也如实算未连接；
  // 顶栏刚进页还在 checking 时回退到页面自身的 connected 判定。
  const blenderOnline =
    topbarConn === "connected" ? true : topbarConn === "disconnected" ? false : connected;
  const attemptReady = blenderOnline && connected;

  const line = viewportStatusLine({
    blenderOnline,
    attemptReady,
    status: vpStatus,
  });

  useEffect(() => {
    if (!blenderOnline) {
      setVpStatus(undefined);
      return;
    }
    let active = true;
    const poll = () => {
      void getViewportStatus().then((status) => {
        if (active && status) setVpStatus(status);
      });
    };
    poll();
    const timer = window.setInterval(poll, 2000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [blenderOnline]);

  /** 一键唤起或前置 Blender 独立窗口。 */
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
      else setActionNote("连接器没有回应切窗请求，请确认课堂连接器还在运行。");
    } finally {
      setBusy(false);
    }
  }

  const resolvedOpenLabel =
    openLabel ?? (blenderOnline ? "打开这一练" : "打开这一练（启动 Blender）");

  return (
    <div className="bv-stage">
      <div className="bv-bar">
        <div className="bv-bar-left">
          <span className="bv-dot" data-live={line.live ? "on" : "off"} aria-hidden="true" />
          <span className="bv-status" title={line.detail}>
            {line.label}
          </span>
          <span className="bv-sep" aria-hidden="true" />
          <span className="bv-lesson">{lessonTitle}</span>
        </div>
        <div className="bv-bar-actions">
          {headerTabs}
          {blenderOnline ? (
            <button
              type="button"
              className="bv-btn"
              disabled={busy}
              onClick={() => void openDesktop()}
              title="还原最小化的 Blender 窗口并前置聚焦"
            >
              打开或切到 Blender 独立窗口
            </button>
          ) : (
            onOpenExercise && (
              <button
                type="button"
                className="bv-btn bv-btn-primary"
                disabled={openDisabled}
                onClick={onOpenExercise}
              >
                {resolvedOpenLabel}
              </button>
            )
          )}
        </div>
      </div>

      <div className="bv-media-frame">{mediaContent}</div>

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
                (attemptReady
                  ? "Blender 在独立窗口，做好后点左栏「检查这一步」"
                  : blenderOnline
                    ? "Blender 已连接 · 点左栏「打开这一练」载入本关场景"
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
              {attemptReady ? "就绪 · 随时检查" : "打开练习后可截图"}
            </span>
          )}
        </div>
      </aside>
    </div>
  );
}
