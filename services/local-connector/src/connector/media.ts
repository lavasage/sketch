/**
 * 检查画面、正式渲染、作业归档与提交文件下载。
 */

import { existsSync } from "node:fs";
import { copyFile, mkdir, open, rm, stat } from "node:fs/promises";
import type { ServerResponse } from "node:http";
import { dirname, join } from "node:path";
import { fail, parseFrameReport, parseFrameState, parseHomeworkBody, type Snapshot, type AnnotationRegions, type FrameAnnotation } from "../protocol.ts";
import type { AttemptRecord, FrameRecord, HomeworkRecord } from "../store.ts";
import { markAttemptProblem } from "./attempts.ts";
import { checkCreationHomework, creationView } from "./creation.ts";
import { streamFile } from "./http.ts";
import { reviewHomeworkScore } from "./homework-score.ts";
import { homeworkLesson, sceneGuideFor } from "./lessons.ts";
import {
  MAX_FRAMES,
  RENDER_WAIT_MS,
  type ConnectorContext,
  iso,
  samePath,
  studentCacheDir,
} from "./types.ts";

const lightMarks = ["亮面", "灰面", "暗面", "投影"] as const;
const spaceMarks = ["前景", "中景", "后景"] as const;

export function annotationLabels(lessonId?: string, stepId?: string): readonly string[] | undefined {
  if (lessonId === "light-04-three-planes" && stepId === "mark-planes") return lightMarks;
  if (lessonId === "space-04-mark-layers" && stepId === lessonId) return spaceMarks;
  return undefined;
}

function missingLabels(regions: AnnotationRegions | undefined, labels: readonly string[]): string[] {
  return labels.filter((_, index) => !regions?.tiles.includes(String(index + 1)));
}

function validateMarkRegions(
  regions: AnnotationRegions, labels: readonly string[], marks: FrameAnnotation["marks"],
): void {
  const points = labels.map((label) => {
    const kind = label === "投影" ? "rect" : "point";
    const mark = marks.find((item) => item.label === label && item.kind === kind);
    if (!mark || marks.length !== labels.length) {
      fail(422, "annotation_adjustment", `请对应画面标完「${labels.join("、")}」。`);
    }
    const [x, y] = mark.at;
    return mark.size ? [x + mark.size[0] / 2, y + mark.size[1] / 2] : [x, y];
  });
  const misplaced = labels.filter((_, index) => {
    const [x = 0, y = 0] = points[index] ?? [];
    if (points.slice(0, index).some(([px, py]) => Math.hypot(x - (px ?? 0), y - (py ?? 0)) < 0.03)) {
      fail(422, "annotation_adjustment", "有几处标记叠在一起。请分别点在对应的面或静物中央。");
    }
    const column = Math.min(regions.columns - 1, Math.floor(x * regions.columns));
    const row = Math.min(regions.rows - 1, Math.floor(y * regions.rows));
    return regions.tiles[row * regions.columns + column] !== String(index + 1);
  });
  if (misplaced.length) {
    fail(422, "annotation_adjustment", `「${misplaced.join("、")}」位置还需调整。点下方标签，再点对应区域中央。`);
  }
}

/** 视口图落在本机状态目录的 `student-cache/frames/<attemptId>/<commandId>.png`，扩展按这个路径写。 */
export function framePath(ctx: ConnectorContext, attemptId: string, commandId: string): string {
  return join(studentCacheDir(ctx), "frames", attemptId, `${commandId}.png`);
}

export function renderPath(ctx: ConnectorContext, attemptId: string, commandId: string): string {
  return join(studentCacheDir(ctx), "renders", attemptId, `${commandId}.png`);
}

export async function fileInfo(path: string | null, allowEmpty = false) {
  const info = path === null ? null : await stat(path).catch(() => null);
  return info?.isFile() && (allowEmpty || info.size > 0) ? info : null;
}

