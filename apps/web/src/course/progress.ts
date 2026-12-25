import { clearedUnits } from "../exercises/plan";
import { computeThreeMetrics, type ThreeMetrics } from "./grading";
import { unifiedDoSteps } from "./unified-do-steps";
import { graduation, lessonPassed, practiceStepStates, type PassEvidence } from "./portfolio-records";
import { ensureSession, listHomework, requestLocal, type HomeworkEntry } from "../blender-classroom-live";
import { furthestStage, openDoLevels, openLessonIds, units } from "./course-data";

type LedgerEntry = {
  capabilityId: string;
  status: string;
  achievedAttempts?: number;
};

export type Progress = {
  work?: PassEvidence["creation"];
  free?: boolean;
  limits?: Record<string, number> | undefined;
  unavailable?: boolean;
  completedUnits: string[];
  clearedUnits?: string[];
  ledger: LedgerEntry[] | undefined;
  stageIndex: number;
  passedLessons: string[];
  unitSteps?: Record<string, boolean[]>;
  unitMetrics?: Record<string, ThreeMetrics>;
  courseMetrics?: ThreeMetrics;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readSteps(rows: unknown): PassEvidence[] | undefined {
  if (!Array.isArray(rows)) return undefined;
  const steps: PassEvidence[] = [];
  for (const row of rows) {
    if (!isRecord(row)) return undefined;
    const { lessonId, attemptId, stepId } = row;
    if (typeof lessonId !== "string" || typeof attemptId !== "string" ||
        (stepId !== undefined && typeof stepId !== "string")) return undefined;
    steps.push({ lessonId, attemptId, passed: row["passed"] !== false, ...(stepId === undefined ? {} : { stepId }) });
  }
  return steps;
}

async function loadLedger() {
  try {
    const body = await requestLocal<unknown>("/capabilities?include=progress");
    if (!isRecord(body) || !Array.isArray(body["capabilities"])) return undefined;
    const ledger: LedgerEntry[] = body["capabilities"].filter(isRecord).flatMap((entry) => {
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
    const limits = body["limits"];
    return { ledger, steps: readSteps(body["passedSteps"]), free: body["free"] === true,
      limits: isRecord(limits) ? Object.fromEntries(Object.entries(limits).filter((pair): pair is [string, number] => Number.isInteger(pair[1]))) : undefined,
      cleared: Array.isArray(body["cleared"]) ? body["cleared"].filter((id): id is string => typeof id === "string") : undefined };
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
async function loadPassedLessons(steps?: PassEvidence[]) {
  // 汇总接口按写入顺序返回，画册按新到旧取同一次作业。结业记录仍从原接口核实文件。
  const evidence: PassEvidence[] = [];
  const checks = await Promise.all(
    openLessonIds.map(async (lessonId) => {
      const homework = steps && lessonId !== "creation-01"
        ? steps.filter(row => row.lessonId === lessonId).reverse()
        : await listHomework(lessonId, { strict: true }).catch(() => undefined);
      if (homework) evidence.push(...homework);
      if (homework && lessonPassed(lessonId, homework)) return lessonId;
      if (lessonId === "light-01-shadow-tile" && !homework?.length) {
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
    evidence,
  };
}

export async function loadProgress(): Promise<Progress> {
  if (!await ensureSession()) {
    return {
      unavailable: true,
      completedUnits: [],
      ledger: undefined,
      stageIndex: -1,
      passedLessons: [],
    };
  }
  const summary = await loadLedger();
  const ledger = summary?.ledger;
  const { passedLessons, unavailable, evidence } = await loadPassedLessons(summary?.steps);
  const completedUnits = completedUnitIds(new Set(passedLessons));
  const history = summary?.steps ?? [...evidence].reverse().sort((a, b) =>
    (a.savedAt ?? "").localeCompare(b.savedAt ?? ""));
  const cleared = new Set<string>([...(summary?.cleared ?? clearedUnits(history)), ...completedUnits]);
  const allHomework = evidence as unknown as HomeworkEntry[];
  const unitMetrics: Record<string, ThreeMetrics> = Object.fromEntries(
    units.map((unit) => {
      const lessonIds = new Set(openDoLevels(unit));
      const totalSteps = Math.max(1, unifiedDoSteps(unit.id).length);
      return [unit.id, computeThreeMetrics(allHomework.filter((row) => lessonIds.has(row.lessonId)), totalSteps)];
    }),
  );
  const totalCourseSteps = units.reduce((sum, unit) => sum + Math.max(1, unifiedDoSteps(unit.id).length), 0);
  const courseMetrics = computeThreeMetrics(allHomework, totalCourseSteps);
  return {
    ...(unavailable ? { unavailable: true } : {}),
    completedUnits,
    clearedUnits: [...cleared],
    work: evidence.find(graduation)?.creation,
    free: !!summary?.free,
    limits: summary?.limits,
    unitSteps: Object.fromEntries(units.map(unit => [unit.id, practiceStepStates(unit, passedLessons, evidence)])),
    unitMetrics,
    courseMetrics,
    ledger,
    stageIndex: furthestStage(completedUnits).index,
    passedLessons,
  };
}

export function skillStatus(ledger: readonly LedgerEntry[], id: string) {
  return ledger.find((entry) => entry.capabilityId === id)?.status ?? "unseen";
}
