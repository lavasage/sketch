import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  getViewportStatus,
  syncViewport,
  type ViewportMode,
  type ViewportStatus,
} from "../blender-classroom-live";
import "./blender-viewport.css";

export type StageTab = "live" | "media";

type Props = {
  /** 当前关卡名称，显示在 16:9 视窗顶栏状态条里。 */
  lessonTitle: string;
  /** 是否已经连上本机 Blender（打开练习后或顶栏已连接）。 */
  connected: boolean;
  /** 外部控制默认显示的舞台页签：实机视窗，还是示范／实拍对照图。 */
  defaultTab?: StageTab;
  /** 外部强制切换（例如拍满 3 张后自动切到回图对照）。 */
  activeTab?: StageTab;
  onTabChange?: (tab: StageTab) => void;
  /** 当选择「示范与回图」页签时渲染的内容（参考图、实拍回图、消失线、图上点选等）。 */
  mediaContent: ReactNode;
  /** 未连接或尚未打开练习时，在视窗里提供的快捷动作（打开练习 / 启动并连接 Blender）。 */
  onOpenExercise?: () => void;
  openDisabled?: boolean;
  openLabel?: string;
  /** 全屏模式顶部条上的快捷「检查」按钮。 */
  onQuickCheck?: (() => void) | undefined;
  quickCheckLabel?: string;
  quickCheckDisabled?: boolean;
  /** 当前步骤简短提示，在全屏模式顶部条里持续可见。 */
  stepHint?: string;
};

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
  disconnected: "未连接",
  connected: "已连接 · 独立窗口",
  viewport_ready: "实时视窗就绪",
  input_active: "正在 Blender 内操作",
  fullscreen: "全屏沉浸中",
  released: "视窗已停泊",
};

/**
 * 统一的右侧 16:9 实机舞台：
 * - 「实时视窗」页签把本机真实 Blender 像素级贴合到 16:9 槽位（0 延迟、原生键鼠、支持一键全屏）；
 * - 「示范与回图」页签停泊 Blender 并展示参考图、实拍对比、消失线或图上点选，不跳版、不丢进度；
 * - 切到「独立窗口」可随时恢复 Blender 原生系统边框，兼容双屏习惯。
 */
