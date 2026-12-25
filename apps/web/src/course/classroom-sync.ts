/**
 * 学生端 ↔ 跨设备课堂协作服务（services/realtime）轻量同步客户端。
 *
 * 可靠性与身份隔离保障：
 * 1. P0-01：所有离线暂存均严格校验 localStorage 持久化结果，存储失败绝不误报 queued:true。
 * 2. P0-02：异步补传采用单飞互斥 + 按项增量移除（匹配 id 与 queuedAt），绝不覆盖并发新增或更新的记录。
 * 3. P1-01：达 60 条容量上限时明确拒收并提示先联网补传，绝不静默丢弃早期未同步记录；遇存储配额紧张时优先剥离大体积截图保元数据。
 * 4. P1-02：队列项持久化携带归属学生 studentId/studentToken/classId；公共机房换人或跨班同名自动轮换独立身份，杜绝串号。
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
  ownerStudentId: string;
  ownerStudentToken: string;
  ownerClassId: string;
  body: Record<string, unknown>;
  queuedAt: string;
  snapshotOmittedForQuota?: boolean;
}

const CONFIG_KEY = "sketch.classroom.client.v1";
const OUTBOX_KEY = "sketch.classroom.outbox.v1";
export const MAX_OUTBOX = 60;
const MAX_OUTBOX_BYTES = 1_500_000;

function randomId(prefix: string): string {
  const rand =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().replace(/-/g, "").slice(0, 12)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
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

    const urlServer = params.get("classroom")?.trim();
    const urlClassId = params.get("classId")?.trim();
    const urlStudentId = params.get("studentId")?.trim();
    const urlStudentName = params.get("studentName")?.trim();
    const urlStudentToken = params.get("studentToken")?.trim();

    const nextClassId = urlClassId || saved.classId || defaults.classId;
    const nextStudentName = urlStudentName || saved.studentName || defaults.studentName;

    // P1-02：公共机房或跨班同名检测。
    // 若 URL 传入了新的学生姓名或新班级编号，且未显式指定与旧身份一致的 studentId，必须轮换全新 studentId/studentToken。
    const nameChangedViaUrl = Boolean(urlStudentName && saved.studentName && urlStudentName !== saved.studentName);
    const classChangedViaUrl = Boolean(urlClassId && saved.classId && urlClassId !== saved.classId);
    const explicitDifferentId = Boolean(urlStudentId && saved.studentId && urlStudentId !== saved.studentId);
    const shouldRotateIdentity =
      explicitDifferentId || (!urlStudentId && (nameChangedViaUrl || classChangedViaUrl));

    const studentId = urlStudentId
      ? urlStudentId
      : shouldRotateIdentity
        ? randomId("stu")
        : saved.studentId || defaults.studentId;

    const studentToken = urlStudentToken
      ? urlStudentToken
      : shouldRotateIdentity
        ? randomId("tok")
        : saved.studentToken || defaults.studentToken;

    const merged: ClassroomClientConfig = {
      serverUrl: urlServer || saved.serverUrl || defaults.serverUrl,
      classId: nextClassId,
      studentId,
      studentName: nextStudentName,
      studentToken,
    };
    try {
      window.localStorage.setItem(CONFIG_KEY, JSON.stringify(merged));
    } catch {
      // 存储已满时仍返回内存配置，后续写入队列会真实报错
    }
    return merged;
  } catch {
    return defaults;
  }
}

export function writeClassroomConfig(next: ClassroomClientConfig): boolean {
  if (typeof window === "undefined") return false;
  try {
    window.localStorage.setItem(CONFIG_KEY, JSON.stringify(next));
    return true;
  } catch {
    return false;
  }
}

/**
 * 公共机房显式切换学生身份，或同生跨机凭原 studentId + studentToken 恢复身份。
 * 切换前未补传的旧学生记录仍按原 ownerStudentId/ownerStudentToken 保留在隔离队列中，不会混入新学生名下。
 */