/** 只按 PNG 的 IHDR 读尺寸，不信任扩回报的数字。 */
async function readPngSize(
  filePath: string,
): Promise<{ width: number; height: number } | null> {
  const file = await open(filePath, "r").catch(() => null);
  if (!file) return null;
  const head = Buffer.alloc(24);
  try {
    if ((await file.read(head, 0, head.length, 0)).bytesRead !== head.length) return null;
  } catch {
    return null;
  } finally {
    await file.close();
  }
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (!head.subarray(0, 8).equals(signature)) return null;
  return { width: head.readUInt32BE(16), height: head.readUInt32BE(20) };
}

export async function picture(
  ctx: ConnectorContext,
  attemptId: string,
  commandId: string,
  preview: string | null,
  render: FrameRecord["render"],
): Promise<{
  state: "ready" | "preview" | "rendering" | "missing";
  path: string | null;
  bytes?: number;
  width?: number;
  height?: number;
}> {
  const read = async (path: string) => {
    const info = await fileInfo(path);
    if (!info) return null;
    const size = await readPngSize(path);
    return size ? { ...size, bytes: info.size, path } : null;
  };
  if (render?.until) {
    const paths = [
      renderPath(ctx, attemptId, commandId),
      join(ctx.options.dataDir, "renders", attemptId, `${commandId}.png`),
    ];
    for (const path of paths) {
      const finished = await read(path);
      if (finished) return { state: "ready", ...finished };
    }
    if (
      Date.parse(render.until) > ctx.hooks.now().getTime() &&
      paths.every((path) => !existsSync(path + ".failed"))
    ) {
      return { state: "rendering", path: null };
    }
  }
  const fallback = preview ? await read(preview) : null;
  return fallback
    ? { state: render ? "preview" : "ready", ...fallback }
    : { state: "missing", path: null };
}

/** 解析一张画面的真实归属关卡：优先 frame.lessonId，再回查旧版指令记录（含 composition.lessonId），避免共用副本旧图误归首关。 */
export function resolveFrameLessonId(
  ctx: ConnectorContext,
  attempt: AttemptRecord,
  frame: FrameRecord,
): string | undefined {
  if (frame.lessonId) return frame.lessonId;
  const cmd = ctx.store.read().commands[frame.commandId];
  const fromCommand = cmd?.lessonId ?? cmd?.composition?.lessonId;
  if (fromCommand) return fromCommand;
  // 共用构图副本如果既无 frame.lessonId 也无指令归属，绝不能盲目归到首关。
  return attempt.sharedComposition || attempt.sharedSpace ? undefined : attempt.lessonId;
}

/** 一张画面的对外视图：只给回执 ID 与可取回的地址，不暴露本机落盘路径。 */
export async function frameView(
  ctx: ConnectorContext,
  attemptId: string,
  frame: FrameRecord,
): Promise<Record<string, unknown>> {
  const attempt = ctx.store.read().attempts[attemptId];
  const command = ctx.store.read().commands[frame.commandId];
  const resolvedLessonId = attempt ? resolveFrameLessonId(ctx, attempt, frame) : frame.lessonId;
  const labels = annotationLabels(resolvedLessonId, command?.stepId);
  const sameWindow = Boolean(command?.extensionSession &&
    command.extensionSession === ctx.store.read().pairing?.targetSession);
  const originalUrl = `/local-blender/v1/attempts/${attemptId}/frames/${frame.commandId}.png?image=frame`;
  const pic =
    frame.render && !frame.source && frame.status !== "unavailable"
      ? await picture(ctx, attemptId, frame.commandId, frame.filePath, frame.render)
      : null;
  const available = frame.bytes > 0 && frame.status !== "unavailable";
  return {
    frameId: frame.frameId ?? frame.commandId,
    ...(resolvedLessonId ? { lessonId: resolvedLessonId } : {}),
    ...(command?.stepId ? { stepId: command.stepId } : {}),
    ...(sameWindow ? { currentWindow: true } : {}),
    ...(labels ? { annotationMissing: missingLabels(frame.annotationRegions, labels) } : {}),
    commandId: frame.commandId,
    url:
      frame.source || frame.status === "unavailable"
        ? originalUrl
        : `/local-blender/v1/attempts/${attemptId}/frames/${frame.commandId}.png` +
          (pic ? `?image=${pic.state}` : ""),
    // 实机原图固定地址：即时回图、比页、判分对照都用这一张，正式渲染另行归档。
    ...(available
      ? {
          frameUrl: originalUrl,
        }
      : {}),
    available,
    ...(pic ? { imageState: pic.state } : {}),
    ...(frame.source ? { source: frame.source } : {}),
    ...(frame.status ? { status: frame.status } : {}),
    width: pic?.width ?? frame.width,
    height: pic?.height ?? frame.height,
    bytes: pic?.bytes ?? frame.bytes,
    captureMs: frame.captureMs,
    capturedAt: frame.capturedAt,
  };
}

