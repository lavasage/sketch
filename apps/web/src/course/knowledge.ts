import { requestLocal } from "../blender-classroom-live";
import { findPlan } from "../exercises/plan";
import catalog from "../../../../docs/design/levels/light-unit.levels.json";
import frameDoc from "../../../../docs/design/levels/studio-frame.levels.json";
import { criteriaPointsForLesson, observationPointsForUnit } from "./knowledge-tree";

/**
 * 知识证据（P0-25）：把「同一次检查的判分项」或「观察题作答」落成本机可读回的记录。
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
  return findPlan(lessonId)?.title ?? lessonTitles.get(lessonId) ?? "课堂练习";
}

/**
 * 一次检查的判分项 → 知识证据。criteria 由知识树声明，不在页面里写死映射。
 * 每个知识点采纳的项全部命中、且整体过关，才记为「已取证」。
 */
export type EvidenceTerm = { id: string; hit: number; weight?: number };

/**
 * 纯函数：一次检查的判分项 → 各知识点的评分证据（不写存储）。
 * 本地检查与连接器作业共用这一套口径，保证两边推出的证据一致。
 */
export function scoreEvidenceEntries(input: {
  lessonId: string;
  attemptId: string;
  commandId: string;
  passed: boolean;
  terms: ReadonlyArray<EvidenceTerm>;
  at: string;
  homeworkId?: string;
}): KnowledgeEvidence[] {
  const entries: KnowledgeEvidence[] = [];
  for (const { point, criteria } of criteriaPointsForLesson(input.lessonId)) {
    const relevant = criteria.flatMap((id) => {
      const term = input.terms.find((entry) => entry.id === id);
      return term
        ? [{ id, hit: term.hit, ...(term.weight === undefined ? {} : { weight: term.weight }) }]
        : [];
    });
    if (relevant.length === 0) continue;
    // 知识点要求的评分项必须全部出现且命中，缺项的作业只记为「做过未过关」。
    const complete = criteria.every((id) => relevant.some((term) => term.id === id));
    const allHit = relevant.every((term) => term.hit >= 1);
    entries.push({
      pointId: point.id,
      kind: "score",
      lessonId: input.lessonId,
      attemptId: input.attemptId,
      commandId: input.commandId,
      ...(input.homeworkId === undefined ? {} : { homeworkId: input.homeworkId }),
      terms: relevant,
      passed: input.passed && complete && allHit,
      at: input.at,
    });
  }
  return entries;
}

/** 本机缓存：一次检查的判分项写入本机记录（同一次重复保存只更新同一条）。 */
export function recordScoreEvidence(input: {
  lessonId: string;
  attemptId: string;
  commandId: string;
  passed: boolean;
  terms: ReadonlyArray<EvidenceTerm>;
  at?: string;
}) {
  const at = input.at ?? new Date().toISOString();
  for (const entry of scoreEvidenceEntries({ ...input, at })) upsert(entry);
}

/** 连接器作业记录（P0-25 接口变更）→ 知识证据。没有判分项明细的旧作业不计证据。 */
export type HomeworkEvidenceSource = {
  homeworkId: string;
  attemptId: string;
  lessonId: string;
  commandId: string;
  passed: boolean;
  savedAt: string;
  terms?: ReadonlyArray<EvidenceTerm> | null;
};

export function evidenceFromHomework(records: ReadonlyArray<HomeworkEvidenceSource>) {
  const evidence: KnowledgeEvidence[] = [];
  for (const record of records) {
    if (!Array.isArray(record.terms) || record.terms.length === 0) continue;
    evidence.push(
      ...scoreEvidenceEntries({
        lessonId: record.lessonId,
        attemptId: record.attemptId,
        commandId: record.commandId,
        passed: record.passed,
        terms: record.terms,
        at: record.savedAt,
        homeworkId: record.homeworkId,
      }),
    );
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

/** 连接器里的一条作答记录（P0-25 接口，137b242 起）。 */
export type AnswerRecord = {
  questionId: string;
  unitId: string;
  choice: number;
  answer: number;
  passed: boolean;
  answeredAt: string;
};

/** 观察题的持久化 ID 规则：`单元:look`。 */
export function lookQuestionId(unitId: string) {
  return `${unitId}:look`;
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
 * 题目 ID 固定为「单元:look」；连接器不可用时保留本地记录，页面按「待同步」提示。
 */
export async function recordAnswerEvidence(input: {
  unitId: string;
  choice: number;
  answer: number;
  at?: string;
}) {
  // 本地缓存先写：页面当场就能显示，也保证只记首答的判断不被网络时序打乱。
  writeAnswerCache(input);
  const questionId = lookQuestionId(input.unitId);
  try {
    await requestLocal<AnswerRecord>("/answers", {
      questionId,
      unitId: input.unitId,
      choice: input.choice,
      answer: input.answer,
    });
  } catch {
    // 连接器不可用：本地缓存已留下，「得」页会提示尚未同步到连接器。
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
  const questionId = `${input.unitId}:look`;
  const at = input.at ?? new Date().toISOString();
  const stored = read();
  for (const point of observationPointsForUnit(input.unitId)) {
    // 只记首答：揭晓后的改选不覆盖证据，刷新后仍是首答。
    if (
      stored.some(
        (e) => e.pointId === point.id && e.kind === "answer" && e.questionId === questionId,
      )
    ) {
      continue;
    }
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
