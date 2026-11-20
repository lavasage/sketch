import catalog from "../light-unit.levels.json";
import frameDoc from "../studio-frame.levels.json";
import { criteriaPointsForLesson, observationPointsForUnit } from "./knowledge-tree";

/**
 * 知识证据（P0-25）：把「同一次检查的判分项」或「『看』的作答」落成本机可读回的记录。
 *
 * 口径：
 * - 只采纳可追溯证据：每条记录带 attemptId／commandId（评分）或题目 ID（作答）；
 * - 以已有标识去重：同一 attempt 同一 command 重复保存、刷新都不增加记录；
 *   新的独立检查（新的 commandId）才累计；
 * - 通过与否都落档（供复盘），但知识点只认「证据项全部命中且整体过关」的记录；
 * - 存在 localStorage，断网、刷新、重开都能读回；连接器不在也不影响。
 */

export type EvidenceKind = "score" | "answer";

export type CriterionEvidence = { id: string; hit: number; weight?: number };

export type KnowledgeEvidence = {
  pointId: string;
  kind: EvidenceKind;
  /** 评分证据：关卡与回执。 */
  lessonId?: string;
  attemptId?: string;
  commandId?: string;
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

function read(): KnowledgeEvidence[] {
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
        typeof entry.kind === "string" &&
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

function evidenceKey(entry: KnowledgeEvidence) {
  return [
    entry.pointId,
    entry.kind,
    entry.attemptId ?? "",
    entry.commandId ?? entry.questionId ?? "",
  ].join("|");
}

function upsert(entry: KnowledgeEvidence) {
  const evidence = read();
  const key = evidenceKey(entry);
  const index = evidence.findIndex((item) => evidenceKey(item) === key);
  if (index >= 0) evidence[index] = { ...evidence[index], ...entry };
  else evidence.push(entry);
  write(evidence);
}

const lessonTitles = new Map<string, string>([
  ...(catalog.levels as Array<{ id: string; title: string }>).map(
    (level) => [level.id, level.title] as const,
  ),
  ...(frameDoc.levels as Array<{ id: string; title: string }>).map(
    (level) => [level.id, level.title] as const,
  ),
]);

export function lessonTitle(lessonId: string) {
  return lessonTitles.get(lessonId) ?? lessonId;
}

/**
 * 一次检查的判分项 → 知识证据。criteria 由知识树声明，不在页面里写死映射。
 * 每个知识点采纳的项全部命中、且整体过关，才记为「已取证」。
 */
export function recordScoreEvidence(input: {
  lessonId: string;
  attemptId: string;
  commandId: string;
  passed: boolean;
  terms: ReadonlyArray<{ id: string; hit: number; weight?: number }>;
  at?: string;
}) {
  const at = input.at ?? new Date().toISOString();
  for (const { point, criteria } of criteriaPointsForLesson(input.lessonId)) {
    const relevant = criteria.flatMap((id) => {
      const term = input.terms.find((entry) => entry.id === id);
      return term
        ? [{ id, hit: term.hit, ...(term.weight === undefined ? {} : { weight: term.weight }) }]
        : [];
    });
    if (relevant.length === 0) continue;
    const allHit = relevant.every((term) => term.hit >= 1);
    upsert({
      pointId: point.id,
      kind: "score",
      lessonId: input.lessonId,
      attemptId: input.attemptId,
      commandId: input.commandId,
      terms: relevant,
      passed: input.passed && allHit,
      at,
    });
  }
}

/** 归档成功后把作业 ID 补进同一条证据，便于从知识点回溯到那一份作业。 */
export function attachHomeworkToEvidence(attemptId: string, commandId: string, homeworkId: string) {
  const evidence = read();
  let changed = false;
  for (const entry of evidence) {
    if (entry.kind === "score" && entry.attemptId === attemptId && entry.commandId === commandId) {
      entry.homeworkId = homeworkId;
      changed = true;
    }
  }
  if (changed) write(evidence);
}

/** 「看」的作答取证：题目 ID 固定为「单元:look」，同一题重答只更新那一条。 */
export function recordAnswerEvidence(input: {
  unitId: string;
  choice: number;
  answer: number;
  at?: string;
}) {
  const questionId = `${input.unitId}:look`;
  const at = input.at ?? new Date().toISOString();
  for (const point of observationPointsForUnit(input.unitId)) {
    upsert({
      pointId: point.id,
      kind: "answer",
      questionId,
      choice: input.choice,
      answer: input.answer,
      passed: input.choice === input.answer,
      at,
    });
  }
}

export function listEvidence(): KnowledgeEvidence[] {
  return read().sort((a, b) => b.at.localeCompare(a.at));
}

/** 某个知识点最近的一条证据；页面按它判断「已取证／做过未过关／还没有证据」。 */
export function latestEvidence(pointId: string): KnowledgeEvidence | undefined {
  return listEvidence().find((entry) => entry.pointId === pointId);
}

export function knowledgeState(pointId: string): "evidenced" | "attempted" | "pending" {
  const evidence = latestEvidence(pointId);
  if (!evidence) return "pending";
  return evidence.passed ? "evidenced" : "attempted";
}
