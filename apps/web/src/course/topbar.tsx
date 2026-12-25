import { useEffect, useState, type ReactNode } from "react";
import { classroomStatus } from "../blender-classroom-live";
import type { ConnectionStatus } from "../connection-diagnosis";
import { isClassroomStatus, practiceWindow } from "../prepare-launch";
import { StudentManualDialog } from "../classroom/student-manual-dialog";
import { courseTitle, units } from "./course-data";
import { clearReconnect, practiceHash, readResume, rememberReconnect } from "./resume-page";
import { TeacherFeedbackInbox } from "./teacher-inbox";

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
  if (next.state === "connected" && currentConnState.state !== "connected") {
    try { localStorage.setItem("sketch.setup.ready", "1"); } catch { /* 无存储时仅本次有效 */ }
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
      const windowId = practiceWindow(status);
      const snapshot: ConnectionSnapshot = {
        state: windowId ? "connected" : "disconnected",
        status,
        windowId,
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

function StudioLink() {
  return (
    <a
      className="topbar-action-link topbar-studio"
      href="#/"
      aria-label="返回素描工作室" data-tip="画室首页"
      onClick={() => clearReconnect()}
    >
      <svg className="studio-tool-icon" aria-hidden="true" width="30" height="30" viewBox="0 0 30 30"
        fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinejoin="round" strokeLinecap="round">
        <path d="M14 2v3m-8 1h17v14H6zM4 21h21M10 21l-3 6m12-6 3 6m-8-6v4"/>
        <path d="m8 17 4-7 4 6 2-3 3 4" />
        <circle cx="19" cy="10" r="1.65" fill="#b52e1b" stroke="none"/>
        <path d="m22 16 5-12m-5 12q-3 0-4 5 5-1 4-5Z" stroke="#b52e1b" strokeWidth="2"/>
      </svg>
    </a>
  );
}

function SetupLink({ home }: { home: boolean }) {
  const [firstVisit] = useState(() => {
    try { return home && !localStorage.getItem("sketch.setup.ready") && !readResume(); }
    catch { return home; }
  });
  const { state: connection } = useBlenderConnection();
  const inSetup = typeof window !== "undefined" && ["#prepare", "#welcome"].includes(window.location.hash);
  const invite = firstVisit && connection === "disconnected";
  const label = { connected: "已连接", disconnected: "未连接", checking: "检测中" }[connection];
  return (
    <a
      className="topbar-action-link topbar-setup"
      href="#prepare"
      aria-current={inSetup ? "page" : undefined}
      data-conn={connection}
      aria-label={invite ? "准备 Blender（未连接），首次配置" : `准备 Blender（${label}）`}
      data-invite={invite || undefined}
      onClick={() => rememberReconnect(window.location.hash)}
    >
      <img src={topbarRoot + "/setup.png"} alt="" aria-hidden="true" width={24} height={24} />
      <span className="topbar-conn-dot" aria-hidden="true" />
      <span className="topbar-action-label" aria-live="polite">{invite ? "首次配置 Blender" : label}</span>
    </a>
  );
}

function SketchbookIcon() {
  return (
    <svg className="studio-tool-icon" viewBox="0 0 24 24" width="24" height="24"
      fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4.5 18.8V3.3h16.8v17.4h-15a1.8 1.8 0 0 1 0-3.6h15" />
      <path d="M2.4 6h4M2.4 10h4M2.4 14h4" />
      <path d="M12.9 8.6c-2.7-1.4-4.4 1.2-3.1 4.1.8 1.8 1.8 2 3.1 1.6 1.4.4 2.4.1 3.2-1.7 1.2-2.9-.6-5.4-3.2-4Z" />
      <path d="M12.9 8.5q.1-2.4 2.4-2.8" />
      <path d="M13.2 15.9h6v7.6l-3-2.3-3 2.3Z" stroke="none" fill="#bd4b38" />
    </svg>
  );
}

function PaletteIcon() {
  return (
    <svg className="studio-tool-icon" viewBox="0 0 24 24" width="24" height="24"
      fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M16.1 4.3C10.5 1.6 2.3 6.2 2.2 13.5c0 5.2 4.9 8.1 10 8 2.3 0 2.8-1.8 1.4-3.1-1.2-1.1-.2-2.6 1.5-2.7 4.7-.2 7.3-2.9 5.8-7.4" />
      <g fill="currentColor" stroke="none">
        <circle cx="6" cy="13.5" r="1.35" />
        <circle cx="8.2" cy="9" r="1.35" />
        <circle cx="12.7" cy="6.9" r="1.35" />
      </g>
      <path d="M15.1 10.3 21.6 2" stroke="#bd4b38" strokeWidth="2.2" />
      <path d="M15.8 11c-.3 2.4-2.9 3-5.6 2.9 1.6-1.4.6-4.7 4.3-4.6Z" fill="#bd4b38" stroke="none" />
    </svg>
  );
}

function Toolbar({ home = false }: { home?: boolean }) {
  const hash = typeof window === "undefined" ? "" : window.location.hash;
  const [manualOpen, setManualOpen] = useState(false);
  const saved = readResume();
  const unitId = /^#\/unit\/([a-z-]+)\//.exec(hash)?.[1] ?? saved?.unitId ?? "studio";
  const practice = saved?.unitId === unitId && saved.practiceStep !== undefined
    ? practiceHash(unitId, saved.practiceStep) : "#/unit/" + unitId + "/practice";
  return (
    <>
      <button type="button" className="topbar-action-link" aria-label="学生自学手册"
        data-tip="学生自学手册" aria-haspopup="dialog" onClick={() => setManualOpen(true)}>
        <svg className="studio-tool-icon" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"
          fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 6Q7 3 2 4.5v14Q7 17 12 20q5-3 10-1.5v-14Q17 3 12 6v14" />
          <path d="M5 9q2-.3 4 1m-4 3q2-.3 4 1" />
          <path d="M15 5v9l2-2 2 1V4Z" fill="#bd4b38" stroke="none" />
        </svg>
      </button>
      {manualOpen && <StudentManualDialog onClose={() => setManualOpen(false)}
        {...(hash.startsWith("#/unit/") ? { unit: units.findIndex(item => item.id === unitId) + 1 } : {})} />}
      <a className="topbar-action-link" href="#/portfolio" aria-label="我的画册"
        data-tip="我的画册" aria-current={hash.startsWith("#/portfolio") ? "page" : undefined}>
        <SketchbookIcon />
      </a>
      <a className="topbar-action-link" href={hash.includes("/practice") ? hash : practice}
        aria-label="课堂练习" data-tip="课堂练习" aria-current={hash.includes("/practice") ? "page" : undefined}>
        <PaletteIcon />
      </a>
      <TeacherFeedbackInbox />
      <SetupLink home={home} />
    </>
  );
}

export function CourseTopbarHome({ setup = false }: { setup?: boolean }) {
  return (
    <header className="course-header">
      <img className="course-brand-maker" src={topbarRoot + "/sheencity.png"} alt="光辉城市" />
      <h1>{courseTitle.replace("3D ", "3D")}</h1>
      {setup && <a className="studio-back" href="#/" aria-label="返回素描工作室" />}
      <nav aria-label="课程导航">
        <Toolbar home />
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
        <Toolbar />
      </div>
    </header>
  );
}
