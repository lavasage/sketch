import { lessonPassed } from "./portfolio-records";
import { listHomework, requestLocal } from "../blender-classroom-live";
import { furthestStage, openDoLevels, openLessonIds, units } from "./course-data";

export type LedgerEntry = {
  capabilityId: string;
  status: string;
  achievedAttempts?: number;
};

export type Progress = {
  unavailable?: boolean;
  completedUnits: string[];
  ledger: LedgerEntry[] | undefined;
  stageIndex: number;
  passedLessons: string[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function loadLedger(): Promise<LedgerEntry[] | undefined> {
  try {
    const body = await requestLocal<unknown>("/capabilities");
    if (!isRecord(body) || !Array.isArray(body["capabilities"])) return undefined;
    return body["capabilities"].filter(isRecord).flatMap((entry) => {
      const id = entry["capabilityId"];
      const status = entry["status"];
      if (typeof id !== "string" || typeof status !== "string") return [];
      const achieved = entry["achievedAttempts"];
      return [
        {
          capabilityId: id,
          status,
          ...(typeof achieved === "number" ? { achievedAttempts: achieved } : {}),
        },
      ];
    });
  } catch {
    return undefined;
  }
}

export function completedUnitIds(passed: ReadonlySet<string>): string[] {
  return units
    .filter((unit) => {
      const lessons = openDoLevels(unit);
      return lessons.length > 0 && lessons.every((id) => passed.has(id));
    })
    .map((unit) => unit.id);
}

/**
 * 已过关的关卡（只查已开放名单）。口径与「我的作业」一致：该关有一份 passed 的作业即过关；
 * 明暗第一关另外认可过关提交（/submissions，仅接入的关卡可查）。
 * 查询失败的关卡按未过关算，不在前端臆造成绩。
 */
async function loadPassedLessons(): Promise<{ passedLessons: string[]; unavailable: boolean }> {
  const checks = await Promise.all(
    openLessonIds.map(async (lessonId) => {
      const homework = await listHomework(lessonId, { strict: true }).catch(() => undefined);
      if (homework && lessonPassed(lessonId, homework)) return lessonId;
      if (lessonId === "light-01-shadow-tile") {
        try {
          const body = await requestLocal<{ submissions: unknown[] }>(
            `/submissions?lessonId=${encodeURIComponent(lessonId)}`,
          );
          if (Array.isArray(body?.submissions) && body.submissions.length > 0) return lessonId;
        } catch {
          // 查不到就按未过关。
        }
      }
      return homework ? null : undefined;
    }),
  );
  return {
    passedLessons: checks.filter((id): id is string => typeof id === "string"),
    unavailable: checks.includes(undefined),
  };
}

export async function loadProgress(): Promise<Progress> {
  try {
    await requestLocal("/browser/session", {});
    await requestLocal("/status");
  } catch {
    return {
      unavailable: true,
      completedUnits: [],
      ledger: undefined,
      stageIndex: -1,
      passedLessons: [],
    };
  }
  const [ledger, { passedLessons, unavailable }] = await Promise.all([
    loadLedger(),
    loadPassedLessons(),
  ]);
  const completedUnits = completedUnitIds(new Set(passedLessons));
  return {
    ...(unavailable ? { unavailable: true } : {}),
    completedUnits,
    ledger,
    stageIndex: furthestStage(completedUnits).index,
    passedLessons,
  };
}

export function skillStatus(ledger: readonly LedgerEntry[], id: string) {
  return ledger.find((entry) => entry.capabilityId === id)?.status ?? "unseen";
}
