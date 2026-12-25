/**
 * 学生端 ↔ 跨设备课堂协作服务（services/realtime）轻量同步客户端。
 * 保留完全独立离线自学能力：协作服务离线时自动入本地重试队列（localStorage），
 * 恢复连接或刷新页面后自动幂等补传，避免未同步数据静默丢失。
 */

export interface ClassroomClientConfig {
  serverUrl: string;
  classId: string;
  studentId: string;
  studentName: string;
  studentToken: string;
}

export interface StudentNotificationItem {
  notificationId: string;
  classId: string;
  studentId: string;
  requestId?: string | null;
  homeworkId?: string | null;
  unitId: string;
  unitTitle: string;
  lessonId: string;
  stepId: string;
  stepTitle: string;
  teacherName: string;
  comment: string;
  score100?: number | null;
  createdAt: string;
  read: boolean;
}

interface QueuedOutboxItem {
  id: string;
  kind: "sync" | "help";
  endpoint: string;
  body: Record<string, unknown>;
  queuedAt: string;
}

const CONFIG_KEY = "sketch.classroom.client.v1";
const OUTBOX_KEY = "sketch.classroom.outbox.v1";
const MAX_OUTBOX = 60;

function randomId(prefix: string): string {
  const rand =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().replace(/-/g, "").slice(0, 12)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}-${rand}`;
}

export function readClassroomConfig(): ClassroomClientConfig {
  const defaults: ClassroomClientConfig = {
    serverUrl: "http://127.0.0.1:47860",
    classId: "class-2026-a",
    studentId: randomId("stu"),
    studentName: "本机学生",
    studentToken: randomId("tok"),
  };
  if (typeof window === "undefined") return defaults;
  try {
    const params = new URLSearchParams(window.location.search);
    const savedRaw = window.localStorage.getItem(CONFIG_KEY);
    const saved = savedRaw ? (JSON.parse(savedRaw) as Partial<ClassroomClientConfig>) : {};
    const merged: ClassroomClientConfig = {
      serverUrl: params.get("classroom")?.trim() || saved.serverUrl || defaults.serverUrl,
      classId: params.get("classId")?.trim() || saved.classId || defaults.classId,
      studentId: params.get("studentId")?.trim() || saved.studentId || defaults.studentId,
      studentName: params.get("studentName")?.trim() || saved.studentName || defaults.studentName,
      studentToken: params.get("studentToken")?.trim() || saved.studentToken || defaults.studentToken,
    };
    window.localStorage.setItem(CONFIG_KEY, JSON.stringify(merged));
    return merged;
  } catch {
    return defaults;
  }
}

export function writeClassroomConfig(next: ClassroomClientConfig): void {
  try {
    window.localStorage.setItem(CONFIG_KEY, JSON.stringify(next));
  } catch {
    // ignore storage failures
  }
}

export const SNAPSHOT_SCOPE_NOTICE =
  "仅采集本次练习的 Blender 3D 视口截图与本步评分明细，不采集整机屏幕或个人文件目录。";

function readOutbox(): QueuedOutboxItem[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(OUTBOX_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as QueuedOutboxItem[]) : [];
  } catch {
    return [];
  }
}

function writeOutbox(items: QueuedOutboxItem[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(OUTBOX_KEY, JSON.stringify(items.slice(-MAX_OUTBOX)));
  } catch {
    // ignore storage quota failures
  }
}

function enqueueOutbox(item: QueuedOutboxItem): number {
  const list = readOutbox().filter((existing) => existing.id !== item.id);
  list.push(item);
  writeOutbox(list);
  return list.length;
}

export function pendingOutboxCount(): number {
  return readOutbox().length;
}

export async function flushClassroomOutbox(): Promise<{ sent: number; remaining: number }> {
  const cfg = readClassroomConfig();
  const base = cfg.serverUrl.trim().replace(/\/+$/, "");
  const list = readOutbox();
  if (!base || list.length === 0) return { sent: 0, remaining: list.length };

  const kept: QueuedOutboxItem[] = [];
  let sent = 0;
  for (const item of list) {
    try {
      const res = await fetch(`${base}${item.endpoint}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Student-Token": cfg.studentToken,
        },
        signal: AbortSignal.timeout(4000),
        body: JSON.stringify(item.body),
      });
      if (res.ok || (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429)) {
        if (res.ok) sent += 1;
      } else {
        kept.push(item);
      }
    } catch {
      kept.push(item);
    }
  }
  writeOutbox(kept);
  return { sent, remaining: kept.length };
}