/**
 * 收下一张检查画面。
 *
 * 路径必须是本次指令给的那一个（扩展不能往别处写），文件必须真的是 PNG。
 * 画面缺了不该把判分挡住，所以落盘有问题只记一条 problem，回执照常结束。
 */
export async function recordFrame(
  ctx: ConnectorContext,
  attempt: AttemptRecord,
  commandId: string,
  report: ReturnType<typeof parseFrameReport> | null,
  renderRequested?: boolean,
  lessonId?: string,
): Promise<FrameRecord | null> {
  const expected = framePath(ctx, attempt.attemptId, commandId);
  if (report && !samePath(report.path, expected)) {
    fail(400, "invalid_request", "视口图不在本次检查给定的路径上。");
  }
  const info = await fileInfo(expected, true);
  const size = info ? await readPngSize(expected) : null;
  const hasFile = !!info?.size && size !== null;
  if (!hasFile && renderRequested === undefined) {
    await markAttemptProblem(ctx, attempt.attemptId, {
      code: "storage_failed",
      message: "检查画面没能落盘，判分照常，但这张「我的画面」缺了。",
    });
    return null;
  }
  const ownerLessonId = lessonId ?? attempt.lessonId;
  const frame: FrameRecord = {
    frameId: ctx.hooks.newId(),
    ...(ownerLessonId ? { lessonId: ownerLessonId } : {}),
    commandId,
    filePath: expected,
    // 没取到图就如实记 0，别拿 1200×900 的假尺寸冒充一张图。
    width: size?.width ?? 0,
    height: size?.height ?? 0,
    bytes: hasFile ? (info?.size ?? 0) : 0,
    captureMs: Math.round(report?.captureMs ?? 0),
    capturedAt: iso(ctx.hooks.now()),
    ...(report?.source ? { source: report.source } : {}),
    ...(hasFile && report?.annotationRegions ? { annotationRegions: report.annotationRegions } : {}),
    ...(report?.status ? { status: report.status } : !hasFile ? { status: "unavailable" } : {}),
    ...(renderRequested === undefined
      ? {}
      : {
          render: {
            until: renderRequested
              ? iso(new Date(ctx.hooks.now().getTime() + RENDER_WAIT_MS))
              : null,
          },
        }),
  };
  const dropped: string[] = [];
  await ctx.store.mutate((next) => {
    const record = next.attempts[attempt.attemptId];
    if (!record) return;
    record.frames = [...record.frames, frame];
    const overflow = record.frames.length - MAX_FRAMES;
    if (overflow > 0) dropped.push(...record.frames.splice(0, overflow).map(({ filePath }) => filePath));
    record.problem = null;
    record.updatedAt = iso(ctx.hooks.now());
  });
  await Promise.all(dropped.map(removePicture));
  return frame;
}

async function removePicture(filePath: string) {
  await Promise.all([filePath, filePath + ".preview.jpg"].map(path => rm(path, { force: true }).catch(() => undefined)));
}

async function sendPng(
  response: ServerResponse,
  filePath: string | null,
  missing: { code: "frame_not_found" | "homework_image_not_found"; message: string },
): Promise<void> {
  const info = await fileInfo(filePath);
  if (filePath === null || !info) fail(404, missing.code, missing.message);
  streamFile(response, filePath, info.size, "image/png");
}

