import type {
  AttemptView,
  BrowserCommandType,
  Snapshot,
  WorldTransform,
} from "../../../services/local-connector/src/protocol";
import catalog from "../../../docs/design/levels/light-unit.levels.json";
import { receiptError, type ConnectionStatus } from "./connection-diagnosis";
import type { HomeworkImageState } from "./homework-image";
import { unshiftCarried } from "./shadow-carry";
import { resolveLevel, scoreLevel } from "./light-scoring.mjs";

const DEFAULT_LOCAL_CONNECTOR = "http://127.0.0.1:47821";

/**
 * 解析本机连接器地址：
 * - 离线运行在 127.0.0.1 / localhost 时走同源空前缀；
 * - 未来部署到光辉城市自有域名（如 https://sketch.sheencity.com）时，
 *   优先读取 ?connector= 或 localStorage，否则默认连本机 http://127.0.0.1:47821。
 */
export function localConnectorOrigin(): string {
  if (typeof window === "undefined") return "";
  try {
    const query = new URLSearchParams(window.location.search).get("connector")?.trim();
    if (query && /^http:\/\/(127\.0\.0\.1|localhost):\d+$/i.test(query)) {
      window.localStorage.setItem("sketch.connector.origin", query);
      return query;
    }
  } catch {
    // ignore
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

export function localConnectorBase(): string {
  return `${localConnectorOrigin()}/local-blender/v1`;
}

export function localFetchCredentials(): RequestCredentials {
  return localConnectorOrigin() ? "include" : "same-origin";
}

const level = resolveLevel(catalog, catalog.levels[0]!);

/**
 * 建立本机会话（写 cookie）。刷新页面、重开浏览器后 cookie 可能已失效，
 * 请求前先建一次，失败不抛：后续请求按错误码再处理。
 */
let sessionInflight: Promise<boolean> | undefined;

export function ensureSession(): Promise<boolean> {
  if (sessionInflight) return sessionInflight;
  sessionInflight = (async () => {
    try {
      const response = await fetch(`${localConnectorBase()}/browser/session`, {
        method: "POST",
        cache: "no-store",
        credentials: localFetchCredentials(),
        headers: { "Content-Type": "application/json" },
        body: "{}",
        signal: AbortSignal.timeout(6000),
      });
      return response.ok;
    } catch {
      return false;
    } finally {
      sessionInflight = undefined;
    }
  })();
  return sessionInflight;
}

/** 作业图、检查图。不用 <img src> 直连：刷新后那条请求不带新会话，会把 401 记成「画面缺失」。 */
export async function fetchLocalBlob(url: string): Promise<Blob> {
  const fullUrl = url.startsWith("/") ? `${localConnectorOrigin()}${url}` : url;
  const once = () => fetch(fullUrl, { credentials: localFetchCredentials(), cache: "no-store" });
  let response = await once();
  if (response.status === 401) {
    const renewed = await ensureSession();
    if (renewed) response = await once();
  }
  if (!response.ok) throw new Error("画面没有取到。");
  return response.blob();
}

type LocalError = { code?: string; message?: string };
type LocalResult<T> = { data: T; error?: LocalError | undefined };

async function sendLocal<T>(path: string, body?: Record<string, unknown>): Promise<LocalResult<T>> {
  const response = await fetch(`${localConnectorBase()}${path}`, {
    cache: "no-store",
    credentials: localFetchCredentials(),
    ...(body === undefined
      ? {}
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
    signal: AbortSignal.timeout(6000),
  }).catch((cause: unknown) => {
    throw new Error("暂时连不上本机课堂。请确认课堂已启动，再试一次。", { cause });
  });
  if (!response.headers.get("content-type")?.includes("application/json")) {
    throw new Error("暂时连不上本机课堂。请打开「启动课堂」，再试一次。");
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
  const first = await sendLocal<T>(path, body);
  if (first.error?.code === "session_required") {
    await ensureSession();
    const retry = await sendLocal<T>(path, body);
    if (!retry.error) return retry.data;
    if (retry.error.code === "session_required") throw new Error("请刷新页面后再试一次。");
    throw receiptError(retry.error, "课堂连接未就绪，请重新检测。");
  }
  if (first.error) {
    throw receiptError(first.error, "课堂连接未就绪，请重新检测。");
  }
  return first.data;
}

/**
 * 读连接状态。返回的是网页自己的 §8 形状（`connection-diagnosis`）：
 * `/status` 的 `commands`／`extension.target`／`legacy`／`conflict` 只在连接器 0.2 起出现，
 * 老连接器缺字段时按可选处理，页面降级为「诊断信息有限」。
 */
export async function classroomStatus(): Promise<ConnectionStatus> {
  return requestLocal<ConnectionStatus>("/status");
}

export function createShadowAttempt(restartFromAttemptId?: string) {
  return requestLocal<AttemptView>("/attempts", {
    requestId: crypto.randomUUID(),
    templateId: "light",
    ...(restartFromAttemptId === undefined ? {} : { restartFromAttemptId }),
  });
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
  /** P0-51 B：步骤卡的单步取证；连接器据此把它排除在「下一单元作品来源」之外。 */
  stepId?: string;
  creation?: { theme?: string; reflection?: string; renderUrl?: string; projectUrl?: string };
  annotation?: { frameId: string; marks: import("./exercises/contracts").ImageMark[] };
};

/** 一次检查的判分项命中度，id 与关卡判分项同名。 */
export type HomeworkTerm = { id: string; hit: number; weight?: number };

export function archiveHomework(
  attemptId: string,
  entry: {
    homeworkId: string;
    commandId: string;
    lessonId: string;
    score: number;
    stars: number;
    passed: boolean;
    terms?: HomeworkTerm[];
    /** 单步检查带上步骤 ID；整关检查不带，用作承接来源。 */
    stepId?: string;
    creation?: { theme: string; reflection?: string };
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

type Receipt = {
  state: "queued" | "running" | "failed" | "succeeded";
  error?: { code: string; message: string };
  result?: { snapshot?: Snapshot; submissionId?: string };
};

export async function runClassroomCommand(
  attemptId: string,
  input: BrowserCommandType | { explanation: string },
) {
  const commandId = crypto.randomUUID();
  const root = `/attempts/${encodeURIComponent(attemptId)}`;
  const save = typeof input !== "string";
  const body = typeof input === "string" ? { type: input, commandId } : { ...input, commandId };
  let receipt = await requestLocal<Receipt>(`${root}/${save ? "submissions" : "commands"}`, body);
  const deadline = Date.now() + (input === "read_scene" ? 60_000 : 45_000);
  while (receipt.state === "queued" || receipt.state === "running") {
    if (Date.now() >= deadline)
      throw new Error("仍在等待 Blender。请查看 Blender 窗口后重新检测。");
    await new Promise<void>((resolve) => window.setTimeout(resolve, 400));
    receipt = await requestLocal<Receipt>(`${root}/commands/${commandId}`);
  }
  if (receipt.state !== "succeeded") throw receiptError(receipt.error);
  // 带上本次指令 ID：网页据此把「比」页的画面与这一次检查回执对齐。
  return { ...(receipt.result ?? {}), commandId };
}

function preservedTransform(before: WorldTransform | undefined, after: WorldTransform | undefined) {
  if (!before || !after) return false;
  const equal = (a: number[], b: number[]) =>
    a.every((value, index) => Math.abs(value - (b[index] ?? Infinity)) <= 0.0001);
  return (
    equal(before.location, after.location) &&
    equal(before.scale, after.scale) &&
    (equal(before.rotationQuaternion, after.rotationQuaternion) ||
      equal(
        before.rotationQuaternion,
        after.rotationQuaternion.map((value) => -value),
      ))
  );
}

export function gradeShadow(initial: Snapshot | null, actual: Snapshot | undefined) {
  if (
    !initial ||
    !actual ||
    actual.attemptId !== initial.attemptId ||
    actual.sessionId !== initial.sessionId ||
    actual.templateId !== initial.templateId ||
    actual.templateVersion !== initial.templateVersion
  ) {
    throw new Error("场景读数与这份练习不一致。请重新打开练习后再检查。");
  }
  if (initial.templateId !== "light") throw new Error("这份场景不是影子进格练习。");
  for (const role of ["camera-main", "shape-cube", "shape-sphere"] as const) {
    if (!preservedTransform(initial.objects[role], actual.objects[role])) {
      throw new Error("机位或参考形体发生了变化。请在 Blender 撤销这些改动，再检查。");
    }
  }
  // P0-56：承接构图作品时红格与主光起点一起平移过，判分前减回原坐标再算覆盖。
  return scoreLevel(level, unshiftCarried(actual));
}

export type ShadowGrade = ReturnType<typeof gradeShadow>;

export async function loadShadowSubmission(submissionId: string) {
  const saved = await requestLocal<{ initialSnapshot: Snapshot; finalSnapshot: Snapshot }>(
    `/submissions/${encodeURIComponent(submissionId)}`,
  );
  return { grade: gradeShadow(saved.initialSnapshot, saved.finalSnapshot), submissionId };
}

export type ViewportMode = "inline" | "fullscreen" | "hidden" | "detached";
export type ViewportSessionState =
  "disconnected" | "connected" | "viewport_ready" | "input_active" | "fullscreen" | "released";

export type ViewportSlot = { left: number; top: number; width: number; height: number };

/** 宿主回报的落位诊断：句柄、客户区、目标与实际矩形、误差像素与 DPI。 */
export type ViewportPixelRect = { x: number; y: number; w: number; h: number };

export type ViewportDiagnostics = {
  hwnd?: number;
  hostHwnd?: number;
  hostClientRect?: ViewportPixelRect | null;
  dpi?: number;
  errorPx?: number;
  target?: ViewportPixelRect | null;
  actual?: ViewportPixelRect | null;
};

/** 0.2.28：插件实测的独立窗口状态，`desktopReady` 只在实测可用时为 true。 */
export type ViewportDesktop = {
  hwnd?: number;
  pid?: number;
  visible?: boolean;
  minimized?: boolean;
  foreground?: boolean;
  onScreen?: boolean;
  rect?: ViewportPixelRect | null;
  failure?: string | null;
};

export type ViewportStatus = {
  supported: boolean;
  state: ViewportSessionState;
  mode: ViewportMode;
  docked: boolean;
  pid: number | null;
  /** 宿主回的原样说明（英文键名），页面只用中文映射后展示。 */
  detail?: string;
  /** 0.2.28：独立窗口实测可用（可见、没最小化、在屏幕内）。 */
  desktopReady?: boolean;
  /** 0.2.28：失败码（如 window_minimized／focus_denied），无失败为 null。 */
  failure?: string | null;
  /** 0.2.28：后端给的中文状态句，可直接显示给学生。 */
  message?: string | null;
  /** 0.2.28：独立窗口实测明细。 */
  desktop?: ViewportDesktop | null;
  slot?: ViewportSlot | null;
  /** 全屏且 Blender 持焦点时按下了 Esc。网页应退出全屏并改回 inline。 */
  fullscreenExitRequested?: boolean;
  diagnostics?: ViewportDiagnostics | null;
};

export async function getViewportStatus(): Promise<ViewportStatus | undefined> {
  try {
    return await requestLocal<ViewportStatus>("/viewport");
  } catch {
    return undefined;
  }
}

export async function syncViewport(payload: {
  mode: ViewportMode;
  /** 槽位相对课堂浏览器客户区的比例，0–1。物理像素由宿主按窗口句柄换算。 */
  slot?: ViewportSlot;
  hostTitle?: string;
  focus?: boolean;
}): Promise<ViewportStatus | undefined> {
  try {
    return await requestLocal<ViewportStatus>("/viewport", payload);
  } catch {
    return undefined;
  }
}

export async function bestSavedShadowStars() {
  const history = await requestLocal<{
    submissions: Array<{
      initialSnapshot: Snapshot;
      finalSnapshot: Snapshot;
    }>;
  }>("/submissions?lessonId=light-01-shadow-tile");
  return history.submissions.reduce((best, saved) => {
    try {
      return Math.max(best, gradeShadow(saved.initialSnapshot, saved.finalSnapshot).stars);
    } catch {
      return best;
    }
  }, 0);
}
