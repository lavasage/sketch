import { findUnit } from "./course-data";
import { earlierFrame } from "./portfolio-records";
import { requestLocal } from "../blender-classroom-live";
import { findPlan } from "../exercises/plan";
import catalog from "../../../../curriculum/levels/light-unit.levels.json";
import frameDoc from "../../../../curriculum/levels/studio-frame.levels.json";
import { criteriaPointsForLesson, observationPointsForUnit } from "./knowledge-tree";

/** 评分证据只取自归档作业。浏览器仅缓存观察题首答，供断线后补交。 */
type EvidenceKind = "score" | "answer";

type CriterionEvidence = { id: string; hit: number; weight?: number };

export type KnowledgeEvidence = {
  pointId: string;
  kind: EvidenceKind;
  /** 评分证据：关卡与回执。 */
  lessonId?: string;
  stepId?: string;
  frameUrl?: string;
  intentId?: string | string[];
  cameraView?: string;
  attemptId?: string;
  commandId?: string;
  pointShadowCommandId?: string;
  homeworkId?: string;
  submissionId?: string;
  terms?: CriterionEvidence[];
  /** 作答证据：题目稳定 ID 与学生选择。 */
  questionId?: string;
  choice?: number;
  answer?: number;
  passed: boolean;
  at: string;
};

const storageKey = "sketch.knowledge.v1";
const maxEntries = 400;

type Stored = { version: 1; evidence: KnowledgeEvidence[] };

export function readCachedAnswers(): KnowledgeEvidence[] {
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Partial<Stored>;
    if (parsed?.version !== 1 || !Array.isArray(parsed.evidence)) return [];
    return parsed.evidence.filter(
      (entry): entry is KnowledgeEvidence =>
        typeof entry === "object" &&
        entry !== null &&
        typeof entry.pointId === "string" &&
        entry.kind === "answer" &&
        typeof entry.questionId === "string" &&
        Number.isInteger(entry.choice) &&
        Number.isInteger(entry.answer) &&
        typeof entry.at === "string",
    );
  } catch {
    return [];
  }
}

function write(evidence: KnowledgeEvidence[]) {
  try {
    const trimmed = evidence.slice(-maxEntries);
    window.localStorage.setItem(
      storageKey,
      JSON.stringify({ version: 1, evidence: trimmed } satisfies Stored),
    );
  } catch {
    // 隐私模式或配额满：只丢本地持久化，当次页面上的成绩与证据仍然显示。
  }
}

const lessonTitles = new Map(
  [...catalog.levels, ...frameDoc.levels].map(({ id, title }) => [id, title]),
);

export function lessonTitle(lessonId: string) {
  return findPlan(lessonId)?.title ?? lessonTitles.get(lessonId) ?? "课堂练习";
}

export type HomeworkEvidenceSource = {
  homeworkId: string;
  attemptId: string;
  lessonId: string;
  commandId: string;
  pointShadowCommandId?: string;
  passed: boolean;
  savedAt: string;
  stepId?: string;
  frameUrl?: string | null;
  intentId?: string | string[];
  cameraView?: string;
  available?: boolean;
  terms?: ReadonlyArray<CriterionEvidence> | null;
};

export function evidenceFromHomework(records: ReadonlyArray<HomeworkEvidenceSource>) {
  const evidence: KnowledgeEvidence[] = [];
  const seen = new Set<string>();
  for (const record of records) {
    const terms = record.terms;
    if (!Array.isArray(terms) || !terms.length) continue;
    const key = JSON.stringify([record.attemptId, record.commandId]);
    if (seen.has(key)) continue;
    seen.add(key);
    for (const { point, criteria } of criteriaPointsForLesson(record.lessonId, record.stepId)) {
      const relevant = criteria.flatMap((id) => terms.find((term) => term.id === id) ?? []);
      if (!relevant.length) continue;
      evidence.push({
        kind: "score",
        pointId: point.id,
        lessonId: record.lessonId,
        attemptId: record.attemptId,
        commandId: record.commandId,
        ...(record.pointShadowCommandId && { pointShadowCommandId: record.pointShadowCommandId }),
        homeworkId: record.homeworkId,
        at: record.savedAt,
        ...(record.stepId && { stepId: record.stepId }),
        ...(record.intentId && { intentId: record.intentId }),
        ...(record.cameraView && { cameraView: record.cameraView }),
        ...(record.available !== false && record.frameUrl && { frameUrl: record.frameUrl }),
        terms: relevant,
        passed:
          record.passed &&
          relevant.length === criteria.length &&
          relevant.every((term) => term.hit >= 1),
      });
    }
  }
  return evidence;
}

/** 同一知识点取最近一条证据；两个来源（连接器、本机）合并时用它。 */
export function newestEvidence(
  pointId: string,
  evidence: ReadonlyArray<KnowledgeEvidence>,
): KnowledgeEvidence | undefined {
  let best: KnowledgeEvidence | undefined;
  for (const entry of evidence) {
    if (entry.pointId !== pointId) continue;
    if (!best || Date.parse(entry.at) > Date.parse(best.at)) best = entry;
  }
  return best;
}