export function sendFrameFile(response: ServerResponse, filePath: string): Promise<void> {
  return sendPng(response, filePath, { code: "frame_not_found", message: "这张画面已不在本机。" });
}

/**
 * 作业图独立留在 `student-cache/homework/<attemptId>/<homeworkId>.png`，不参与检查图那 12 张的轮转。
 * 键用网页给的 `homeworkId`，同一 ID 重试覆盖同一份，不会堆出第二张。
 */
function homeworkImagePath(
  ctx: ConnectorContext,
  attemptId: string,
  homeworkId: string,
): string {
  return join(studentCacheDir(ctx), "homework", attemptId, `${homeworkId}.png`);
}

function homeworkUsesOriginal(ctx: ConnectorContext, record: HomeworkRecord): boolean {
  // 已用 0.2.28 保存的作业没有标记，从同一次检查的回执识别。
  const receipt = ctx.store.read().commands[record.commandId]?.result;
  return record.originalOnly === true || parseFrameState(receipt?.["frameState"]) !== null;
}

/** 作业图的当前状态：实机原图不退回渲染，其余按「渲染就绪→预览→缺图」解析。 */
function homeworkPicture(ctx: ConnectorContext, record: HomeworkRecord) {
  return picture(
    ctx,
    record.attemptId,
    record.commandId,
    record.imagePath,
    homeworkUsesOriginal(ctx, record) ? undefined : record.render,
  );
}

/** Two camera-view originals may differ in the one camera setting this composition card teaches. */
function comparisonView(record: HomeworkRecord, snapshot?: Snapshot) {
  const lesson = record.lessonId;
  const size = lesson === "composition-01-how-big";
  const position = lesson === "composition-02-where";
  if (!size && !position && lesson !== "light-06-real-source" && lesson !== "light-07-contrast") return undefined;
  if (snapshot?.viewport !== "CAMERA") return undefined;
  const camera = snapshot.objects["camera-main"];
  const lens = snapshot.cameras?.["camera-main"];
  if (!camera || !lens) return undefined;
  const [w, x, y, z] = camera.rotationQuaternion;
  // In the position study the camera pans about world Z. Its pitch and roll must still match.
  const orientation = position
    ? [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)]
    : camera.rotationQuaternion;
  const rounded = (values: number[]) => values.map(v => Number(v.toFixed(5)));
  return JSON.stringify([rounded(camera.location), rounded(orientation), size ? null : lens.lens,
    lens.sensorWidth, lens.aspect, lens.projection?.type, size ? null : lens.projection]);
}

/** 一条作业的对外视图。图在不在每次都看盘：学生手工清掉后要显示 `missing`，不能报 ready。 */
export async function homeworkView(
  ctx: ConnectorContext,
  record: HomeworkRecord,
): Promise<Record<string, unknown>> {
  const originalOnly = homeworkUsesOriginal(ctx, record);
  const pic = await homeworkPicture(ctx, record);
  const imageUrl = `/local-blender/v1/homework/${record.homeworkId}/image.png`;
  const cameraView = originalOnly && pic.path
    ? comparisonView(record, ctx.store.read().commands[record.commandId]?.result?.["snapshot"] as Snapshot | undefined)
    : undefined;
  return {
    ...(record.creation ? await creationView(ctx, record) : {}),
    homeworkId: record.homeworkId,
    attemptId: record.attemptId,
    lessonId: record.lessonId,
    ...(record.intentId === undefined ? {} : { intentId: record.intentId }),
    ...(cameraView ? { cameraView } : {}),
    ...(record.stepId === undefined ? {} : { stepId: record.stepId }),
    ...(record.annotation ? { annotation: record.annotation } : {}),
    commandId: record.commandId,
    score: record.score,
    ...(record.score100 === undefined ? { score100: Math.round(Math.max(0, Math.min(1, record.score)) * 100) } : { score100: record.score100 }),
    gradeStatus: record.gradeStatus ?? "graded",
    ...(record.band ? { band: record.band } : {}),
    ...(record.ungradedReason ? { ungradedReason: record.ungradedReason } : {}),
    ...(record.teacherReview ? { teacherReview: record.teacherReview } : {}),
    ...(record.stars === null ? {} : { stars: record.stars }),
    passed: record.passed,
    savedAt: record.savedAt,
    // 旧作业没有明细：回 null，让网页明确区分「没有证据」与「证据为空」。
    pointShadowCommandId: record.pointShadowCommandId,
    terms: record.terms ?? null,
    imageState: pic.state,
    ...(originalOnly
      ? { available: pic.path !== null, ...(pic.path ? { frameUrl: imageUrl } : {}) }
      : {}),
    image: pic.path
      ? {
          url: imageUrl + (!originalOnly && record.render ? `?image=${pic.state}` : ""),
          width: pic.width ?? 0,
          height: pic.height ?? 0,
          bytes: pic.bytes ?? 0,
        }
      : null,
  };
}

