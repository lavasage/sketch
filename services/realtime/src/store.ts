import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type {
  GradeBand,
  LiveClassroomState,
  StudentSubmission,
  ThreeMetrics,
} from "./types.ts";

export const TOTAL_COURSE_STEPS = 31;

export function bandForScore100(score100: number | null): GradeBand {
  if (score100 === null || !Number.isFinite(score100)) return "ungraded";
  if (score100 >= 90) return "excellent";
  if (score100 >= 75) return "good";
  if (score100 >= 60) return "pass";
  return "below";
}

export function bandLabel(band: GradeBand): string {
  switch (band) {
    case "excellent":
      return "充分达成";
    case "good":
      return "较好达成";
    case "pass":
      return "基本达成";
    case "below":
      return "尚未达成";
    case "ungraded":
      return "暂无法评价";
  }
}

export function effectiveScoreOfSubmission(sub: StudentSubmission): {
  score100: number | null;
  source: "teacher" | "auto" | "ungraded";
} {
  if (typeof sub.teacherReview?.score100 === "number" && Number.isFinite(sub.teacherReview.score100)) {
    return { score100: Math.max(0, Math.min(100, Math.round(sub.teacherReview.score100))), source: "teacher" };
  }
  if (sub.gradeStatus === "ungraded" || sub.score100 === null) {
    return { score100: null, source: "ungraded" };
  }
  return { score100: Math.max(0, Math.min(100, Math.round(sub.score100))), source: "auto" };
}

/** 与前端 grading.ts 严格同源的多次提交 / 重新修改 / 教师复核生效规则。 */
export function resolveStepSubmissions(subs: readonly StudentSubmission[]) {
  const ordered = [...subs].sort((a, b) => a.savedAt.localeCompare(b.savedAt));
  const latest = ordered[ordered.length - 1]!;
  const latestEff = effectiveScoreOfSubmission(latest);
  if (latestEff.score100 !== null) {
    return {
      effective: latest,
      latest,
      score100: latestEff.score100,
      source: latestEff.source,
      band: bandForScore100(latestEff.score100),
      latestUngraded: false,
      attempts: ordered.length,
    };
  }
  for (let i = ordered.length - 2; i >= 0; i--) {
    const prev = ordered[i]!;
    const prevEff = effectiveScoreOfSubmission(prev);
    if (prevEff.score100 !== null) {
      return {
        effective: prev,
        latest,
        score100: prevEff.score100,
        source: prevEff.source,
        band: bandForScore100(prevEff.score100),
        latestUngraded: true,
        attempts: ordered.length,
      };
    }
  }
  return {
    effective: latest,
    latest,
    score100: null,
    source: "ungraded" as const,
    band: "ungraded" as const,
    latestUngraded: true,
    attempts: ordered.length,
  };
}

export function computeStudentThreeMetrics(
  submissions: readonly StudentSubmission[],
  totalSteps = TOTAL_COURSE_STEPS,
): ThreeMetrics {
  const byStep = new Map<string, StudentSubmission[]>();
  for (const sub of submissions) {
    const key = `${sub.lessonId}::${sub.stepId}`;
    const list = byStep.get(key) ?? [];
    list.push(sub);
    byStep.set(key, list);
  }
  let attemptedSteps = 0;
  const gradedScores: number[] = [];
  for (const list of byStep.values()) {
    const res = resolveStepSubmissions(list);
    attemptedSteps += 1;
    if (res.score100 !== null) gradedScores.push(res.score100);
  }
  const safeTotal = Math.max(1, totalSteps);
  const clampedAttempted = Math.min(safeTotal, attemptedSteps);
  const clampedGraded = Math.min(safeTotal, gradedScores.length);
  const attainmentScore = gradedScores.length
    ? Math.round(gradedScores.reduce((s, n) => s + n, 0) / gradedScores.length)
    : null;
  const attainmentBand = bandForScore100(attainmentScore);
  return {
    progressPct: Math.round((clampedAttempted / safeTotal) * 100),
    attemptedSteps: clampedAttempted,
    attainmentScore,
    attainmentBand,
    attainmentLabel: bandLabel(attainmentBand),
    coveragePct: Math.round((clampedGraded / safeTotal) * 100),
    gradedSteps: clampedGraded,
    totalSteps: safeTotal,
  };
}

export function emptyLiveState(): LiveClassroomState {
  return {
    classes: {
      "class-2026-a": { classId: "class-2026-a", className: "2026 素描实验班（真实课堂）" },
    },
    students: {},
    submissions: [],
    helpRequests: [],
    notifications: [],
    preferences: {},
  };
}

export class ClassroomStore {
  private readonly filePath: string;
  private state: LiveClassroomState;
  private writeChain: Promise<void> = Promise.resolve();

  private constructor(filePath: string, state: LiveClassroomState) {
    this.filePath = filePath;
    this.state = state;
  }

  static async open(filePath: string): Promise<ClassroomStore> {
    try {
      const raw = await readFile(filePath, "utf8");
      const parsed = JSON.parse(raw) as Partial<LiveClassroomState>;
      const base = emptyLiveState();
      return new ClassroomStore(filePath, {
        classes: { ...base.classes, ...(parsed.classes ?? {}) },
        students: parsed.students ?? {},
        submissions: Array.isArray(parsed.submissions) ? parsed.submissions : [],
        helpRequests: Array.isArray(parsed.helpRequests) ? parsed.helpRequests : [],
        notifications: Array.isArray(parsed.notifications) ? parsed.notifications : [],
        preferences: parsed.preferences ?? {},
      });
    } catch {
      return new ClassroomStore(filePath, emptyLiveState());
    }
  }

  read(): LiveClassroomState {
    return this.state;
  }

  async mutate(updater: (draft: LiveClassroomState) => void): Promise<void> {
    updater(this.state);
    const snapshot = JSON.stringify(this.state, null, 2);
    const writeTask = this.writeChain
      .catch(() => undefined)
      .then(async () => {
        await mkdir(dirname(this.filePath), { recursive: true });
        const tmp = `${this.filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`;
        await writeFile(tmp, snapshot, "utf8");
        await rename(tmp, this.filePath);
      });
    this.writeChain = writeTask;
    await writeTask;
  }
}
