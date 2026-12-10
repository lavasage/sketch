import { useEffect, useState, type ReactNode } from "react";
import { classroomStatus } from "../blender-classroom-live";
import { windowSelected, type ConnectionStatus } from "../connection-diagnosis";
import { isClassroomStatus, practiceWindow } from "../prepare-launch";
import { courseTitle } from "./course-data";
import { clearReconnect, rememberReconnect } from "./resume-page";

const topbarRoot = `${import.meta.env.BASE_URL}blender-lessons/topbar`;

type TopbarConnectionState = "checking" | "connected" | "disconnected";

/** The top bar, preparation page and practice workspace share one status response. */
type ConnectionSnapshot = {
  state: TopbarConnectionState;
  status?: ConnectionStatus | undefined;
  windowId?: string | undefined;
};
const listeners = new Set<(state: ConnectionSnapshot) => void>();
let currentConnState: ConnectionSnapshot = { state: "checking" };
let pendingProbe: Promise<ConnectionSnapshot> | undefined;
let probeTimer: number | undefined;

function broadcastConnState(next: ConnectionSnapshot) {
  if (currentConnState.state === "connected" && next.state === "disconnected") {
    rememberReconnect(window.location.hash);
  }
  currentConnState = next;
  for (const listener of listeners) listener(next);
}

export function refreshBlenderConnection(readAfterPending = false): Promise<ConnectionSnapshot> {
  if (pendingProbe) {
    return readAfterPending ? pendingProbe.then(() => refreshBlenderConnection()) : pendingProbe;
  }
  pendingProbe = classroomStatus()
    .then((data) => isClassroomStatus(data) ? data : undefined, () => undefined)
    .then((status) => {
      const snapshot: ConnectionSnapshot = {
        state: windowSelected(status) ? "connected" : "disconnected",
        status,
        windowId: practiceWindow(status),
      };
      broadcastConnState(snapshot);
      return snapshot;
    })
    .finally(() => {
      pendingProbe = undefined;
    });
  return pendingProbe;
}

function pollVisibleConnection() {
  if (document.visibilityState !== "hidden") void refreshBlenderConnection();
}

export function useBlenderConnection(): ConnectionSnapshot {
  const [state, setState] = useState<ConnectionSnapshot>(currentConnState);

  useEffect(() => {
    listeners.add(setState);
    setState(currentConnState);
    if (probeTimer === undefined) {
      pollVisibleConnection();
      probeTimer = window.setInterval(pollVisibleConnection, 2000);
      window.addEventListener("focus", pollVisibleConnection);
      document.addEventListener("visibilitychange", pollVisibleConnection);
    }
    return () => {
      listeners.delete(setState);
      if (listeners.size === 0) {
        window.clearInterval(probeTimer);
        probeTimer = undefined;
        window.removeEventListener("focus", pollVisibleConnection);
        document.removeEventListener("visibilitychange", pollVisibleConnection);
      }
    };
  }, []);

  return state;
}

/** 线稿左箭头：1.5px 圆头笔触，替代字符箭头。 */
function BackArrowIcon() {
  return (
    <svg
      className="topbar-arrow-svg"
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M10.5 3.2L5.5 8L10.5 12.8"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * 左侧「返回画室」入口：细线稿左箭头 + 画架图标 + 简明文字，点击区高度不小于 44px。
 */
function StudioLink() {
  return (
    <a
      className="topbar-action-link topbar-studio"
      href="#/"
      aria-label="返回素描工作室"
      onClick={() => clearReconnect()}
    >
      <BackArrowIcon />
      <img src={`${topbarRoot}/studio.png`} alt="" aria-hidden="true" width={24} height={24} />
      <span className="topbar-action-label">画室</span>
    </a>
  );
}

/**
 * 右侧「准备 Blender」入口：线稿图标 + 素描圆点状态 + 简明状态词，一眼辨别连接情况。
 */
function SetupLink() {
  const { state: connection } = useBlenderConnection();
  const label =
    connection === "connected"
      ? "已连接"
      : connection === "disconnected"
        ? "未连接"
        : "准备工具";
  const tip =
    connection === "connected"
      ? "Blender 已连接 · 点击查看或切换窗口"
      : "未连上本机 Blender · 点击进入准备工具";
  return (
    <a
      className="topbar-action-link topbar-setup"
      href="#prepare"
      data-conn={connection}
      aria-label={`准备 Blender（${label}）`}
      data-tip={tip}
      onClick={() => rememberReconnect(window.location.hash)}
    >
      <img src={`${topbarRoot}/setup.png`} alt="" aria-hidden="true" width={24} height={24} />
      <span className="topbar-conn-dot" aria-hidden="true" />
      <span className="topbar-action-label">{label}</span>
    </a>
  );
}

/** 首页：左上角保留素描本炭黑气质，轻联名「光辉城市 ｜ 3D 光影画室」，右侧放状态入口。 */
export function CourseTopbarHome() {
  return (
    <header className="course-header">
      <span className="course-brand">
        <span className="course-brand-maker">光辉城市</span>
        <span className="course-brand-divider" aria-hidden="true" />
        <span>{courseTitle}</span>
      </span>
      <nav aria-label="课程导航">
        <a className="topbar-action-link" href="#/portfolio">我的画册</a>
        <SetupLink />
      </nav>
    </header>
  );
}

/** 课堂：三段式顶栏，左回画室、中平铺章节目录、右准备入口，对齐下方 1600px 版心。 */
export function CourseTopbarUnit({ center }: { center?: ReactNode }) {
  return (
    <header className="course-header course-header-unit">
      <div className="course-header-left">
        <StudioLink />
      </div>
      <div className="course-header-center">{center}</div>
      <div className="course-header-right">
        <a className="topbar-action-link" href="#/portfolio">我的画册</a>
        <SetupLink />
      </div>
    </header>
  );
}