export function switchStudentIdentity(next: {
  studentName: string;
  classId?: string;
  serverUrl?: string;
  studentId?: string;
  studentToken?: string;
}): { config: ClassroomClientConfig; previousPendingCount: number } {
  const prev = readClassroomConfig();
  const previousPendingCount = readOutbox().filter((i) => i.ownerStudentId === prev.studentId).length;
  const studentId = next.studentId?.trim() || randomId("stu");
  const studentToken = next.studentToken?.trim() || randomId("tok");
  const config: ClassroomClientConfig = {
    serverUrl: next.serverUrl !== undefined ? next.serverUrl : prev.serverUrl,
    classId: next.classId?.trim() || prev.classId,
    studentName: next.studentName.trim() || "本机学生",
    studentId,
    studentToken,
  };
  writeClassroomConfig(config);
  return { config, previousPendingCount };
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

function writeOutboxStrict(items: QueuedOutboxItem[]): { ok: true } | { ok: false; reason: "quota" | "storage_error" } {
  if (typeof window === "undefined") return { ok: false, reason: "storage_error" };
  try {
    const serialized = JSON.stringify(items);
    window.localStorage.setItem(OUTBOX_KEY, serialized);
    return { ok: true };
  } catch (err) {
    const name = err instanceof Error ? err.name : "";
    const msg = err instanceof Error ? err.message : "";
    if (name === "QuotaExceededError" || /quota/i.test(msg)) {
      return { ok: false, reason: "quota" };
    }
    return { ok: false, reason: "storage_error" };
  }
}

function stripSnapshotFromItem(item: QueuedOutboxItem): QueuedOutboxItem {
  if (!item.body["snapshotDataUrl"]) return item;
  return {
    ...item,
    body: { ...item.body, snapshotDataUrl: null },
    snapshotOmittedForQuota: true,
  };
}

function enqueueOutboxStrict(
  item: QueuedOutboxItem,
):
  | { ok: true; pendingCount: number; snapshotOmitted: boolean }
  | { ok: false; reason: "queue_full" | "quota" | "storage_error"; pendingCount: number; error: string } {
  const current = readOutbox();
  const existingIdx = current.findIndex((e) => e.id === item.id && e.ownerStudentId === item.ownerStudentId);

  // P1-01：达到上限时禁止静默淘汰旧记录，明确拒收并提示先联网补传
  if (existingIdx < 0 && current.length >= MAX_OUTBOX) {
    return {
      ok: false,
      reason: "queue_full",
      pendingCount: current.length,
      error: `本地待补传队列已达上限（${MAX_OUTBOX} 条），为避免丢失未同步记录，已暂停暂存。请先联网补传后再提交。`,
    };
  }

  let candidate = item;
  let snapshotOmitted = false;
  const buildNext = (nextItem: QueuedOutboxItem, base: QueuedOutboxItem[]) => {
    const copy = base.filter((e) => !(e.id === nextItem.id && e.ownerStudentId === nextItem.ownerStudentId));
    copy.push(nextItem);
    return copy;
  };

  let nextList = buildNext(candidate, current);
  // 附带大体积 Blender 视口截图导致总大小超安全预算时，优先剥离截图保留文字与评分元数据
  if (JSON.stringify(nextList).length > MAX_OUTBOX_BYTES && candidate.body["snapshotDataUrl"]) {
    candidate = stripSnapshotFromItem(candidate);
    snapshotOmitted = true;
    nextList = buildNext(candidate, current);
  }

  let writeRes = writeOutboxStrict(nextList);
  if (!writeRes.ok && writeRes.reason === "quota") {
    // 配额不足时，先尝试剥离当前项与历史项中的截图数据以保住核心记录
    const strippedList = nextList.map(stripSnapshotFromItem);
    const hadAnySnapshot = strippedList.some((x, idx) => x !== nextList[idx]);
    if (hadAnySnapshot) {
      snapshotOmitted = true;
      writeRes = writeOutboxStrict(strippedList);
    }
  }

  if (!writeRes.ok) {
    return {
      ok: false,
      reason: writeRes.reason,
      pendingCount: current.length,
      error:
        writeRes.reason === "quota"
          ? "浏览器本地存储空间已满，未能写入离线队列。请先清理存储空间或恢复网络后重新提交，切勿直接关闭页面。"
          : "浏览器本地存储不可用，未能写入离线队列。请恢复网络后重新提交。",
    };
  }

  return { ok: true, pendingCount: nextList.length, snapshotOmitted };
}

export function pendingOutboxCount(scope: "current" | "all" = "current"): number {
  const list = readOutbox();
  if (scope === "all") return list.length;
  const cfg = readClassroomConfig();
  return list.filter((i) => i.ownerStudentId === cfg.studentId).length;
}

// P0-02：单飞互斥锁 + 增量移除，杜绝异步补传覆盖并发新增记录
let activeFlush: Promise<{ sent: number; remaining: number }> | null = null;
let flushAgainRequested = false;

function removeProcessedItemFromLiveOutbox(targetId: string, ownerStudentId: string, queuedAt: string): void {
  const live = readOutbox();
  const next = live.filter(
    (entry) =>
      !(entry.id === targetId && entry.ownerStudentId === ownerStudentId && entry.queuedAt === queuedAt),
  );
  if (next.length !== live.length) {
    writeOutboxStrict(next);
  }
}

async function runFlushLoop(): Promise<{ sent: number; remaining: number }> {
  let totalSent = 0;
  do {
    flushAgainRequested = false;
    const cfg = readClassroomConfig();
    const base = cfg.serverUrl.trim().replace(/\/+$/, "");
    const batch = readOutbox();
    if (!base || batch.length === 0) {
      return { sent: totalSent, remaining: batch.length };
    }

    for (const item of batch) {
      const token = item.ownerStudentToken || cfg.studentToken;
      try {
        const res = await fetch(`${base}${item.endpoint}`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Student-Token": token,
          },
          signal: AbortSignal.timeout(4000),
          body: JSON.stringify(item.body),
        });
        if (res.ok) {
          totalSent += 1;
          removeProcessedItemFromLiveOutbox(item.id, item.ownerStudentId, item.queuedAt);
        } else if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) {
          // 永久客户端错误（如 400/403）：移除以避免永久阻塞队列
          removeProcessedItemFromLiveOutbox(item.id, item.ownerStudentId, item.queuedAt);
        }
      } catch {
        // 保持在队列中等待下次联网重试
      }
    }
  } while (flushAgainRequested);

  return { sent: totalSent, remaining: readOutbox().length };
}

