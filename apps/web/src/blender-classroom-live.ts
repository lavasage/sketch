import { CLASSROOM_TIMING } from "../../../services/local-connector/src/protocol";
import { receiptError, type ConnectionStatus } from "./connection-diagnosis";
import type { HomeworkImageState } from "./homework-image";
const DEFAULT_LOCAL_CONNECTOR = "http://127.0.0.1:47821";

/**
 * 解析本机连接器地址：
 * - 离线运行在 127.0.0.1 / localhost 时走同源空前缀；
 * - 未来部署到光辉城市自有域名（如 https://sketch.sheencity.com）时，
 *   优先读取 ?connector= 或 localStorage，否则默认连本机 http://127.0.0.1:47821。
 */
function localConnectorOrigin(): string {
  if (typeof window === "undefined") return "";
  const query = new URLSearchParams(window.location.search).get("connector")?.trim();
  if (query && /^http:\/\/(127\.0\.0\.1|localhost):\d+$/i.test(query)) {
    try {
      window.localStorage.setItem("sketch.connector.origin", query);
    } catch {
      // The current URL still works when the browser blocks storage.
    }
    return query;
  }
  const host = window.location.hostname;
  if (host === "127.0.0.1" || host === "localhost") return "";
  try {
    const saved = window.localStorage.getItem("sketch.connector.origin")?.trim();
    if (saved && /^http:\/\/(127\.0\.0\.1|localhost):\d+$/i.test(saved)) return saved;
  } catch {
    // ignore
  }
  return DEFAULT_LOCAL_CONNECTOR;
}

function fetchConnector(origin: string, path: string, body?: Record<string, unknown>, token?: string) {
  return fetch(`${origin}/local-blender/v1${path}`, {
    cache: "no-store",
    credentials: origin ? "include" : "same-origin",
    signal: AbortSignal.timeout(
      path === "/setup/blender-launch" || path === "/blender/rescan" || path === "/attempts"
        ? CLASSROOM_TIMING.launch : 6000,
    ),
    headers: {
      ...(body !== undefined && { "Content-Type": "application/json" }),
      ...(origin && token && { Authorization: `Bearer ${token}` }),
    },
    ...(body !== undefined && {
      method: "POST",
      body: JSON.stringify(body),
    }),
  });
}

type ConnectorSession = {
  origin: string;
  token?: string | undefined;
  inflight?: Promise<boolean> | undefined;
};

let connectorSession: ConnectorSession | undefined;

function currentSession(): ConnectorSession {
  const origin = localConnectorOrigin();
  if (connectorSession?.origin !== origin) {
    clearSessionToken();
    connectorSession = { origin };
  }
  return connectorSession;
}

export function clearSessionToken() {
  if (connectorSession) connectorSession.token = undefined;
  connectorSession = undefined;
}

/** 同源保留 Cookie。跨源会话令牌仅在当前连接器地址下复用。 */
export function ensureSession(): Promise<boolean> {
  return establishSession(currentSession());
}

export async function requireClassroomSession() {
  if (!await ensureSession()) throw new Error("暂时连不上本机课堂。请确认课堂已启动，再试一次。");
}

function establishSession(session: ConnectorSession): Promise<boolean> {
  if (session.token) return Promise.resolve(true);
  if (session.inflight) return session.inflight;
  session.inflight = (async () => {
    try {
      const response = await fetchConnector(session.origin, "/browser/session", {});
      if (!response.ok) return false;
      if (session.origin) {
        const data = await response.json().catch(() => undefined) as { sessionToken?: unknown } | undefined;
        if (session === connectorSession && typeof data?.sessionToken === "string" && data.sessionToken) {
          session.token = data.sessionToken;
        }
      }
      return true;
    } catch {
      return false;
    } finally {
      session.inflight = undefined;
    }
  })();
  return session.inflight;
}

async function fetchWithSession(
  session: ConnectorSession,
  once: (token?: string) => Promise<Response>,
  establish = Boolean(session.origin),
) {
  if (establish && !await establishSession(session)) {
    throw new Error("课堂助手尚未连接。");
  }
  const token = session.token;
  let response = await once(token);
  if (response.status === 401) {
    if (session.token === token) session.token = undefined;
    if (await establishSession(session)) {
      const renewedToken = session.token;
      response = await once(renewedToken);
      if (response.status === 401 && session.token === renewedToken) session.token = undefined;
    }
  }
  return response;
}