export async function syncSubmissionToClassroom(payload: {
  homeworkId: string;
  unitId: string;
  unitTitle: string;
  lessonId: string;
  stepId: string;
  stepTitle: string;
  score100: number | null;
  gradeStatus: "graded" | "ungraded";
  ungradedReason?: string | null;
  terms?: Array<{ id: string; label?: string; hit: number; advice?: string }>;
  snapshotDataUrl?: string | null;
}): Promise<{ ok: boolean; queued: boolean; pendingCount: number }> {
  const cfg = readClassroomConfig();
  const body: Record<string, unknown> = {
    classId: cfg.classId,
    studentId: cfg.studentId,
    studentName: cfg.studentName,
    savedAt: new Date().toISOString(),
    ...payload,
  };
  const base = cfg.serverUrl.trim().replace(/\/+$/, "");
  if (!base) {
    const pendingCount = enqueueOutbox({
      id: `sync:${payload.homeworkId}`,
      kind: "sync",
      endpoint: "/api/v1/student/sync",
      body,
      queuedAt: new Date().toISOString(),
    });
    return { ok: false, queued: true, pendingCount };
  }
  try {
    const res = await fetch(`${base}/api/v1/student/sync`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Student-Token": cfg.studentToken,
      },
      signal: AbortSignal.timeout(3500),
      body: JSON.stringify(body),
    });
    if (res.ok) {
      void flushClassroomOutbox();
      return { ok: true, queued: false, pendingCount: pendingOutboxCount() };
    }
    if (res.status >= 500 || res.status === 408 || res.status === 429) {
      const pendingCount = enqueueOutbox({
        id: `sync:${payload.homeworkId}`,
        kind: "sync",
        endpoint: "/api/v1/student/sync",
        body,
        queuedAt: new Date().toISOString(),
      });
      return { ok: false, queued: true, pendingCount };
    }
    return { ok: false, queued: false, pendingCount: pendingOutboxCount() };
  } catch {
    const pendingCount = enqueueOutbox({
      id: `sync:${payload.homeworkId}`,
      kind: "sync",
      endpoint: "/api/v1/student/sync",
      body,
      queuedAt: new Date().toISOString(),
    });
    return { ok: false, queued: true, pendingCount };
  }
}

export async function sendHelpRequestToClassroom(payload: {
  unitId: string;
  unitTitle: string;
  lessonId: string;
  stepId: string;
  stepTitle: string;
  homeworkId?: string | null;
  kind: "help" | "review";
  message: string;
  systemScore100: number | null;
  gradeStatus: "graded" | "ungraded";
  ungradedReason?: string | null;
  snapshotDataUrl?: string | null;
}): Promise<{ ok: boolean; queued?: boolean; error?: string }> {
  const cfg = readClassroomConfig();
  const clientRequestId = randomId("req");
  const body: Record<string, unknown> = {
    clientRequestId,
    classId: cfg.classId,
    studentId: cfg.studentId,
    studentName: cfg.studentName,
    consentAcknowledged: true,
    ...payload,
  };
  const base = cfg.serverUrl.trim().replace(/\/+$/, "");
  if (!base) {
    enqueueOutbox({
      id: `help:${clientRequestId}`,
      kind: "help",
      endpoint: "/api/v1/student/help-requests",
      body,
      queuedAt: new Date().toISOString(),
    });
    return { ok: false, queued: true, error: "尚未配置协作服务地址，已暂存本地队列，配置并连网后将自动补传。" };
  }
  try {
    const res = await fetch(`${base}/api/v1/student/help-requests`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Student-Token": cfg.studentToken,
      },
      signal: AbortSignal.timeout(5000),
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      if (res.status >= 500 || res.status === 408 || res.status === 429) {
        enqueueOutbox({
          id: `help:${clientRequestId}`,
          kind: "help",
          endpoint: "/api/v1/student/help-requests",
          body,
          queuedAt: new Date().toISOString(),
        });
        return { ok: false, queued: true, error: "课堂服务暂时繁忙，已暂存本地队列，稍后自动补传。" };
      }
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      return { ok: false, error: data.error || `发送失败 (${res.status})` };
    }
    void flushClassroomOutbox();
    return { ok: true };
  } catch {
    enqueueOutbox({
      id: `help:${clientRequestId}`,
      kind: "help",
      endpoint: "/api/v1/student/help-requests",
      body,
      queuedAt: new Date().toISOString(),
    });
    return { ok: false, queued: true, error: "当前离线，求助已暂存本地队列，恢复连接后自动补传。你可以继续学习。" };
  }
}

export async function fetchStudentNotifications(): Promise<{
  notifications: StudentNotificationItem[];
  unreadCount: number;
}> {
  const cfg = readClassroomConfig();
  const base = cfg.serverUrl.trim().replace(/\/+$/, "");
  if (!base) return { notifications: [], unreadCount: 0 };
  if (pendingOutboxCount() > 0) {
    await flushClassroomOutbox();
  }
  try {
    const url = `${base}/api/v1/student/notifications?classId=${encodeURIComponent(cfg.classId)}&studentId=${encodeURIComponent(cfg.studentId)}`;
    const res = await fetch(url, {
      headers: { "X-Student-Token": cfg.studentToken },
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return { notifications: [], unreadCount: 0 };
    const data = (await res.json()) as { notifications?: StudentNotificationItem[]; unreadCount?: number };
    return {
      notifications: Array.isArray(data.notifications) ? data.notifications : [],
      unreadCount: typeof data.unreadCount === "number" ? data.unreadCount : 0,
    };
  } catch {
    return { notifications: [], unreadCount: 0 };
  }
}

export async function markNotificationsRead(notificationIds?: string[]): Promise<void> {
  const cfg = readClassroomConfig();
  const base = cfg.serverUrl.trim().replace(/\/+$/, "");
  if (!base) return;
  try {
    await fetch(`${base}/api/v1/student/notifications/read`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Student-Token": cfg.studentToken,
      },
      signal: AbortSignal.timeout(3000),
      body: JSON.stringify({ classId: cfg.classId, studentId: cfg.studentId, notificationIds }),
    });
  } catch {
    // ignore
  }
}
