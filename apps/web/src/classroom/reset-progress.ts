import { requestLocal } from "../blender-classroom-live";
import { randomId } from "../random-id";

export type ResetableStorage = {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  removeItem(key: string): void;
};

export const RECONNECT_KEY = "sketch.reconnect";
const RESET_MARKER_KEY = "sketch.progress.reset";
const PENDING_RESET_KEY = "sketch.progress.reset.pending";
const KEEP_KEYS = new Set(["sketch.connector.origin", RESET_MARKER_KEY]);
let pendingReset: string | undefined;

function clearSketchCourseStorage(storage: ResetableStorage): number {
  const keys: string[] = [];
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index);
    if (key && key.startsWith("sketch.") && !KEEP_KEYS.has(key)) keys.push(key);
  }
  let cleared = 0;
  for (const key of keys) {
    try {
      storage.removeItem(key);
      cleared += 1;
    } catch {
      // 某一个键删不掉时继续清其余键。
    }
  }
  return cleared;
}

function browserStorage(kind: "localStorage" | "sessionStorage"): Storage | undefined {
  try {
    return typeof window === "undefined" ? undefined : window[kind];
  } catch {
    return undefined;
  }
}

function getStored(storage: ResetableStorage | undefined, key: string): string | null {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

export function readProgressResetMarker(): string | null {
  return getStored(browserStorage("localStorage"), RESET_MARKER_KEY);
}

export function hasPendingExternalReset(): boolean {
  const marker = readProgressResetMarker();
  if (marker === null) return false;
  const session = browserStorage("sessionStorage");
  const seen = getStored(session, RESET_MARKER_KEY);
  return seen === null ? getStored(session, RECONNECT_KEY) !== null : seen !== marker;
}

function acceptResetInTab(marker: string, session = browserStorage("sessionStorage")) {
  pendingReset = undefined;
  try {
    session?.setItem(RESET_MARKER_KEY, marker);
    session?.removeItem(RECONNECT_KEY);
    session?.removeItem(PENDING_RESET_KEY);
  } catch {
    // The progress marker is also checked when reading a stored return address.
  }
}

/** Reopen the course from its initial page when another browser tab resets it. */
export function subscribeToProgressReset(listener: () => void): () => void {
  const session = browserStorage("sessionStorage");
  let seen = getStored(session, RESET_MARKER_KEY);
  if (seen === null && getStored(session, RECONNECT_KEY) === null) {
    seen = readProgressResetMarker() ?? "";
    try {
      session?.setItem(RESET_MARKER_KEY, seen);
    } catch {
      // Live storage events still work without a writable session store.
    }
  }

  const sync = () => {
    const marker = readProgressResetMarker();
    if (marker === null || marker === seen) return;
    seen = marker;
    if (marker === getStored(session, RESET_MARKER_KEY)) return;
    acceptResetInTab(marker, session);
    listener();
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key === RESET_MARKER_KEY) sync();
  };
  sync();
  window.addEventListener("storage", onStorage);
  window.addEventListener("pageshow", sync);
  window.addEventListener("focus", sync);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener("pageshow", sync);
    window.removeEventListener("focus", sync);
  };
}

type ResetOutcome = {
  connectorOk: boolean;
  cleared: number;
  message: string;
};

export async function resetProgress(
  request: (path: string, body?: Record<string, unknown>) => Promise<unknown> = requestLocal,
  storage: ResetableStorage | undefined = browserStorage("localStorage"),
  session: Storage | undefined = browserStorage("sessionStorage"),
): Promise<ResetOutcome> {
  const requestId = getStored(session, PENDING_RESET_KEY) ?? pendingReset ?? randomId();
  pendingReset = requestId;
  try {
    session?.setItem(PENDING_RESET_KEY, requestId);
  } catch {
    // The current page can still retry with the same request ID.
  }

  let result: { ok?: boolean; cleanupPending?: boolean } | undefined;
  try {
    result = (await request("/progress/reset", { requestId })) as typeof result;
    if (result?.ok !== true) throw new Error();
  } catch {
    return {
      connectorOk: false,
      cleared: 0,
      message: "连接器未确认重置，网页记录已保留。请确认课堂已启动，再点「重试重置」。",
    };
  }

  const cleared = storage ? clearSketchCourseStorage(storage) : 0;
  acceptResetInTab(requestId, session);
  try {
    browserStorage("localStorage")?.setItem(RESET_MARKER_KEY, requestId);
  } catch {
    // The initiating tab has already cleared its course records and return address.
  }
  return {
    connectorOk: true,
    cleared,
    message: result.cleanupPending
      ? "学习进度已重置，可以从第一课开始。若要清理仍被 Blender 占用的练习副本，请关掉对应工程后再次重置。"
      : "学习进度已重置，可以从第一课重新开始。",
  };
}