/** 作业图、检查图。不用 <img src> 直连：刷新后那条请求不带新会话，会把 401 记成「画面缺失」。 */
export async function fetchLocalBlob(url: string): Promise<Blob> {
  const session = currentSession();
  const fullUrl = url.startsWith("/") ? `${session.origin}${url}` : url;
  const isConnectorUrl = !session.origin || fullUrl.startsWith(`${session.origin}/local-blender/v1/`);
  const once = (token?: string) =>
    fetch(fullUrl, {
      credentials: session.origin ? "include" : "same-origin",
      cache: "no-store",
      ...(token && { headers: { Authorization: `Bearer ${token}` } }),
    });
  const response = await (isConnectorUrl ? fetchWithSession(session, once) : once());
  if (!response.ok) throw new Error("画面没有取到。");
  return response.blob();
}

type LocalError = { code?: string; message?: string };
type LocalResult<T> = { data: T; error?: LocalError | undefined };

async function sendLocal<T>(
  path: string,
  body?: Record<string, unknown>,
  establish?: boolean,
): Promise<LocalResult<T>> {
  const session = currentSession();
  const response = await fetchWithSession(
    session,
    (token) => fetchConnector(session.origin, path, body, token),
    establish,
  ).catch((cause: unknown) => {
    throw new Error("暂时连不上本机课堂。请确认课堂已启动，再试一次。", { cause });
  });
  if (response.status === 401) throw new Error("请刷新页面后再试一次。");
  if (!response.headers.get("content-type")?.includes("application/json")) {
    throw new Error("暂时连不上课堂助手。请点击右上角的插头图标，重新连接。");
  }
  const data = (await response.json().catch((cause: unknown) => {
    throw new Error("本机课堂暂时没有返回可用的结果，请再试一次。", { cause });
  })) as T;
  if (!response.ok) {
    const error = (data as { error?: LocalError } | null)?.error ?? {};
    return { data, error };
  }
  return { data };
}

/**
 * 调用本机接口。会话失效（刷新后常见）时自动重建一次并重试，
 * 学生不该看到「本机会话已失效」这类报错。
 */
export async function requestLocal<T>(path: string, body?: Record<string, unknown>): Promise<T> {
  let result = await sendLocal<T>(path, body);
  if (result.error?.code === "session_required") {
    await ensureSession();
    result = await sendLocal<T>(path, body);
    if (result.error?.code === "session_required") throw new Error("请刷新页面后再试一次。");
  }
  if (result.error) throw receiptError(result.error, "课堂连接未就绪，请重新检测。");
  return result.data;
}

/**
 * 读连接状态。返回的是网页自己的 §8 形状（`connection-diagnosis`）：
 * `/status` 的 `commands`／`extension.target`／`legacy`／`conflict` 只在连接器 0.2 起出现，
 * 老连接器缺字段时按可选处理，页面降级为「诊断信息有限」。
 */
export async function classroomStatus(): Promise<ConnectionStatus> {
  return requestLocal<ConnectionStatus>("/status");
}

export async function rescanBlender(): Promise<ConnectionStatus> {
  const result = await sendLocal<ConnectionStatus>("/blender/rescan", {}, true);
  if (result.error) throw receiptError(result.error, "没能重新检测 Blender，请再试一次。");
  return result.data;
}

/** 评分后回填本次尝试的过关结果，供 v0.2 能力账本判定「掌握」。缺图或落盘失败不影响判分。 */
export async function submitOutcome(
  attemptId: string,
  outcome: { achieved: boolean; score?: number },
) {
  return requestLocal<{ outcome?: { achieved: boolean; score: number | null } }>(
    `/attempts/${encodeURIComponent(attemptId)}/outcome`,
    outcome,
  );
}

