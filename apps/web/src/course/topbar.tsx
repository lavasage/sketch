import { useEffect, useRef, useState, type ReactNode } from "react";
import { localConnectorBase, localFetchCredentials } from "../blender-classroom-live";
import { courseTitle } from "./course-data";
import { clearReconnect, rememberReconnect } from "./resume-page";

const topbarRoot = "/blender-lessons/topbar";

type TopbarConnectionState = "checking" | "connected" | "disconnected";

type StatusPayload = {
  connected?: boolean;
  extension?: {
    state?: string;
    connected?: boolean;
    target?: { online?: boolean } | null;
    selection?: { state?: string } | null;
  };
};

/** 和准备页「插件在线 / 正在使用」同一口径：选定窗口在线，或老插件整窗在线。 */
export function blenderConnected(data: StatusPayload | undefined): boolean {
  const extension = data?.extension;
  if (!extension) return Boolean(data?.connected);
  if (extension.selection?.state === "selected_online") return true;
  if (extension.target?.online) return true;
  if (!extension.selection && extension.state === "online") return true;
  return Boolean(extension.connected);
}

/**
 * 顶栏轻量连接探测：读取本机连接器状态，只用于展示「已连接／未连接」小点，
 * 失败静默降级为未连接，绝不阻断页面渲染或弹出报错。
 * 人就在这一页上完成配对，所以要定时再看，不能只在打开页面时看一次。
 */
function useTopbarConnection(): TopbarConnectionState {
  const [state, setState] = useState<TopbarConnectionState>("checking");
  const previous = useRef<TopbarConnectionState>("checking");

  useEffect(() => {
    let active = true;

    async function probe() {
      try {
        const response = await fetch(`${localConnectorBase()}/status`, {
          cache: "no-store",
          credentials: localFetchCredentials(),
          signal: AbortSignal.timeout(2500),
        });
        const next = response.ok && blenderConnected((await response.json()) as StatusPayload)
          ? "connected"
          : "disconnected";
        if (previous.current === "connected" && next === "disconnected") {
          rememberReconnect(window.location.hash);
        }
        previous.current = next;
        if (active) setState(next);
      } catch {
        if (previous.current === "connected") rememberReconnect(window.location.hash);
        previous.current = "disconnected";
        if (active) setState("disconnected");
      }
    }

    void probe();
    const timer = window.setInterval(() => void probe(), 3000);
    const onFocus = () => void probe();
    window.addEventListener("focus", onFocus);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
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
  const connection = useTopbarConnection();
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
    >
      <img src={`${topbarRoot}/setup.png`} alt="" aria-hidden="true" width={24} height={24} />
      <span className="topbar-conn-dot" aria-hidden="true" />
      <span className="topbar-action-label">{label}</span>
    </a>
  );
}

/** 首页：左上角保留素描本炭黑气质，轻联名「光辉城市 ｜ 素描场景」，右侧放状态入口。 */
export function CourseTopbarHome() {
  return (
    <header className="course-header">
      <span className="course-brand">
        <span className="course-brand-maker">光辉城市</span>
        <span className="course-brand-divider" aria-hidden="true" />
        <span>{courseTitle}</span>
      </span>
      <nav aria-label="课程导航">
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
        <SetupLink />
      </div>
    </header>
  );
}
