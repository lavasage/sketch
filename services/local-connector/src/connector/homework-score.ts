/** 用已落盘的 Blender 回执复核作业判分。 */
import batch3 from "../../../../curriculum/levels/batch3.levels.json" with { type: "json" };
import batch4 from "../../../../curriculum/levels/batch4.levels.json" with { type: "json" };
import lightUnit from "../../../../curriculum/levels/light-unit.levels.json" with { type: "json" };
import modeling from "../../../../curriculum/levels/modeling.levels.json" with { type: "json" };
import studioFrame from "../../../../curriculum/levels/studio-frame.levels.json" with { type: "json" };
// @ts-expect-error 参考判分由 Node 直接加载，当前没有声明文件。
import { resolveLevel, scoreLevel } from "../../../../curriculum/levels/tools/score.mjs";
import type { HomeworkBody, HomeworkTerm, Snapshot } from "../protocol.ts";
import type { AttemptRecord, CommandRecord, ConnectorState, HomeworkRecord } from "../store.ts";

type Level = {
  id: string;
  scene?: { groundPlaneZ?: number; objects?: Record<string, unknown> };
  scoring?: { terms?: Array<{ id: string }> };
  steps?: Array<{ id: string }>;
};
type Grade = Pick<HomeworkRecord, "score" | "passed" | "stars" | "terms">;
type ReferenceGrade = { score: number; passed: boolean; stars: number; terms: HomeworkTerm[] };
const unverifiedGrade: Grade = { score: 0, passed: false, stars: 0, terms: null };

function lessonLevel(lessonId: string): Level | undefined {
  for (const catalog of [batch3, batch4, modeling, studioFrame, lightUnit]) {
    const level = (catalog.levels as Level[]).find(({ id }) => id === lessonId);
    if (!level) continue;
    const resolved = "template" in catalog ? (resolveLevel(catalog, level) as Level) : level;
    return {
      ...resolved,
      scene: {
        ...resolved.scene,
        groundPlaneZ: resolved.scene?.groundPlaneZ ?? 0,
        objects: resolved.scene?.objects ?? {},
      },
    };
  }
  return undefined;
}

function gradeStudioSelection(snapshot: Snapshot | undefined): Grade {
  const observation = snapshot?.studioObservation;
  if (!Array.isArray(observation?.objects) ||
      (observation.selectedRole !== null &&
       (typeof observation.selectedRole !== "string" || !observation.selectedRole.trim()))) {
    return unverifiedGrade;
  }
  const passed = observation.selectedRole !== null &&
    observation.objects.some(({ role }) => role === observation.selectedRole);
  const score = Number(passed);
  return { score, passed, stars: 0, terms: [{ id: "names", hit: score }] };
}

export function gradeScene(
  state: ConnectorState,
  attempt: AttemptRecord,
  command: CommandRecord,
  lessonId: string,
): Grade | undefined {
  const snapshot = command.result?.["snapshot"] as Snapshot | undefined;
  if (lessonId === "studio-02-identify" && command.stepId === "select") {
    return gradeStudioSelection(snapshot);
  }
  const level = lessonLevel(lessonId);
  if (!level) return;

  const stepId = level.steps?.find(({ id }) => id === command.stepId)?.id;
  // 认物的视角分项只属于指定步骤。没有步号的旧回执不能按整关空分项得满分。
  if (!snapshot || (lessonId === "studio-02-identify" && !stepId)) return unverifiedGrade;

  const intentId = command.lightIntent ?? command.overlapIntent ?? command.composition?.intentId;
  const shadowId = command.result?.["pointShadowCommandId"];
  const shadow = typeof shadowId === "string" ? state.commands[shadowId] : undefined;
  const pointShadow =
    shadow?.attemptId === attempt.attemptId ? shadow.result?.["snapshot"] : undefined;
  if (!level.scoring?.terms?.length) return;
  let grade: ReferenceGrade;
  try {
    grade = scoreLevel(level, snapshot, {
      ...(attempt.initialSnapshot ? { initialSnapshot: attempt.initialSnapshot } : {}),
      ...(pointShadow ? { pointShadow } : {}),
      ...(intentId ? { intentId } : {}),
      ...(stepId ? { stepId } : {}),
    }) as ReferenceGrade;
  } catch (error) {
    // 保留学生图片，缺证据的快照不授分；配置错误仍由调用方报告。
    if (!(error instanceof Error) || !/^(快照缺少|影子尖不存在)/.test(error.message)) throw error;
    return unverifiedGrade;
  }
  if (!Number.isFinite(grade.score)) return unverifiedGrade;

  return grade;
}

export function reviewHomeworkScore(
  state: ConnectorState,
  attempt: AttemptRecord,
  command: CommandRecord,
  lessonId: string,
  request: HomeworkBody,
): Grade | undefined {
  const grade = gradeScene(state, attempt, command, lessonId);
  if (!grade) return;
  if (grade === unverifiedGrade || (lessonId === "studio-02-identify" && command.stepId === "select")) return grade;
  const passed = request.passed && grade.passed;
  const stars = passed ? grade.stars ?? 0 : 0;
  const termsDiffer = request.terms?.some((term) => {
    const checked = grade.terms?.find(({ id }) => id === term.id);
    return !checked || term.hit > checked.hit + 1e-6;
  });
  const starsDiffer = request.stars !== undefined && request.stars !== stars;
  if (
    request.passed === passed &&
    request.score <= grade.score + 1e-6 &&
    !termsDiffer &&
    !starsDiffer
  ) {
    return;
  }

  console.warn(`作业判分已按 Blender 回执复核：${command.commandId}（${lessonId}）`);
  const checkedTerms = (grade.terms ?? []).map(({ id, hit, label, advice }) => ({
    id, hit, ...(label ? { label } : {}), ...(advice ? { advice } : {}),
  }));
  return {
    passed,
    score: Math.min(request.score, grade.score),
    stars,
    terms: termsDiffer ? (checkedTerms.length ? checkedTerms : null) : (request.terms ?? null),
  };
}
