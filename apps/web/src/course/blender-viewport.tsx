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
  /** 视窗回执上抛：左栏状态句与右栏顶栏读同一份，避免左右不一致。 */
  onStatusChange?: (report: {
    status?: ViewportStatus | undefined;
    detached: boolean;
    docked: boolean;
  }) => void;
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
  connected: "已连上，窗口不在网页里",
  viewport_ready: "已嵌入右侧视窗",
  input_active: "已嵌入右侧视窗 · 正在操作",
  fullscreen: "全屏操作中",
  released: "视窗已停泊",
};

/** 宿主回的原因码翻成中文；认不出来的一律说清「没说明」，不把英文键名抛给学生。 */
const detailLabels: Record<string, string> = {
  window_not_found: "没找到 Blender 窗口（可能已关闭或被最小化后换了句柄）",
  window_hidden: "Blender 窗口被隐藏了，还没还原",
  window_minimized: "Blender 窗口处于最小化，还没还原",
  host_not_running: "本机贴合宿主没有启动",
  host_launch_failed: "本机贴合宿主启动失败",
  focus_denied: "系统拒绝了前置聚焦，可能被别的窗口占用",
  invalid_slot: "网页给的槽位无效，请刷新页面再试",
  slot_too_small: "右侧槽位太小，还没有可贴合的区域",
  geometry_mismatch: "窗口位置没对上槽位",
  unsupported_platform: "这台电脑的系统还不支持网页内嵌视窗",
  idle: "宿主还没收到摆放指令",
  input_active: "学生正在视窗里操作",
};

/** 这一屏的视窗状态：左右栏读同一份回执，不再各说各的。 */
export function viewportStatusLine(input: {
  connected: boolean;
  detached: boolean;
  fullscreen: boolean;
  status?: ViewportStatus | undefined;
}): { label: string; detail: string; docked: boolean } {
  const status = input.status;
  const docked = status?.docked === true;
  if (!input.connected) {
    return { label: "未连接", detail: "先在右侧打开练习并连上本机 Blender。", docked: false };
  }
  if (input.detached) {
    return {
      label: "独立窗口",
      detail: "Blender 已从网页取出，在桌面上单独运行；要回到网页里点「嵌回网页」。",
      docked: false,
    };
  }
  if (!docked) {
    return {
      label: "视窗还没贴上槽位",
      detail: "连接还在，但原生窗口没有落进这个槽。可重试贴合、改用独立窗口，或看诊断详情。",
      docked: false,
    };
  }
  if (input.fullscreen) {
    return {
      label: "全屏操作中",
      detail: "Blender 铺满课堂窗口，按 Esc 或点「退出全屏」回到双栏。",
      docked: true,
    };
  }
  return {
    label: stateLabels[status?.state ?? ""] ?? "已嵌入右侧视窗",
    detail: "真实 Blender 画面直接贴合在此区域，鼠标、滚轮与快捷键零延迟原生操作。",
    docked: true,
  };
}

/** 把回执里能说清的失败原因翻成一句中文；没有原因时如实说没有。 */
export function viewportFailureReason(status?: ViewportStatus | undefined): string {
  const detail = status?.detail ?? "";
  if (!detail) return "宿主没有回具体原因。";
  const mapped = detailLabels[detail];
  if (mapped) return mapped;
  if (status?.docked === false && detail === "docked_false") return "宿主回报没有贴合成功。";
  return "宿主回的说明见下方诊断详情。";
}