/** P0-37 作业记录：一次评分一条，画面由连接器从同一次检查的回执复制留存。 */
export type HomeworkEntry = {
  pointShadowCommandId?: string;
  homeworkId: string;
  attemptId: string;
  lessonId: string;
  commandId: string;
  score: number;
  stars: number;
  passed: boolean;
  savedAt: string;
  /** P0-51：图异步渲染，先回分数；旧连接器只会给 ready／missing。 */
  imageState: HomeworkImageState;
  image: { url: string; width: number; height: number; bytes: number } | null;
  /** 0.2.28：永远指向按下检查那一刻的实机原图（渲染图只顶替 `image.url`）。 */
  frameUrl?: string | null;
  /** 0.2.28：这次到底有没有取到图；false 时没有 `frameUrl`，要提示重新截图。 */
  available?: boolean;
  /** 0.2.28：取图来源，`viewport_area`／`viewport_window_crop`。 */
  source?: string | null;
  /** 0.2.28：取图结果，`ok`／`fallback`／`unavailable`。 */
  status?: string | null;
  /** 判分项明细（P0-25 接口变更）；旧作业没有，为 null 或省略。 */
  terms?: HomeworkTerm[] | null;
  /** 这次检查所选意图。一组是字符串，两组是左右、上下。旧作业没有。 */
  intentId?: string | string[];
  cameraView?: string;
  stepId?: string;
  creation?: { theme?: string; title?: string; reflection?: string; renderUrl?: string; projectUrl?: string };
  annotation?: { frameId: string; marks: import("./exercises/contracts").ImageMark[] };
  /** 百分制评分（0–100）；系统暂无法评价时为 null，绝不记低分。 */
  score100?: number | null;
  gradeStatus?: "graded" | "ungraded";
  band?: "excellent" | "good" | "pass" | "below" | "ungraded";
  ungradedReason?: string | null;
  teacherReview?: {
    score100?: number | null;
    comment: string;
    reviewedAt: string;
    teacherName?: string;
  };
};

/** 一次检查的判分项命中度，id 与关卡判分项同名。 */
type HomeworkTerm = { id: string; hit: number; weight?: number; label?: string; advice?: string };

/** 连接器每次读取作业都核对两个文件；任意一份缺失时会收起两个地址。 */
export function isGraduationWork(
  entry: Pick<HomeworkEntry, "lessonId" | "stepId" | "passed" | "creation">,
) {
  return (
    entry.lessonId === "creation-01" &&
    entry.stepId === "submit" &&
    entry.passed &&
    Boolean(entry.creation?.renderUrl && entry.creation.projectUrl)
  );
}

export function archiveHomework(
  attemptId: string,
  entry: {
    homeworkId: string;
    commandId: string;
    lessonId: string;
    score: number;
    stars?: number;
    passed: boolean;
    terms?: HomeworkTerm[];
    stepId?: string;
    creation?: { theme: string; title: string; reflection?: string };
    annotation?: HomeworkEntry["annotation"];
  },
) {
  return requestLocal<HomeworkEntry>(`/attempts/${encodeURIComponent(attemptId)}/homework`, entry);
}

/**
 * P0-38 按关卡列作业：GET /homework?lessonId=… 跨同一关卡的多次练习汇总，
 * 学生重开练习后旧作业仍在列表里（§7）。老连接器没有这个接口时按空列表降级。
 */
export async function listHomework(
  lessonId: string,
  options: { strict?: boolean } = {},
): Promise<HomeworkEntry[]> {
  try {
    const body = await requestLocal<{ homework?: HomeworkEntry[] }>(
      `/homework?lessonId=${encodeURIComponent(lessonId)}`,
    );
    // 连接器或代理回的是未校验 JSON：只收带 homeworkId 的条目，坏数据不往列表里塞。
    return Array.isArray(body?.homework)
      ? body.homework.filter(
          (entry): entry is HomeworkEntry => Boolean(entry) && typeof entry.homeworkId === "string",
        )
      : [];
  } catch (cause) {
    // 知识证据要区分「没有作业」与「读不到」：strict 时把错误交给调用方。
    if (options.strict) throw cause;
    // 老连接器没有这个接口（404）：按「还没有作业」处理，不影响评分。
    return [];
  }
}

/** 独立窗口聚焦只采用宿主实测状态。 */
export type ViewportFocus = {
  desktopReady?: boolean;
  desktop?: { foreground?: boolean } | null;
};