export async function flushClassroomOutbox(): Promise<{ sent: number; remaining: number }> {
  if (activeFlush) {
    flushAgainRequested = true;
    return activeFlush;
  }
  activeFlush = runFlushLoop().finally(() => {
    activeFlush = null;
  });
  return activeFlush;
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
}): Promise<{ ok: boolean; queued: boolean; pendingCount: number; error?: string; snapshotOmitted?: boolean }> {
  const cfg = readClassroomConfig();
  const now = new Date().toISOString();
  const body: Record<string, unknown> = {
    classId: cfg.classId,
    studentId: cfg.studentId,
    studentName: cfg.studentName,
    savedAt: now,
    ...payload,
  };
  const makeQueueItem = (): QueuedOutboxItem => ({
    id: `sync:${payload.homeworkId}`,
    kind: "sync",
    endpoint: "/api/v1/student/sync",
    ownerStudentId: cfg.studentId,
    ownerStudentToken: cfg.studentToken,
    ownerClassId: cfg.classId,
    body,
    queuedAt: now,
  });

  const base = cfg.serverUrl.trim().replace(/\/+$/, "");
  if (!base) {
    const q = enqueueOutboxStrict(makeQueueItem());
    return q.ok
      ? { ok: false, queued: true, pendingCount: q.pendingCount, snapshotOmitted: q.snapshotOmitted }
      : { ok: false, queued: false, pendingCount: q.pendingCount, error: q.error };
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
      return { ok: true, queued: false, pendingCount: pendingOutboxCount("current") };
    }
    if (res.status >= 500 || res.status === 408 || res.status === 429) {
      const q = enqueueOutboxStrict(makeQueueItem());
      return q.ok
        ? { ok: false, queued: true, pendingCount: q.pendingCount, snapshotOmitted: q.snapshotOmitted }
        : { ok: false, queued: false, pendingCount: q.pendingCount, error: q.error };
    }
    return { ok: false, queued: false, pendingCount: pendingOutboxCount("current"), error: `同步失败 (${res.status})` };
  } catch {
    const q = enqueueOutboxStrict(makeQueueItem());
    return q.ok
      ? { ok: false, queued: true, pendingCount: q.pendingCount, snapshotOmitted: q.snapshotOmitted }
      : { ok: false, queued: false, pendingCount: q.pendingCount, error: q.error };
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
}): Promise<{ ok: boolean; queued: boolean; error?: string; snapshotOmitted?: boolean }> {
  const cfg = readClassroomConfig();
  const clientRequestId = randomId("req");
  const now = new Date().toISOString();
  const body: Record<string, unknown> = {
    clientRequestId,
    classId: cfg.classId,
    studentId: cfg.studentId,
    studentName: cfg.studentName,
    consentAcknowledged: true,
    ...payload,
  };
  const makeQueueItem = (): QueuedOutboxItem => ({
    id: `help:${clientRequestId}`,
    kind: "help",
    endpoint: "/api/v1/student/help-requests",
    ownerStudentId: cfg.studentId,
    ownerStudentToken: cfg.studentToken,
    ownerClassId: cfg.classId,
    body,
    queuedAt: now,
  });

  const base = cfg.serverUrl.trim().replace(/\/+$/, "");
  if (!base) {
    const q = enqueueOutboxStrict(makeQueueItem());
    if (!q.ok) return { ok: false, queued: false, error: q.error };
    return {
      ok: false,
      queued: true,
      snapshotOmitted: q.snapshotOmitted,
      error: q.snapshotOmitted
        ? "尚未配置协作服务地址，文字与评分记录已暂存本地队列（存储紧张已省略截图），配置并连网后将自动补传。"
        : "尚未配置协作服务地址，已暂存本地队列，配置并连网后将自动补传。",
    };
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
        const q = enqueueOutboxStrict(makeQueueItem());
        if (!q.ok) return { ok: false, queued: false, error: q.error };
        return {
          ok: false,
          queued: true,
          snapshotOmitted: q.snapshotOmitted,
          error: q.snapshotOmitted
            ? "课堂服务暂时繁忙，核心文字记录已暂存本地队列（存储紧张已省略截图），稍后自动补传。"
            : "课堂服务暂时繁忙，已暂存本地队列，稍后自动补传。",
        };
      }
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      return { ok: false, queued: false, error: data.error || `发送失败 (${res.status})` };
    }
    void flushClassroomOutbox();
    return { ok: true, queued: false };
  } catch {
    const q = enqueueOutboxStrict(makeQueueItem());
    if (!q.ok) return { ok: false, queued: false, error: q.error };
    return {
      ok: false,
      queued: true,
      snapshotOmitted: q.snapshotOmitted,
      error: q.snapshotOmitted
        ? "当前离线，核心文字求助已暂存本地队列（存储空间紧张已省略截图），恢复连接后自动补传。"
        : "当前离线，求助已暂存本地队列，恢复连接后自动补传。你可以继续学习。",
    };
  }
}

export async function fetchStudentNotifications(): Promise<{
  notifications: StudentNotificationItem[];
  unreadCount: number;
}> {
  const cfg = readClassroomConfig();
  const base = cfg.serverUrl.trim().replace(/\/+$/, "");
  if (!base) return { notifications: [], unreadCount: 0 };
  if (pendingOutboxCount("all") > 0) {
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
