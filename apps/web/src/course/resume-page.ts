import { findUnit, unitAvailability } from "./course-data";
import { stepPages, type StepId } from "./unit-sequence";
import {
  hasPendingExternalReset,
  readProgressResetMarker,
  RECONNECT_KEY,
} from "../classroom/reset-progress";

/** 学生最后停留的课件页。首页「继续上次」和断线之后都回到这里。 */

const STORAGE_KEY = "sketch.resume.page";
export { RECONNECT_KEY };

const steps: readonly StepId[] = ["read", "look", "do", "compare", "gain"];
export type ResumeStep = StepId;

export type ResumePlace = {
  unitId: string;
  step: ResumeStep;
  page: number;
};

export function resumeHash(place: ResumePlace): string {
  const page = place.page > 0 ? `/${place.page}` : "";
  return `#/unit/${place.unitId}/${place.step}${page}`;
}

export function normalizeResume(place: ResumePlace): ResumePlace | undefined {
  const unit = findUnit(place.unitId);
  if (!unit || unitAvailability(unit) === "locked") return undefined;
  const count = stepPages(unit, place.step).length;
  if (!count) return { unitId: unit.id, step: "read", page: 0 };
  const page = Number.isFinite(place.page) ? Math.floor(place.page) : 0;
  return { unitId: unit.id, step: place.step, page: Math.max(0, Math.min(page, count - 1)) };
}

export function placeFromHash(hash: string): ResumePlace | undefined {
  const match = /^#\/unit\/([a-z-]+)(?:\/([a-z]+))?(?:\/(\d+))?$/.exec(hash);
  if (!match?.[1]) return undefined;
  const step = steps.find((id) => id === match[2]);
  return { unitId: match[1], step: step ?? "read", page: step ? Number(match[3] ?? 0) : 0 };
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
    const parsed = JSON.parse(raw) as Partial<ResumePlace>;
    if (typeof parsed.unitId !== "string" || !parsed.unitId) return undefined;
    if (typeof parsed.step !== "string" || !steps.includes(parsed.step as ResumeStep))
      return undefined;
    return normalizeResume({
      unitId: parsed.unitId,
      step: parsed.step as ResumeStep,
      page: typeof parsed.page === "number" ? parsed.page : 0,
    });
  } catch {
    return undefined;
  }
}

function normalizedHash(hash: string): string | undefined {
  const place = placeFromHash(hash);
  const normalized = place && normalizeResume(place);
  return normalized ? resumeHash(normalized) : undefined;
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

export function takeReconnect(): string | undefined {
  try {
    const saved = window.sessionStorage.getItem(RECONNECT_KEY);
    window.sessionStorage.removeItem(RECONNECT_KEY);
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

export function clearReconnect(): void {
  try {
    window.sessionStorage.removeItem(RECONNECT_KEY);
  } catch {
    // 清不掉也不影响学生点「继续上次」。
  }
}
