/** 学生最后停留的课件页。首页「继续上次」和断线之后都回到这里。 */

const STORAGE_KEY = "sketch.resume.page";
export const RECONNECT_KEY = "sketch.reconnect";

const steps = ["read", "look", "do", "compare", "gain"] as const;
export type ResumeStep = (typeof steps)[number];

export type ResumePlace = {
  unitId: string;
  step: ResumeStep;
  page: number;
};

export function resumeHash(place: ResumePlace): string {
  const page = place.page > 0 ? `/${place.page}` : "";
  return `#/unit/${place.unitId}/${place.step}${page}`;
}

export function writeResume(place: ResumePlace): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(place));
  } catch {
    // 写不进本机时，这一页的地址栏仍然带着位置。
  }
}

export function readResume(): ResumePlace | undefined {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as Partial<ResumePlace>;
    if (typeof parsed.unitId !== "string" || !parsed.unitId) return undefined;
    if (typeof parsed.step !== "string" || !steps.includes(parsed.step as ResumeStep)) return undefined;
    const page = typeof parsed.page === "number" && parsed.page > 0 ? Math.floor(parsed.page) : 0;
    return { unitId: parsed.unitId, step: parsed.step as ResumeStep, page };
  } catch {
    return undefined;
  }
}

export function rememberReconnect(hash: string): void {
  if (!hash.startsWith("#/unit/")) return;
  try {
    window.sessionStorage.setItem(RECONNECT_KEY, hash);
  } catch {
    // 会话记不住时，仍靠本机保存的最后一页。
  }
}

export function takeReconnect(): string | undefined {
  try {
    const hash = window.sessionStorage.getItem(RECONNECT_KEY);
    window.sessionStorage.removeItem(RECONNECT_KEY);
    return hash && hash.startsWith("#/unit/") ? hash : undefined;
  } catch {
    return undefined;
  }
}

export function clearReconnect(): void {
  try {
    window.sessionStorage.removeItem(RECONNECT_KEY);
  } catch {
    // 清不掉也不影响学生点「继续上次」。
  }
}