export function evidenceState(
  evidence: KnowledgeEvidence | undefined,
): "evidenced" | "attempted" | "pending" {
  if (!evidence) return "pending";
  return evidence.passed ? "evidenced" : "attempted";
}

/** 已达成保留最近的过关凭据；后续练习的失手仍保留在各自的作答记录中。 */
export function masteryEvidence(pointId: string, evidence: readonly KnowledgeEvidence[]) {
  return (
    newestEvidence(
      pointId,
      evidence.filter((entry) => entry.passed),
    ) ?? newestEvidence(pointId, evidence)
  );
}

export function previousMiss(earned: KnowledgeEvidence, evidence: readonly KnowledgeEvidence[]) {
  if (earned.kind !== "score" || !earned.passed) return undefined;
  return newestEvidence(
    earned.pointId,
    evidence.filter(
      (entry) =>
        !entry.passed &&
        entry.kind === "score" &&
        entry.attemptId === earned.attemptId &&
        entry.lessonId === earned.lessonId &&
        entry.stepId === earned.stepId &&
        Date.parse(entry.at) < Date.parse(earned.at),
    ),
  );
}

export function previousCheck(earned: KnowledgeEvidence, records: readonly KnowledgeEvidence[]) {
  const samePoint = records.filter((entry) => entry.kind === "score" && entry.pointId === earned.pointId);
  const before = earlierFrame(earned, samePoint);
  if (earned.pointShadowCommandId) return before;
  return before ?? previousMiss(earned, samePoint.filter(row => !row.frameUrl));
}

/** 连接器里的一条作答记录（P0-25 接口，137b242 起）。 */
export type AnswerRecord = {
  questionId: string;
  unitId: string;
  choice: number;
  answer: number;
  passed: boolean;
  answeredAt: string;
};

/** 换题时由课程清单指定独立编号，首答只属于对应题目。 */
export function lookQuestionId(unitId: string) {
  const question = findUnit(unitId)?.steps.learn.question;
  return unitId + ":" + (question && "id" in question ? question.id : "look");
}

/**
 * 把连接器里的作答记录摊成知识证据（不做知识点映射，映射仍由知识树决定）。
 * 首答锁定在网页侧：连接器那边重答会更新同一条，所以网页揭晓后不再发。
 */
export function evidenceFromAnswers(
  unitId: string,
  records: ReadonlyArray<AnswerRecord>,
): KnowledgeEvidence[] {
  const questionId = lookQuestionId(unitId);
  const record = records.find((item) => item.questionId === questionId);
  if (!record) return [];
  return observationPointsForUnit(unitId).map((point) => ({
    pointId: point.id,
    kind: "answer" as const,
    questionId,
    choice: record.choice,
    answer: record.answer,
    passed: record.passed,
    at: record.answeredAt,
  }));
}

/**
 * 观察题的作答取证：先写连接器（正式来源），本地只留缓存。
 * 题目 ID 采用「单元:题目」；连接器不可用时保留本地记录，页面按「待同步」提示。
 */
export async function recordAnswerEvidence(input: {
  unitId: string;
  choice: number;
  answer: number;
  at?: string;
}) {
  // 本地缓存先写：页面当场就能显示，也保证只记首答的判断不被网络时序打乱。
  const first = writeAnswerCache(input);
  try {
    await requestLocal<AnswerRecord>("/answers", {
      questionId: lookQuestionId(input.unitId),
      unitId: input.unitId,
      choice: first.choice,
      answer: first.answer,
    });
  } catch {
    // 连接器不可用：本地缓存已留下，画册会提示尚未同步到连接器。
  }
}

/**
 * 读连接器里的作答；连接器不可用时返回 undefined，调用方退回本地缓存。
 */
export async function listAnswers(unitId: string): Promise<AnswerRecord[] | undefined> {
  try {
    const body = await requestLocal<{ unitId?: string; answers?: AnswerRecord[] }>(
      `/answers?unitId=${encodeURIComponent(unitId)}`,
    );
    return Array.isArray(body?.answers) ? body.answers : [];
  } catch {
    return undefined;
  }
}

function writeAnswerCache(input: { unitId: string; choice: number; answer: number; at?: string }) {
  const questionId = lookQuestionId(input.unitId);
  const stored = readCachedAnswers();
  const saved = stored.find((record) => record.questionId === questionId);
  if (saved?.choice !== undefined && saved.answer !== undefined) {
    return { choice: saved.choice, answer: saved.answer };
  }
  const evidence = evidenceFromAnswers(input.unitId, [
    {
      unitId: input.unitId,
      questionId,
      choice: input.choice,
      answer: input.answer,
      passed: input.choice === input.answer,
      answeredAt: input.at ?? new Date().toISOString(),
    },
  ]);
  if (evidence.length) write([...stored, ...evidence]);
  return input;
}