/** 「我的作业」统一倒序：`savedAt` 相同（同一毫秒）时后归档的排前面。 */
export async function homeworkViews(
  ctx: ConnectorContext,
  records: HomeworkRecord[],
): Promise<Record<string, unknown>[]> {
  const ordered = records
    .map((record, index) => ({ record, index }))
    .sort((left, right) => {
      const delta = Date.parse(right.record.savedAt) - Date.parse(left.record.savedAt);
      return delta !== 0 ? delta : right.index - left.index;
    });
  const views: Record<string, unknown>[] = [];
  // Preserve archive order without serializing independent filesystem checks.
  for (let i = 0; i < ordered.length; i += 4) {
    views.push(...await Promise.all(ordered.slice(i, i + 4).map(item => homeworkView(ctx, item.record))));
  }
  return views;
}

/**
 * 归档一条作业。
 *
 * 顺序按 Leader 的裁决：**先**校验这条回执是同一练习、同一关卡的成功检查，
 * **再**去找它关联的那张图。合法缺图照常建档、成绩不丢；错练习或错关卡的回执拒绝。
 */
export async function archiveHomework(
  ctx: ConnectorContext,
  attempt: AttemptRecord,
  body: Record<string, unknown>,
): Promise<{ status: number; record?: HomeworkRecord; view: Record<string, unknown> }> {
  const request = parseHomeworkBody(body);
  const state = ctx.store.read();

  const existing = state.homework[request.homeworkId];
  if (existing) {
    if (existing.attemptId !== attempt.attemptId) {
      fail(409, "request_conflict", "这个作业号已经用在别的练习上。");
    }
    if (
      existing.commandId !== request.commandId ||
      (request.lessonId !== undefined && existing.lessonId !== request.lessonId) ||
      (request.stepId !== undefined && existing.stepId !== request.stepId) ||
      (request.annotation && JSON.stringify(existing.annotation) !== JSON.stringify(request.annotation))
    ) {
      fail(409, "request_conflict", "这张画面已用于一次提交。重新读取画面后可以再做一次。");
    }
    // 同一 ID 重试：原样回同一条，不再复制第二张图。
    return { status: 201, view: await homeworkView(ctx, existing) };
  }

  const shared = attempt.sharedComposition || attempt.sharedSpace;
  const fixedLessonId = shared
    ? null
    : homeworkLesson(attempt, request.lessonId);
  const command = state.commands[request.commandId];
  if (!command) fail(404, "command_not_found", "没有这次检查。");
  if (command.attemptId !== attempt.attemptId) {
    fail(409, "receipt_conflict", "这条回执不是这份练习的检查。");
  }
  if (command.type !== "read_scene" && command.type !== "capture_view") {
    fail(400, "invalid_request", "只有「检查」的回执能存成作业。");
  }
  if (command.type === "capture_view" && command.stepId) {
    fail(409, "receipt_conflict", "请点「检查这一步」提交作业。");
  }
  if (command.stepId && request.stepId !== command.stepId && request.stepId !== "before") {
    fail(409, "receipt_conflict", "这张画面属于另一个步骤。请重新读取本步画面。");
  }
  if (command.state !== "succeeded") {
    fail(409, "receipt_conflict", "这次检查还没有成功回执，等结果出来再存。");
  }
  const lessonId = fixedLessonId ?? command.lessonId ?? command.composition?.lessonId;
  if (
    !lessonId ||
    (shared && request.lessonId !== undefined && request.lessonId !== lessonId)
  ) {
    fail(409, "receipt_conflict", "这条检查回执不属于指定的操作卡。");
  }
  if (request.stepId === lessonId && command.stepId !== lessonId) {
    fail(409, "receipt_conflict", "整张操作卡须使用本卡的检查回执。");
  }
  const intentId = command.lightIntent ?? command.composition?.intentId;
  // REQ-014 P3：统一单页工作区检查构图大小/位置时若未选意图，允许照常归档实机截图，不再静默丢图。

  // 一次检查只归档一次：换一个 homeworkId 再来，就是重复归档。
  const replay = Object.values(state.homework).find(
    (item) => item.attemptId === attempt.attemptId && item.commandId === request.commandId,
  );
  if (replay) {
    fail(409, "request_conflict", `这次检查已经存过作业了（${replay.homeworkId}）。`);
  }

  // 回执通过了，再找它关联的那张图；没有照常建档。
  const frame = attempt.frames.find((item) => item.commandId === request.commandId) ?? null;
  const labels = annotationLabels(lessonId, command.stepId ?? request.stepId);
  if (labels || request.annotation) {
    const currentWindow = state.pairing?.targetSession;
    if (!currentWindow || command.extensionSession !== currentWindow) {
      fail(409, "annotation_frame_expired", "Blender 窗口已切换。请在当前选定的窗口重新读取画面。");
    }
    const recent = attempt.frames.filter((item) => {
      const source = state.commands[item.commandId];
      return item.bytes > 0 && source?.lessonId === lessonId &&
        source?.stepId === command.stepId && source.extensionSession === currentWindow;
    }).at(-1);
    if (!labels || request.stepId !== command.stepId || !command.stepId ||
        !frame?.annotationRegions || !request.annotation ||
        request.annotation.frameId !== frame.frameId || recent?.frameId !== frame.frameId) {
      fail(409, "annotation_frame_expired", "这张画面已过期或无法核对。请重新读取本步画面后标记。");
    }
    const missing = missingLabels(frame.annotationRegions, labels);
    if (missing.length) {
      fail(422, "annotation_adjustment", `这张图里看不清「${missing.join("、")}」。请调整 Blender 视角后重拍。`);
    }
    validateMarkRegions(frame.annotationRegions, labels, request.annotation.marks);
  }
  const creationGrade = lessonId === "creation-01"
    ? await checkCreationHomework(ctx, command, request, body["creation"]) : undefined;
  const grade = creationGrade ?? reviewHomeworkScore(state, attempt, command, lessonId, request) ?? {
    score: request.score,
    passed: request.passed,
    stars: request.stars ?? null,
    terms: request.terms ?? null,
  };
  let imagePath: string | null = null;
  let image: { width: number; height: number; bytes: number } | null = null;
  if (frame) {
    const target = homeworkImagePath(ctx, attempt.attemptId, request.homeworkId);
    const copied = await mkdir(dirname(target), { recursive: true })
      .then(() => copyFile(frame.filePath, target))
      .then(() => true)
      .catch(() => false);
    if (copied) {
      imagePath = target;
      // 预览缺失或旧插件只提供原图时，照常归档。
      const preview = target + ".preview.jpg";
      await copyFile(frame.filePath + ".preview.jpg", preview)
        .catch(() => rm(preview, { force: true }).catch(() => undefined));
      image = { width: frame.width, height: frame.height, bytes: frame.bytes };
    } else {
      // 检查图可能已被轮转删掉：作业照建，只是没有画面。
      await rm(target, { force: true }).catch(() => undefined);
    }
  }
  if (request.annotation && imagePath === null) {
    fail(409, "annotation_frame_expired", "标记的画面已找不到。请重新读取本步画面。");
  }

  const pointId = command.result?.["pointShadowCommandId"];
  const record: HomeworkRecord = {
    ...(lessonId === "light-04-kinds" && typeof pointId === "string" &&
      grade.terms?.some(term => term.id === "point" && term.hit >= 1) ? { pointShadowCommandId: pointId } : {}),
    homeworkId: request.homeworkId,
    attemptId: attempt.attemptId,
    lessonId,
    ...(intentId === undefined ? {} : { intentId }),
    commandId: request.commandId,
    ...(request.stepId === undefined ? {} : { stepId: request.stepId }),
    ...(request.annotation ? { annotation: request.annotation } : {}),
    savedAt: iso(ctx.hooks.now()),
    ...grade,
    imagePath,
    imageWidth: image?.width ?? null,
    imageHeight: image?.height ?? null,
    imageBytes: image?.bytes ?? null,
    ...(creationGrade || frame?.source || parseFrameState(command.result?.["frameState"])
      ? { originalOnly: true as const }
      : {}),
    ...(frame?.render ? { render: frame.render } : {}),
  };
  // 只轮换新版练习图片，旧档、创作和每次检查的成绩保留。
  const replaced: string[] = [];
  if (imagePath && lessonId !== "creation-01" && record.originalOnly) record.rotatingImage = true;
  await ctx.store.mutate((next) => {
    if (record.rotatingImage) {
      for (const prior of Object.values(next.homework)) {
        if (!prior.rotatingImage || !prior.imagePath || prior.lessonId !== lessonId ||
            prior.stepId !== record.stepId || prior.intentId !== record.intentId ||
            (prior.pointShadowCommandId === prior.commandId) !== (record.pointShadowCommandId === record.commandId) ||
            prior.passed !== record.passed || prior.homeworkId === record.homeworkId) continue;
        const path = homeworkImagePath(ctx, prior.attemptId, prior.homeworkId);
        if (prior.imagePath !== path) continue;
        replaced.push(path);
        prior.imagePath = prior.imageWidth = prior.imageHeight = prior.imageBytes = null;
        delete prior.rotatingImage;
      }
    }
    next.homework[record.homeworkId] = record;
  }, { verify: "full" });
  await Promise.all(replaced.map(removePicture));
  if (sceneGuideFor(lessonId) && record.passed) {
    ctx.extension.sceneGuidePassed = { exercisePath: attempt.exercisePath, commandId: command.commandId, passed: true };
  }
  return { status: 201, record, view: await homeworkView(ctx, record) };
}

export async function sendHomeworkFile(
  ctx: ConnectorContext,
  response: ServerResponse,
  record: HomeworkRecord,
  preview = false,
): Promise<void> {
  const filePath = (await homeworkPicture(ctx, record)).path;
  if (preview && filePath && filePath === record.imagePath) {
    const jpg = filePath + ".preview.jpg";
    const info = await fileInfo(jpg);
    if (info && info.size < 1200000) return streamFile(response, jpg, info.size, "image/jpeg");
  }
  return sendPng(response, filePath, { code: "homework_image_not_found", message: "这条作业的画面已不在本机。" });
}

export async function sendSubmissionFile(
  ctx: ConnectorContext,
  response: ServerResponse,
  submissionId: string,
): Promise<void> {
  const submission = ctx.store.read().submissions[submissionId];
  if (!submission) fail(404, "submission_not_found", "没有这份提交。");
  const info = await fileInfo(submission.artifactPath, true);
  if (!info) fail(404, "submission_not_found", "提交文件已不在本机。");
  streamFile(response, submission.artifactPath, info.size, "application/octet-stream", {
    "Content-Disposition": `attachment; filename="sketch-${submissionId}.blend"`,
  });
}
