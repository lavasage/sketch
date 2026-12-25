import { useEffect, useState } from "react";
import {
  fetchStudentNotifications,
  flushClassroomOutbox,
  markNotificationsRead,
  pendingOutboxCount,
  readClassroomConfig,
  SNAPSHOT_SCOPE_NOTICE,
  writeClassroomConfig,
  type ClassroomClientConfig,
  type StudentNotificationItem,
} from "./classroom-sync";
import { bandForScore100, bandLabel } from "./grading";

export function TeacherFeedbackInbox() {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<StudentNotificationItem[]>([]);
  const [unread, setUnread] = useState(0);
  const [pendingSync, setPendingSync] = useState(() => pendingOutboxCount());
  const [showConfig, setShowConfig] = useState(false);
  const [config, setConfig] = useState<ClassroomClientConfig>(() => readClassroomConfig());

  useEffect(() => {
    let active = true;
    async function poll() {
      const res = await fetchStudentNotifications();
      if (!active) return;
      setItems(res.notifications);
      setUnread(res.unreadCount);
      setPendingSync(pendingOutboxCount());
    }
    const onOnline = () => {
      void flushClassroomOutbox().then(() => poll());
    };
    window.addEventListener("online", onOnline);
    void poll();
    const timer = window.setInterval(() => void poll(), 8000);
    return () => {
      active = false;
      window.removeEventListener("online", onOnline);
      window.clearInterval(timer);
    };
  }, [config.serverUrl, config.classId, config.studentId]);

  function handleToggle() {
    const next = !open;
    setOpen(next);
    if (next && unread > 0) {
      void markNotificationsRead().then(() => {
        setUnread(0);
        setItems((prev) => prev.map((item) => ({ ...item, read: true })));
      });
    }
  }

  return (
    <div style={{ position: "relative", display: "inline-flex", alignItems: "center" }}>
      <button
        type="button"
        className="topbar-icon-btn"
        aria-label={`教师反馈${unread > 0 ? `（${unread} 条未读）` : ""}`}
        title="查看教师回复与课堂设置"
        onClick={handleToggle}
        style={{
          position: "relative",
          padding: "4px 8px",
          fontSize: "12px",
          borderRadius: "6px",
          border: "1px solid rgba(34,31,28,0.16)",
          background: unread > 0 ? "#fef5e7" : "transparent",
          cursor: "pointer",
        }}
      >
        教师反馈
        {pendingSync > 0 && (
          <span
            title={`有 ${pendingSync} 条离线记录待联网补传`}
            style={{
              marginLeft: 4,
              padding: "0 5px",
              borderRadius: 999,
              background: "#975a16",
              color: "#fff",
              fontSize: 10,
            }}
          >
            待补传 {pendingSync}
          </span>
        )}
        {unread > 0 && (
          <span
            style={{
              marginLeft: 4,
              padding: "0 5px",
              borderRadius: 999,
              background: "#c53030",
              color: "#fff",
              fontSize: 11,
              fontWeight: 700,
            }}
          >
            {unread}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="教师反馈收件箱"
          style={{
            position: "absolute",
            right: 0,
            top: "calc(100% + 8px)",
            width: 340,
            maxHeight: 440,
            overflowY: "auto",
            background: "#fffdf9",
            border: "1px solid rgba(34,31,28,0.18)",
            borderRadius: 8,
            boxShadow: "0 10px 28px rgba(0,0,0,0.14)",
            padding: 12,
            zIndex: 90,
            textAlign: "left",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
            <strong style={{ fontSize: 13 }}>教师反馈与复核通知</strong>
            <button
              type="button"
              onClick={() => setShowConfig((v) => !v)}
              style={{ fontSize: 12, border: "none", background: "transparent", color: "#2c5282", cursor: "pointer" }}
            >
              {showConfig ? "收起设置" : "课堂设置"}
            </button>
          </div>

          {showConfig && (
            <div style={{ padding: 8, background: "#f6f3ed", borderRadius: 6, marginBottom: 10, fontSize: 12 }}>
              <div style={{ marginBottom: 6 }}>
                <label style={{ display: "block", marginBottom: 2 }}>学生姓名</label>
                <input
                  value={config.studentName}
                  onChange={(e) => {
                    const next = { ...config, studentName: e.target.value };
                    setConfig(next);
                    writeClassroomConfig(next);
                  }}
                  style={{ width: "100%", padding: "4px 6px", fontSize: 12 }}
                />
              </div>
              <div style={{ marginBottom: 6 }}>
                <label style={{ display: "block", marginBottom: 2 }}>班级编号</label>
                <input
                  value={config.classId}
                  onChange={(e) => {
                    const next = { ...config, classId: e.target.value };
                    setConfig(next);
                    writeClassroomConfig(next);
                  }}
                  style={{ width: "100%", padding: "4px 6px", fontSize: 12 }}
                />
              </div>
              <div style={{ marginBottom: 6 }}>
                <label style={{ display: "block", marginBottom: 2 }}>协作服务地址（离线自学可留空）</label>
                <input
                  value={config.serverUrl}
                  onChange={(e) => {
                    const next = { ...config, serverUrl: e.target.value };
                    setConfig(next);
                    writeClassroomConfig(next);
                  }}
                  style={{ width: "100%", padding: "4px 6px", fontSize: 12 }}
                />
              </div>
              <p style={{ margin: 0, color: "#6c655c", fontSize: 11 }}>{SNAPSHOT_SCOPE_NOTICE}</p>
            </div>
          )}

          {items.length === 0 ? (
            <p style={{ margin: "6px 0", fontSize: 12, color: "#6c655c" }}>
              暂无教师回复。老师未参与或暂未回复时，你可以继续独立学习。
            </p>
          ) : (
            <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "flex", flexDirection: "column", gap: 8 }}>
              {items.map((item) => (
                <li
                  key={item.notificationId}
                  style={{ padding: 8, borderRadius: 6, border: "1px solid rgba(34,31,28,0.1)", background: "#fff" }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, marginBottom: 4 }}>
                    <strong>{item.teacherName} · {item.unitTitle || item.unitId}</strong>
                    {typeof item.score100 === "number" && (
                      <span style={{ fontWeight: 700, color: item.score100 >= 60 ? "#276749" : "#c53030" }}>
                        复核 {item.score100} 分（{bandLabel(bandForScore100(item.score100))}）
                      </span>
                    )}
                  </div>
                  <p style={{ margin: "0 0 6px", fontSize: 12 }}>{item.comment}</p>
                  <a
                    href={`#/unit/${item.unitId}/practice`}
                    onClick={() => setOpen(false)}
                    style={{ fontSize: 12, color: "#2c5282" }}
                  >
                    回到该单元练习 →
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
