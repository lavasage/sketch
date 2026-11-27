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
  const page = place.page > 0 ? `/${place.page}` : "";
  return `#/unit/${place.unitId}/${place.step}${page}`;
}

/** 旧书签和恢复记录在进入课堂时转换；课堂内部只使用三个正式环节。 */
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

  const readingCount = unit.steps.learn.readings.length;
  const count = step === "read" ? readingCount : learnPages(unit).length;
  const first = step === "look" ? readingCount : 0;
  const index = Number.isNaN(page) ? 0 : Math.max(0, Math.floor(page));
  return { unitId, step: "learn", page: Math.min(first + index, count - 1) };
}

export function placeFromHash(hash: string): ResumePlace | undefined {
  const match = /^#\/unit\/([a-z-]+)(?:\/([a-z]+))?(?:\/(\d+))?(?:\?step=(\d+))?$/.exec(hash);
  if (!match?.[1]) return undefined;
  const unitId = match[1];
  if (!match[2]) return normalizePlace(unitId, "learn", 0);
  return (
    normalizePlace(unitId, match[2], Number(match[3] ?? 0), Number(match[4])) ?? normalizePlace(unitId, "learn", 0)
  );
}

export function writeResume(place: ResumePlace): void {
  if (hasPendingExternalReset()) return;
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
