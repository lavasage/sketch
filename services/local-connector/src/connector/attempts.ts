/**
 * 练习创建、副本复制、问题标记与判分结果回填。
 */

import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { attemptCapabilityView as viewAttemptCapabilities } from "../capability-ledger.ts";
import { isCompositionLesson } from "../composition.ts";
import {
  type AttemptView,
  type CompositionSource,
  type ProtocolErrorBody,
  TEMPLATE_ID,
  TEMPLATE_VERSION,
  fail,
  isUuid,
} from "../protocol.ts";
import type { AttemptRecord } from "../store.ts";
import {
  attemptForSlot,
  compositionSeed,
  exerciseChanged,
  forksComposition,
  resolveLesson,
  roomShadowTileTemplate,
  shadowTileTemplate,
  shadowWorkSlot,
  upstreamCarry,
} from "./lessons.ts";
import { attemptView } from "./status.ts";
import { type ConnectorContext, iso, studentCacheDir } from "./types.ts";

export async function createOrReuseAttempt(
  ctx: ConnectorContext,
  sessionId: string,
  body: Record<string, unknown>,
): Promise<AttemptView> {
  const requestId = body["requestId"];
  if (!isUuid(requestId)) fail(400, "invalid_request", "字段 requestId 必须是 UUID。");
  if (body["templateId"] !== TEMPLATE_ID) fail(404, "template_not_found", "没有这份练习模板。");
  const restartFromAttemptId = body["restartFromAttemptId"];
  if (restartFromAttemptId !== undefined && !isUuid(restartFromAttemptId)) {
    fail(400, "invalid_request", "字段 restartFromAttemptId 必须是 UUID。");
  }
  const lesson = resolveLesson(ctx, body["lessonId"]);

  const state = ctx.store.read();
  const previousRequest = state.requestIds[requestId];
  if (previousRequest) {
    if (
      previousRequest.templateId !== TEMPLATE_ID ||
      previousRequest.restartFromAttemptId !== restartFromAttemptId ||
      previousRequest.lessonId !== (lesson.lessonId ?? undefined)
    ) {
      fail(409, "request_conflict", "同一 requestId 已用于另一项练习操作。");
    }
    const previousAttempt = state.attempts[previousRequest.attemptId];
    if (previousAttempt) return attemptView(ctx, previousAttempt, sessionId, lesson.lessonId);
  }
  const existing = attemptForSlot(ctx, lesson.slot);
  const replacedPreset =
    !existing && lesson.slot === shadowWorkSlot
      ? attemptForSlot(ctx, roomShadowTileTemplate)
      : null;
  if (
    restartFromAttemptId !== undefined &&
    (existing ?? replacedPreset)?.attemptId !== restartFromAttemptId
  ) {
    fail(409, "request_conflict", "当前练习已切换，请刷新后重新确认。");
  }
  const carry = await upstreamCarry(ctx, lesson.lessonId);
  const carryPath = carry?.path ?? null;
  const recoverPreset =
    existing?.practiceSource === "preset" &&
    typeof existing.lessonId === "string" &&
    (existing.lessonId.startsWith("space-") || existing.lessonId === "creation-01") &&
    !Object.values(state.homework).some(item => item.attemptId === existing.attemptId) &&
    carryPath !== null &&
    !existing.initialSnapshot && !existing.lastSnapshot &&
    !(await exerciseChanged(existing));
  if (existing && restartFromAttemptId === undefined && !recoverPreset) {
    await ctx.store.mutate((next) => {
      next.requestIds[requestId] = {
        templateId: TEMPLATE_ID,
        attemptId: existing.attemptId,
        ...(lesson.lessonId === null ? {} : { lessonId: lesson.lessonId }),
      };
    }, { verify: "full" });
    return attemptView(ctx, existing, sessionId, lesson.lessonId);
  }

  const attemptId = ctx.hooks.newId();
  const now = ctx.hooks.now();
  const compositionStart =
    lesson.lessonId !== null && forksComposition.has(lesson.lessonId) && carryPath === null
      ? compositionSeed(ctx)
      : null;
  const sourcePath = carryPath ?? compositionStart?.path ?? null;
  const tracksSource =
    lesson.lessonId !== null &&
    (lesson.lessonId.startsWith("structure-") ||
      lesson.lessonId.startsWith("perspective-") ||
      lesson.lessonId.startsWith("material-") ||
      lesson.lessonId.startsWith("space-") ||
      lesson.lessonId === "creation-01" ||
      lesson.lessonId === "studio-02-identify" ||
      lesson.lessonId === shadowTileTemplate ||
      lesson.lessonId === "light-04-three-planes" ||
      lesson.lessonId === "light-04-kinds" ||
      lesson.lessonId === "light-06-real-source" ||
      lesson.lessonId === "light-07-contrast");
  const practiceSource = tracksSource
    ? carryPath !== null
      ? "previous-lesson"
      : compositionStart
        ? "composition"
        : "preset"
    : undefined;
  const exercise =
    sourcePath === null
      ? await copyTemplate(ctx, attemptId, lesson.templateKey)
      : await copyExercise(ctx, attemptId, sourcePath);
  if (lesson.setup !== undefined && practiceSource !== undefined) {
    // 预置模板、构图作业和上一关副本的角色表都不同，开练时按本关重写。
    const folder = dirname(exercise.path);
    if (carry?.jarSource) await copyFile(carry.jarSource.path, join(folder, "space-jar-source.blend"));
    await writeFile(join(folder, "setup.json"), JSON.stringify({
      ...lesson.setup,
      ...(carry?.jarSource?.name && { jarSourceName: carry.jarSource.name }),
    }));
  }
  const seed = lesson.slot === shadowWorkSlot ? compositionSeed(ctx) : null;
  let compositionSource: CompositionSource | undefined;
  if (seed) {
    const path = join(dirname(exercise.path), "composition-source.blend");
    await copyFile(seed.path, path);
    compositionSource = { ...seed, path };
  }
  const record: AttemptRecord = {
    attemptId,
    ownerSessionId: sessionId,
    templateId: TEMPLATE_ID,
    templateVersion: TEMPLATE_VERSION,
    ...(lesson.lessonId !== null && isCompositionLesson(lesson.lessonId)
      ? { sharedComposition: true }
      : {}),
    ...(lesson.lessonId === "creation-01" && carry?.homeworkId && { sourceHomeworkId: carry.homeworkId }),
    ...(compositionSource ? { compositionSource } : {}),
    ...(practiceSource === undefined ? {} : { practiceSource }),
    ...(lesson.lessonId === null
      ? lesson.templateKey === shadowTileTemplate || lesson.templateKey === roomShadowTileTemplate
        ? { lessonId: shadowTileTemplate }
        : {}
      : { lessonId: lesson.lessonId }),
    state: "created",
    exercisePath: exercise.path,
    templateDigest: exercise.digest,
    artifactPath: null,
    initialSnapshot: null,
    lastSnapshot: null,
    submissionId: null,
    problem: null,
    commands: [],
    capabilityUsage: {},
    capabilityEventIds: [],
    achievedAt: null,
    outcomes: [],
    frames: [],
    views: [],
    createdAt: iso(now),
    updatedAt: iso(now),
    launchStartedAt: null,
  };
  await ctx.store.mutate((next) => {
    next.attempts[attemptId] = record;
    next.attemptBySlot[lesson.slot] = attemptId;
    next.requestIds[requestId] = {
      templateId: TEMPLATE_ID,
      attemptId,
      ...(restartFromAttemptId === undefined ? {} : { restartFromAttemptId }),
      ...(lesson.lessonId === null ? {} : { lessonId: lesson.lessonId }),
    };
  }, { verify: "full" });
  return attemptView(ctx, record, sessionId, lesson.lessonId);
}