export function BlenderViewportStage({
  lessonTitle,
  connected,
  defaultTab = "live",
  activeTab,
  onTabChange,
  mediaContent,
  onOpenExercise,
  openDisabled,
  openLabel = "打开练习并嵌入 Blender",
  onQuickCheck,
  quickCheckLabel = "检查这一步",
  quickCheckDisabled,
  stepHint,
}: Props) {
  const [internalTab, setInternalTab] = useState<StageTab>(defaultTab);
  const tab = activeTab ?? internalTab;
  const setTab = (next: StageTab) => {
    setInternalTab(next);
    onTabChange?.(next);
  };

  const [fullscreen, setFullscreen] = useState(false);
  const [detached, setDetached] = useState(false);
  const [vpStatus, setVpStatus] = useState<ViewportStatus>();
  const slotRef = useRef<HTMLDivElement>(null);
  const lastRectKey = useRef("");
  const sawHostFullscreen = useRef(false);

  const pushSync = useCallback(
    (mode: ViewportMode, focus = false) => {
      if (mode === "detached" || mode === "hidden") {
        lastRectKey.current = mode;
        void syncViewport({ mode, hostTitle: document.title || "素描场景" }).then((next) => {
          if (next) setVpStatus(next);
        });
        return;
      }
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
    },
    [],
  );

  // 同步当前视窗状态（内嵌 / 全屏 / 停泊 / 独立窗口）
  useEffect(() => {
    if (!connected) {
      setVpStatus(undefined);
      return;
    }
    if (detached) {
      pushSync("detached");
      return;
    }
    if (tab !== "live") {
      pushSync("hidden");
      return;
    }
    const desiredMode: ViewportMode = fullscreen ? "fullscreen" : "inline";
    pushSync(desiredMode, fullscreen);

    const element = slotRef.current;
    const observer =
      element && typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => pushSync(desiredMode))
        : undefined;
    if (element && observer) observer.observe(element);

    const onWindowChange = () => pushSync(desiredMode);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && fullscreen) {
        setFullscreen(false);
      }
    };
    const onVisibility = () => {
      if (document.hidden) {
        pushSync("hidden");
        return;
      }
      pushSync(desiredMode);
    };

    window.addEventListener("resize", onWindowChange);
    window.addEventListener("scroll", onWindowChange, true);
    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("visibilitychange", onVisibility);
    // 窗口被拖动时没有 move 事件。页面藏起时不再把视窗同步回 inline。
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      pushSync(desiredMode);
      if (!fullscreen) return;
      void getViewportStatus().then((status) => {
        if (!status) return;
        if (status.fullscreenExitRequested) {
          sawHostFullscreen.current = false;
          setFullscreen(false);
          return;
        }
        if (status.mode === "fullscreen" || status.state === "fullscreen") {
          sawHostFullscreen.current = true;
        }
      });
    }, 450);

    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", onWindowChange);
      window.removeEventListener("scroll", onWindowChange, true);
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("visibilitychange", onVisibility);
      window.clearInterval(timer);
    };
  }, [connected, detached, fullscreen, pushSync, tab]);

  // 离开实练页时自动停泊 Blender（不关闭、不丢未保存改动）
  useEffect(() => {
    return () => {
      void syncViewport({ mode: "hidden", hostTitle: document.title || "素描场景" });
    };
  }, []);

  const docked = vpStatus?.docked === true;
  const badgeText = !connected
    ? "未连接 Blender"
    : detached
      ? "独立窗口模式"
      : !docked
        ? "视窗还没贴上"
        : (stateLabels[vpStatus?.state ?? ""] ?? "实时视窗就绪");

  return (
    <div
      className={`bv-stage${fullscreen ? " bv-stage-fullscreen" : ""}`}
      data-mode={fullscreen ? "fullscreen" : tab}
    >
      <div className="bv-bar">
        <div className="bv-bar-left">
          <span
            className="bv-dot"
            data-live={connected && tab === "live" && !detached ? "on" : "off"}
            aria-hidden="true"
          />
          <span className="bv-status">{badgeText}</span>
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
                aria-selected={tab === "live"}
                className="bv-tab"
                onClick={() => setTab("live")}
              >
                实时视窗
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "media"}
                className="bv-tab"
                onClick={() => setTab("media")}
              >
                示范与回图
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
          {tab === "live" && (
            <>
              {connected && !fullscreen && (
                <button
                  type="button"
                  className="bv-btn"
                  onClick={() => setDetached((prev) => !prev)}
                  title="在页内嵌入和独立桌面窗口之间切换"
                >
                  {detached ? "嵌回网页" : "独立窗口"}
                </button>
              )}
              {!detached && (
                <button
                  type="button"
                  className="bv-btn"
                  disabled={!connected}
                  title={connected ? "全屏操作 Blender（Esc 退出）" : "先打开练习连上 Blender，即可一键放大全屏"}
                  onClick={() => setFullscreen((prev) => !prev)}
                >
                  {fullscreen ? "退出全屏 (Esc)" : "放大全屏"}
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {tab === "live" ? (
        <div className="bv-canvas-frame" ref={slotRef} data-connected={connected || undefined}>
          <div className="bv-placeholder">
            {connected ? (
              detached ? (
                <>
                  <p className="bv-placeholder-title">Blender 当前以独立窗口运行</p>
                  <p className="bv-placeholder-sub">
                    双屏使用时可保持独立窗口；单屏操作点右上角「嵌回网页」即可回到此处。
                  </p>
                  <button
                    type="button"
                    className="course-primary"
                    onClick={() => setDetached(false)}
                  >
                    嵌回网页视窗
                  </button>
                </>
              ) : (
                <>
                  <p className="bv-placeholder-title">
                    {docked ? "本机 Blender 实时视窗" : "视窗还没贴上槽位"}
                  </p>
                  <p className="bv-placeholder-sub">
                    {docked
                      ? "真实 Blender 画面直接贴合在此区域，鼠标、滚轮与快捷键零延迟原生操作。"
                      : "连接还在，但原生窗口没有落进这个槽。点下面重试；仍不行就改用独立窗口。"}
                  </p>
                  <div className="bv-placeholder-actions">
                    <button
                      type="button"
                      className="bv-btn bv-btn-light"
                      onClick={() => pushSync(fullscreen ? "fullscreen" : "inline", true)}
                    >
                      唤醒并聚焦视窗
                    </button>
                    {onOpenExercise && (
                      <button
                        type="button"
                        className="bv-btn bv-btn-light"
                        disabled={openDisabled}
                        onClick={onOpenExercise}
                      >
                        {openLabel}
                      </button>
                    )}
                  </div>
                </>
              )
            ) : (
              <>
                <p className="bv-placeholder-title">等待连接本机 Blender</p>
                <p className="bv-placeholder-sub">
                  点下面按钮即可把本机 Blender 嵌入右侧 16:9 操作区，旁边同步显示教学步骤与示范。
                </p>
                <div className="bv-placeholder-actions">
                  {onOpenExercise && (
                    <button
                      type="button"
                      className="course-primary"
                      disabled={openDisabled}
                      onClick={onOpenExercise}
                    >
                      {openLabel}
                    </button>
                  )}
                  <a className="bv-btn bv-btn-light" href="#prepare">
                    打开准备工具
                  </a>
                </div>
              </>
            )}
          </div>
        </div>
      ) : (
        <div className="bv-media-frame">{mediaContent}</div>
      )}
    </div>
  );
}
