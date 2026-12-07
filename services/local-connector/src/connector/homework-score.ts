/** 用已落盘的 Blender 回执复核作业判分。 */
import batch3 from "../../../../docs/design/levels/batch3.levels.json" with { type: "json" };
import batch4 from "../../../../docs/design/levels/batch4.levels.json" with { type: "json" };
import lightUnit from "../../../../docs/design/levels/light-unit.levels.json" with { type: "json" };
import modeling from "../../../../docs/design/levels/modeling.levels.json" with { type: "json" };
import studioFrame from "../../../../docs/design/levels/studio-frame.levels.json" with { type: "json" };
// @ts-expect-error 参考判分由 Node 直接加载，当前没有声明文件。
import { checkSetup, resolveLevel, scoreLevel } from "../../../../docs/design/levels/tools/score.mjs";
import type { HomeworkBody, HomeworkTerm, Snapshot } from "../protocol.ts";
import type { AttemptRecord, CommandRecord, ConnectorState, HomeworkRecord } from "../store.ts";

type Level = {
  id: string;
  setup?: { objects?: unknown[] };
  scene?: { groundPlaneZ?: number; objects?: Record<string, unknown> };
  scoring?: { terms?: Array<{ id: string }> };
  steps?: Array<{ id: string }>;
};
type Grade = Pick<HomeworkRecord, "score" | "passed" | "stars" | "terms">;
type ReferenceGrade = { score: number; passed: boolean; stars: number; terms: HomeworkTerm[] };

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

function gradeSetup(level: Level, snapshot: Snapshot): ReferenceGrade {
  const { passed, items } = checkSetup(level.setup, snapshot) as {
    passed: boolean;
    items: Array<{ role: string; field: string; axis?: string; ok: boolean }>;
  };
  const failed = items.filter((item) => !item.ok);
  const terms = failed.map(({ role, field, axis }) => ({
    id: [role, field, axis].filter(Boolean).join("-"),
    hit: 0,
  }));
  return {
    passed,
    score: passed ? 1 : items.length ? (items.length - failed.length) / items.length : 0,
    stars: Number(passed),
    terms: passed ? [{ id: "setup", hit: 1 }] : terms,
  };
}

export function reviewHomeworkScore(
  state: ConnectorState,
  attempt: AttemptRecord,
  command: CommandRecord,
  lessonId: string,
  request: HomeworkBody,
): Grade | undefined {
  const snapshot = command.result?.["snapshot"] as Snapshot | undefined;
  if (!snapshot || (lessonId === "studio-02-identify" && command.stepId === "select")) return;
  const level = lessonLevel(lessonId);
  if (!level) return;

  const intentId = command.lightIntent ?? command.overlapIntent ?? command.composition?.intentId;
  const stepId = level.steps?.find(({ id }) => id === command.stepId)?.id;
  const shadowId = command.result?.["pointShadowCommandId"];
  const shadow = typeof shadowId === "string" ? state.commands[shadowId] : undefined;
  const pointShadow =
    shadow?.attemptId === attempt.attemptId ? shadow.result?.["snapshot"] : undefined;
  let grade: ReferenceGrade;
  if (!level.scoring?.terms?.length) {
    if (!level.setup?.objects?.length) return;
    grade = gradeSetup(level, snapshot);
  } else {
    // 透视第一步只验添加方盒的尺寸，下一步才查位置。
    const effectiveLevel =
      lessonId === "perspective-00-box" && command.stepId === "add"
        ? {
            ...level,
            scoring: {
              ...level.scoring,
              terms: level.scoring.terms.filter(({ id }) => id === "size"),
            },
          }
        : level;
    try {
      grade = scoreLevel(effectiveLevel, snapshot, {
        ...(attempt.initialSnapshot ? { initialSnapshot: attempt.initialSnapshot } : {}),
        ...(pointShadow ? { pointShadow } : {}),
        ...(intentId ? { intentId } : {}),
        ...(stepId ? { stepId } : {}),
      }) as ReferenceGrade;
    } catch (error) {
      // 旧插件可能缺少灯能量、相机参数，某些摆位也没有可读的投影。
      // 保留学生图片，缺证据的快照不授分；配置错误仍由调用方报告。
      if (!(error instanceof Error) || !/^(快照缺少|影子尖不存在)/.test(error.message)) throw error;
      grade = { passed: false, score: 0, stars: 0, terms: [] };
    }
  }
  if (!Number.isFinite(grade.score)) grade = { passed: false, score: 0, stars: 0, terms: [] };
  const overstatedTerm = request.terms?.some((term) =>
    grade.terms.some(({ id, hit }) => id === term.id && term.hit > hit + 1e-6),
  );
  if (
    !(request.passed && !grade.passed) &&
    request.score <= grade.score + 1e-6 &&
    !overstatedTerm
  ) {
    return;
  }

  console.warn(`作业判分已按 Blender 回执复核：${command.commandId}（${lessonId}）`);
  return {
    passed: request.passed && grade.passed,
    score: Math.min(request.score, grade.score),
    stars: request.passed && grade.passed ? grade.stars : 0,
    terms: grade.terms.length ? grade.terms.map(({ id, hit }) => ({ id, hit })) : null,
  };
}