/** 个人副本放在连接器数据目录里，模板保持只读；摘要用于证明副本来源。 */
export async function copyTemplate(
  ctx: ConnectorContext,
  attemptId: string,
  templateKey: string,
): Promise<{ path: string; digest: string }> {
  const source = join(ctx.options.templatesDir, `${templateKey}.blend`);
  const info = await stat(source).catch(() => null);
  if (info === null || !info.isFile()) {
    fail(503, "storage_failed", "练习模板缺失，请重新安装课堂包。");
  }
  const domain = join(studentCacheDir(ctx), "attempts", attemptId);
  await mkdir(domain, { recursive: true });
  const target = join(domain, "exercise.blend");
  await copyFile(source, target);
  const digest = createHash("sha256")
    .update(await readFile(target))
    .digest("hex");
  return { path: target, digest };
}

/** 从上一关的副本开练：拷一份，摘要照算，模板目录保持只读。 */
export async function copyExercise(
  ctx: ConnectorContext,
  attemptId: string,
  source: string,
): Promise<{ path: string; digest: string }> {
  const domain = join(studentCacheDir(ctx), "attempts", attemptId);
  await mkdir(domain, { recursive: true });
  const target = join(domain, "exercise.blend");
  await copyFile(source, target);
  const digest = createHash("sha256")
    .update(await readFile(target))
    .digest("hex");
  return { path: target, digest };
}

export async function markAttemptProblem(
  ctx: ConnectorContext,
  attemptId: string,
  problem: ProtocolErrorBody,
): Promise<void> {
  await ctx.store.mutate((state) => {
    const record = state.attempts[attemptId];
    if (!record) return;
    record.problem = problem;
    record.updatedAt = iso(ctx.hooks.now());
  });
}

/**
 * 网页判分后回填「这一关算不算过」。
 *
 * 掌握判定只认这个标记：拖了但没达成画面目标的实练只留 seen 记录，不会点亮能力。
 * 判分公式在网页与关卡配置里，连接器不重复实现。
 */
export async function recordOutcome(
  ctx: ConnectorContext,
  attempt: AttemptRecord,
  body: Record<string, unknown>,
): Promise<object> {
  const achieved = body["achieved"];
  if (typeof achieved !== "boolean") {
    fail(400, "invalid_request", "字段 achieved 必须是布尔值。");
  }
  const rawScore = body["score"];
  let score: number | null = null;
  if (rawScore !== undefined && rawScore !== null) {
    if (
      typeof rawScore !== "number" ||
      !Number.isFinite(rawScore) ||
      rawScore < 0 ||
      rawScore > 5
    ) {
      fail(400, "invalid_request", "字段 score 必须是 0~5 之间的数字。");
    }
    score = rawScore;
  }
  if (attempt.lessonId === "creation-01" && achieved && !Object.values(ctx.store.read().homework).some(
    (item) => item.attemptId === attempt.attemptId && item.stepId === "submit" && item.passed && item.creation?.files,
  )) fail(409, "receipt_conflict", "完成本次创作并提交成图后才能记录结业。");
  const now = iso(ctx.hooks.now());
  await ctx.store.mutate((state) => {
    const record = state.attempts[attempt.attemptId];
    if (!record) return;
    record.outcomes.push({ achieved, score, at: now });
    if (achieved && record.achievedAt === null) record.achievedAt = now;
    record.updatedAt = now;
  });
  const fresh = ctx.store.read().attempts[attempt.attemptId] as AttemptRecord;
  return {
    ...viewAttemptCapabilities(fresh),
    outcome: { achieved, score, at: now },
  };
}
