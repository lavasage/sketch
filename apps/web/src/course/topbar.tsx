import { useEffect, useState, type ReactNode } from "react";
import { classroomStatus } from "../blender-classroom-live";
import { isClassroomStatus, practiceWindow } from "../prepare-launch";
import { courseTitle } from "./course-data";
import { clearReconnect, rememberReconnect } from "./resume-page";

const topbarRoot = "/blender-lessons/topbar";

export type TopbarConnectionState = "checking" | "connected" | "disconnected";

type StatusPayload = {
  connected?: boolean;
  extension?: {
    state?: string;
    connected?: boolean;
    target?: { online?: boolean } | null;
    selection?: { state?: string } | null;
  };
};

/** 和准备页「插件在线 / 正在使用」同一口径：有 selection 时严格按 selected_online 判，否则看旧字段。 */
export function blenderConnected(data: StatusPayload | undefined): boolean {
  const extension = data?.extension;
  if (!extension) return Boolean(data?.connected);
  if (extension.selection) return extension.selection.state === "selected_online";
  if (extension.target) return Boolean(extension.target.online);
  if (extension.state === "online") return true;
  return Boolean(extension.connected);
}

/** 共享连接状态订阅源：顶栏与舞台头部读同一份 `/status`，绝不互相打架。 */
type ConnectionSnapshot = { state: TopbarConnectionState; windowId?: string | undefined };
const listeners = new Set<(state: ConnectionSnapshot) => void>();
let currentConnState: ConnectionSnapshot = { state: "checking" };
let probeSequence = 0;
let probing = false;
let probeTimer: number | undefined;
let focusBound = false;

function broadcastConnState(next: ConnectionSnapshot) {
  if (currentConnState.state === "connected" && next.state === "disconnected") {
    rememberReconnect(window.location.hash);
  }
  if (currentConnState.state === next.state && currentConnState.windowId === next.windowId) return;
  currentConnState = next;
  for (const listener of listeners) listener(next);
}

async function probeBlenderConnection() {
  if (probing) return;
  probing = true;
  const sequence = ++probeSequence;
  try {
    const data = await classroomStatus();
    if (sequence === probeSequence) broadcastConnState({
      state: blenderConnected(data) ? "connected" : "disconnected",
      windowId: isClassroomStatus(data) ? practiceWindow(data) : undefined,
    });
  } catch {
    if (sequence === probeSequence) broadcastConnState({ state: "disconnected" });
  } finally {
    if (sequence === probeSequence) probing = false;
  }
}

function handleWindowFocus() {
  void probeBlenderConnection();
}

export function useBlenderConnection(): ConnectionSnapshot {
  const [state, setState] = useState<ConnectionSnapshot>(currentConnState);

  useEffect(() => {
    listeners.add(setState);
    setState(currentConnState);
    if (probeTimer === undefined) {
      void probeBlenderConnection();
      probeTimer = window.setInterval(() => void probeBlenderConnection(), 3000);
    }
    if (!focusBound) {
      focusBound = true;
      window.addEventListener("focus", handleWindowFocus);
    }
    return () => {
      listeners.delete(setState);
      if (listeners.size === 0) {
        ++probeSequence;
        probing = false;
        currentConnState = { state: "checking" };
        if (probeTimer !== undefined) {
          window.clearInterval(probeTimer);
          probeTimer = undefined;
        }
        if (focusBound) {
          focusBound = false;
          window.removeEventListener("focus", handleWindowFocus);
        }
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
