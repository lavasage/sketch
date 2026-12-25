import type { HomeworkEntry } from "../blender-classroom-live";

export type GradeBand = "excellent" | "good" | "pass" | "below" | "ungraded";

export interface GradeSummary {
  score100: number | null;
  band: GradeBand;
  label: string;
  source: "teacher" | "auto" | "ungraded";
  ungradedReason?: string;
}

export interface EffectiveStepGrade extends GradeSummary {
  attempts: number;
  latestEntry: HomeworkEntry;
  effectiveEntry: HomeworkEntry;
  latestUngraded: boolean;
  priorTeacherReview?: NonNullable<HomeworkEntry["teacherReview"]>;
}

export interface ThreeMetrics {
  /** 学习进度：已尝试步骤 / 总步骤（0–100 整数百分比） */
  progressPct: number;
  attemptedSteps: number;
  /** 教学目标达成度：已获有效评价步骤的百分制均分（0–100，暂无评价时为 null） */
  attainmentScore: number | null;
  attainmentBand: GradeBand;
  attainmentLabel: string;
  /** 评价覆盖率：已获有效评价步骤 / 总步骤（0–100 整数百分比） */
  coveragePct: number;
  gradedSteps: number;
  totalSteps: number;
}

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

export function gradeSummaryOf(
  entry: Pick<HomeworkEntry, "score" | "score100" | "gradeStatus" | "ungradedReason" | "teacherReview"> | undefined,
): GradeSummary | undefined {
  if (!entry) return undefined;
  if (typeof entry.teacherReview?.score100 === "number" && Number.isFinite(entry.teacherReview.score100)) {
    const s = Math.max(0, Math.min(100, Math.round(entry.teacherReview.score100)));
    const band = bandForScore100(s);
    return { score100: s, band, label: bandLabel(band), source: "teacher" };
  }
  if (entry.gradeStatus === "ungraded" || entry.score100 === null) {
    return {
      score100: null,
      band: "ungraded",
      label: bandLabel("ungraded"),
      source: "ungraded",
      ...(entry.ungradedReason ? { ungradedReason: entry.ungradedReason } : {}),
    };
  }
  const raw =
    typeof entry.score100 === "number" && Number.isFinite(entry.score100)
      ? Math.max(0, Math.min(100, Math.round(entry.score100)))
      : Number.isFinite(entry.score)
        ? Math.round(Math.max(0, Math.min(1, entry.score)) * 100)
        : null;
  const band = bandForScore100(raw);
  return {
    score100: raw,
    band,
    label: bandLabel(band),
    source: raw === null ? "ungraded" : "auto",
  };
}

/**
 * 多次提交、重新修改与教师复核的确定性生效规则：
 * 1. 按提交时间升序排列；
 * 2. 若某次提交存在教师复核分，该次提交以教师复核分为准；
 * 3. 学生重新修改并提交后，若新提交产生了有效评分（含自动评分或新复核），以最新修改后的提交生效，并保留此前教师复核记录供对照；
 * 4. 若最新提交为「暂无法评价」，不覆盖此前已生效的有效成绩（仅标记 latestUngraded=true）。
 */
export function resolveEffectiveStepGrade(entries: readonly HomeworkEntry[]): EffectiveStepGrade | undefined {
  if (!entries.length) return undefined;
  const ordered = [...entries].sort((a, b) => (a.savedAt ?? "").localeCompare(b.savedAt ?? ""));
  const latestEntry = ordered[ordered.length - 1]!;
  const latestSummary = gradeSummaryOf(latestEntry)!;

  let priorTeacherReview: NonNullable<HomeworkEntry["teacherReview"]> | undefined;
  for (let i = ordered.length - 2; i >= 0; i--) {
    const rev = ordered[i]?.teacherReview;
    if (rev && (typeof rev.score100 === "number" || rev.comment)) {
      priorTeacherReview = rev;
      break;
    }
  }

  if (latestSummary.score100 !== null) {
    return {
      ...latestSummary,
      attempts: ordered.length,
      latestEntry,
      effectiveEntry: latestEntry,
      latestUngraded: false,
      ...(priorTeacherReview && latestSummary.source !== "teacher" ? { priorTeacherReview } : {}),
    };
  }

  // 最新提交暂无法评价：回溯保留最近一次有效成绩，绝不用暂无法评价拉低或清零已有成绩。
  for (let i = ordered.length - 2; i >= 0; i--) {
    const prev = ordered[i]!;
    const prevSummary = gradeSummaryOf(prev);
    if (prevSummary && prevSummary.score100 !== null) {
      return {
        ...prevSummary,
        attempts: ordered.length,
        latestEntry,
        effectiveEntry: prev,
        latestUngraded: true,
        ...(latestSummary.ungradedReason ? { ungradedReason: latestSummary.ungradedReason } : {}),
      };
    }
  }

  return {
    ...latestSummary,
    attempts: ordered.length,
    latestEntry,
    effectiveEntry: latestEntry,
    latestUngraded: true,
  };
}

/** 按步骤分组并计算三个独立指标：学习进度、教学目标达成度、评价覆盖率。 */
export function computeThreeMetrics(
  entries: readonly HomeworkEntry[],
  totalSteps: number,
): ThreeMetrics {
  const safeTotal = Math.max(1, totalSteps);
  const byStep = new Map<string, HomeworkEntry[]>();
  for (const entry of entries) {
    const key = `${entry.lessonId}::${entry.stepId ?? ""}`;
    const list = byStep.get(key) ?? [];
    list.push(entry);
    byStep.set(key, list);
  }
  let attemptedSteps = 0;
  const gradedScores: number[] = [];
  for (const list of byStep.values()) {
    const effective = resolveEffectiveStepGrade(list);
    if (!effective) continue;
    attemptedSteps += 1;
    if (effective.score100 !== null) {
      gradedScores.push(effective.score100);
    }
  }
  const clampedAttempted = Math.min(safeTotal, attemptedSteps);
  const clampedGraded = Math.min(safeTotal, gradedScores.length);
  const attainmentScore = gradedScores.length
    ? Math.round(gradedScores.reduce((sum, n) => sum + n, 0) / gradedScores.length)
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