/**
 * 统一的右侧 16:9 实机舞台：
 * - 「实时视窗」页签把本机真实 Blender 像素级贴合到 16:9 槽位（0 延迟、原生键鼠、支持一键全屏）；
 * - 「示范与回图」页签停泊 Blender 并展示参考图、实拍对比、消失线或图上点选，不跳版、不丢进度；
 * - 切到「独立窗口」可随时恢复 Blender 原生系统边框，兼容双屏习惯。
 *
 * 顶栏状态一律读连接器回执（`docked`／`state`／`detail`），不写死「已嵌入」；
 * 没贴上时给三条恢复路径：重试贴合、改用独立窗口、看诊断详情。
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
  onStatusChange,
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

  const pushSync = useCallback((mode: ViewportMode, focus = false) => {
    if (mode === "detached" || mode === "hidden") {
      // 独立窗口也要带 focus：宿主据此把最小化／隐藏的 Blender 还原并前置。
      lastRectKey.current = focus ? `${mode}:focus` : mode;
      void syncViewport({
        mode,
        hostTitle: document.title || "素描场景",
        ...(focus ? { focus: true } : {}),
      }).then((next) => {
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
  }, []);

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
      // 每拍都读一次回执：贴合与否、原因与诊断只以连接器回报为准。
      void getViewportStatus().then((status) => {
        if (!status) return;
        setVpStatus(status);
        if (!fullscreen) return;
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

  // 视窗回执上抛给左栏：左右两处状态句读同一份，不再一边说连上、一边说没贴上。
  const docked = vpStatus?.docked === true;
  useEffect(() => {
    onStatusChange?.({ status: vpStatus, detached, docked });
  }, [docked, detached, onStatusChange, vpStatus]);

  const line = viewportStatusLine({ connected, detached, fullscreen, status: vpStatus });
  const badgeText = line.label;
  const diagnostics = vpStatus?.diagnostics;

  /** 独立窗口：带 focus 让宿主还原并前置，回执里能看到真实模式。 */
  function openDetached() {
    pushSync("detached", true);
    setDetached(true);
  }

  /** 嵌回网页：同样带 focus，落位后可直接在槽里操作。 */
  function embedBack() {
    setDetached(false);
    pushSync("inline", true);
  }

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
                  onClick={() => (detached ? embedBack() : openDetached())}
                  title={
                    detached
                      ? "把 Blender 收回网页右侧槽位"
                      : "打开独立窗口：还原最小化的窗口并前置聚焦"
                  }
                >
                  {detached ? "嵌回网页" : "独立窗口"}
                </button>
              )}
              {!detached && (
                <button
                  type="button"
                  className="bv-btn"
                  disabled={!connected}
                  title={
                    connected
                      ? "全屏操作 Blender（Esc 退出）"
                      : "先打开练习连上 Blender，即可一键放大全屏"
                  }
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
                  <p className="bv-placeholder-title">Blender 现在以独立窗口运行</p>
                  <p className="bv-placeholder-sub">{line.detail}</p>
                  <div className="bv-placeholder-actions">
                    <button type="button" className="course-primary" onClick={embedBack}>
                      嵌回网页视窗
                    </button>
                    <button type="button" className="bv-btn bv-btn-light" onClick={openDetached}>
                      再唤一次并前置
                    </button>
                    <button
                      type="button"
                      className="bv-btn bv-btn-light"
                      onClick={() => setTab("media")}
                    >
                      看示范与回图
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <p className="bv-placeholder-title">
                    {docked ? "本机 Blender 实时视窗" : "视窗还没贴上槽位"}
                  </p>
                  <p className="bv-placeholder-sub">
                    {docked
                      ? line.detail
                      : `${line.detail} 原因：${viewportFailureReason(vpStatus)}`}
                  </p>
                  <div className="bv-placeholder-actions">
                    <button
                      type="button"
                      className="bv-btn bv-btn-light"
                      onClick={() => pushSync(fullscreen ? "fullscreen" : "inline", true)}
                    >
                      重试贴合并聚焦
                    </button>
                    <button type="button" className="bv-btn bv-btn-light" onClick={openDetached}>
                      改用独立窗口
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
                  {!docked && (
                    <details className="bv-diagnostics">
                      <summary>看诊断详情</summary>
                      <dl>
                        <div>
                          <dt>视窗进程</dt>
                          <dd>{vpStatus?.pid ?? "无"}</dd>
                        </div>
                        <div>
                          <dt>Blender 窗口句柄</dt>
                          <dd>{diagnostics?.hwnd ?? "无"}</dd>
                        </div>
                        <div>
                          <dt>课堂窗口句柄</dt>
                          <dd>{diagnostics?.hostHwnd ?? "无"}</dd>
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
                        <div>
                          <dt>贴合矩形</dt>
                          <dd>
                            {diagnostics?.actual
                              ? `${diagnostics.actual.w}×${diagnostics.actual.h}`
                              : "未回报"}
                          </dd>
                        </div>
                      </dl>
                      <p className="bv-diagnostics-note">
                        把这些数字报给老师，可以判断是窗口被最小化、句柄变了，还是屏幕缩放没对上。
                      </p>
                    </details>
                  )}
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
