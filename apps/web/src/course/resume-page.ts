import { unifiedDoSteps } from "./unified-do-steps";
import { findUnit } from "./course-data";
import { learnPages, type StepId } from "./unit-sequence";
import {
  hasPendingExternalReset,
  readProgressResetMarker,
  RECONNECT_KEY,
} from "../classroom/reset-progress";

/** 学生最后停留的课件页。首页「继续上次」和断线之后都回到这里。 */

const STORAGE_KEY = "sketch.resume.page";
export { RECONNECT_KEY };

export type ResumePlace = {
  unitId: string;
  step: StepId;
  page: number;
  practiceStep?: number | undefined;
};

export function practiceHash(unitId: string, index: number): string {
  return `#/unit/${unitId}/practice?step=${index}`;
}

export function resumeHash(place: ResumePlace): string {
  if (place.step === "practice" && place.practiceStep !== undefined) {
    return practiceHash(place.unitId, place.practiceStep);
  }
  const suffix = place.step === "learn" && place.page > 0 ? `/sheet-${place.page + 1}` : "";
  return `#/unit/${place.unitId}/${place.step}${suffix}`;
}

// 表内为新版印刷页码，从 1 起。旧 learn 先编 read 再编 look，原名作对照页回到承载它的讲义。
const previousSheets: Record<string, { read: number[]; look: number[] }> = {
  studio:      { read: [1, 1, 1, 2, 2], look: [3, 4] },
  composition: { read: [1],             look: [2, 1] },
  perspective: { read: [1, 1, 1],       look: [3, 2, 2, 4] },
  structure:   { read: [1, 1, 2],       look: [3, 1] },
  light:       { read: [1, 1, 2],       look: [3] },
  material:    { read: [1],             look: [2, 3] },
  space:       { read: [1, 1],          look: [3, 2] },
  creation:    { read: [1, 2],          look: [3, 2] },
};

function normalizePlace(unitId: string, step: string, page: number, practiceStep?: unknown): ResumePlace | undefined {
  const unit = findUnit(unitId);
  if (!unit) return undefined;
  if (step === "practice" && typeof practiceStep === "number" && Number.isInteger(practiceStep) &&
      practiceStep >= 0 && practiceStep < unifiedDoSteps(unitId).length) {
    return { unitId, step, page: 0, practiceStep };
  }
  if (step === "do" || step === "compare" || step === "practice")
    return { unitId, step: "practice", page: 0 };
  if (step === "gain") return { unitId, step, page: 0 };
  if (step !== "learn" && step !== "read" && step !== "look") return undefined;

  const previous = previousSheets[unitId];
  if (!previous) return { unitId, step: "learn", page: 0 };
  const sheets = step === "learn" ? [...previous.read, ...previous.look] : previous[step];
  const index = Math.max(0, Math.min(Math.floor(page) || 0, sheets.length - 1));
  return { unitId, step: "learn", page: sheets[index]! - 1 };
}

export function placeFromHash(hash: string): ResumePlace | undefined {
  const sheet = /^#\/unit\/([a-z-]+)\/learn\/sheet-(\d+)$/.exec(hash);
  if (sheet) {
    const unit = findUnit(sheet[1]);
    if (!unit) return undefined;
    const page = Math.max(0, Math.min(Number(sheet[2]), learnPages(unit).length) - 1);
    return { unitId: unit.id, step: "learn", page };
  }
  const match = /^#\/unit\/([a-z-]+)(?:\/([a-z]+))?(?:\/(\d+))?(?:\?step=(\d+))?$/.exec(hash);
  if (!match?.[1]) return undefined;
  return normalizePlace(match[1], match[2] ?? "learn", Number(match[3] ?? 0), Number(match[4]))
    ?? normalizePlace(match[1], "learn", 0);
}

export function writeResume(place: ResumePlace): void {
  if (hasPendingExternalReset()) return;
  try {
    window.localStorage.setItem(STORAGE_KEY, resumeHash(place));
  } catch {
    // 写不进本机时，这一页的地址栏仍然带着位置。
  }
}

export function readResume(): ResumePlace | undefined {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return undefined;
    if (raw.startsWith("#")) return placeFromHash(raw);
    const parsed = JSON.parse(raw);
    if (typeof parsed?.unitId !== "string" || typeof parsed.step !== "string") return undefined;
    return normalizePlace(
      parsed.unitId,
      parsed.step,
      typeof parsed.page === "number" ? parsed.page : 0,
      parsed.practiceStep,
    );
  } catch {
    return undefined;
  }
}

function normalizedHash(hash: string): string | undefined {
  const place = placeFromHash(hash);
  return place ? resumeHash(place) : undefined;
}

export function rememberReconnect(hash: string): void {
  if (hasPendingExternalReset()) return;
  const location = normalizedHash(hash);
  if (!location) return;
  try {
    window.sessionStorage.setItem(
      RECONNECT_KEY,
      JSON.stringify({ hash: location, reset: readProgressResetMarker() }),
    );
  } catch {
    // 会话记不住时，仍靠本机保存的最后一页。
  }
}

export function readReconnect(): string | undefined {
  try {
    const saved = window.sessionStorage.getItem(RECONNECT_KEY);
    if (!saved) return undefined;
    const marker = readProgressResetMarker();
    if (saved.startsWith("#")) return marker === null ? normalizedHash(saved) : undefined;
    const place = JSON.parse(saved) as { hash?: string; reset?: string | null };
    return place.reset === marker && typeof place.hash === "string"
      ? normalizedHash(place.hash)
      : undefined;
  } catch {
    return undefined;
  }
}

export function takeReconnect(): string | undefined {
  const target = readReconnect();
  clearReconnect();
  return target;
}

export function clearReconnect(): void {
  try {
    window.sessionStorage.removeItem(RECONNECT_KEY);
  } catch {
    // 清不掉也不影响学生点「继续上次」。
  }
}
