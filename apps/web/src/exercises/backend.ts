/** 课堂实练通过本机连接器开练、读取当前步骤的实机画面并归档检查结果。 */
import { CLASSROOM_TIMING } from "../../../../services/local-connector/src/protocol";
import { archiveHomework, isGraduationWork, requestLocal, requireClassroomSession } from "../blender-classroom-live";
import { receiptError } from "../connection-diagnosis";
import { resolveLevel, scoreLevel } from "../course/score-reference.js";
import { originalShotOf } from "../homework-image";
import { randomId } from "../random-id";
import batch3 from "../../../../curriculum/levels/batch3.levels.json";
import batch4 from "../../../../curriculum/levels/batch4.levels.json";
import lightUnit from "../../../../curriculum/levels/light-unit.levels.json";
import modeling from "../../../../curriculum/levels/modeling.levels.json";
import studioFrame from "../../../../curriculum/levels/studio-frame.levels.json";
import { layerNames, recognizeSelection } from "./scene-names";
import type {
  AttemptRef,
  CheckRequest,
  CheckResult,
  ExerciseBackend,
  StepCapture,
  StepCaptureRequest,
} from "./contracts";
import { unifiedDoSteps } from "../course/unified-do-steps";
import { findPlan } from "./plan";

const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

type CommandFrame = {
  commandId?: string;
  lessonId?: string;
  stepId?: string;
  frameId?: string;
  available?: boolean;
  frameUrl?: string;
  capturedAt?: string;
  currentWindow?: boolean;
  annotationMissing?: string[];
};

type CommandResult = { snapshot?: unknown; frame?: CommandFrame; pointShadowCommandId?: string };
type CommandReceipt = {
  state: string;
  error?: { code?: string; message?: string };
  result?: CommandResult;
};

const attemptPath = (attemptId: string) => `/attempts/${encodeURIComponent(attemptId)}`;

function toStepCapture(request: StepCaptureRequest, frame: CommandFrame | undefined): StepCapture | undefined {
  if (!frame?.available || !frame.frameUrl || !frame.commandId ||
      frame.lessonId !== request.lessonId || frame.stepId !== request.stepId) return undefined;
  return {
    attemptId: request.attemptId,
    commandId: frame.commandId,
    image: { state: "ready", url: frame.frameUrl },
    ...(frame.capturedAt ? { capturedAt: frame.capturedAt } : {}),
    ...(frame.currentWindow && frame.frameId ? { frameId: frame.frameId } : {}),
    ...(frame.annotationMissing ? { annotationMissing: frame.annotationMissing } : {}),
  };
}

async function waitForCommand(
  attemptId: string,
  commandId: string,
  executionMs: number = CLASSROOM_TIMING.command,
): Promise<CommandResult> {
  let deadline = Date.now() + CLASSROOM_TIMING.queue + CLASSROOM_TIMING.responseGrace;
  let running = false;
  const path = `${attemptPath(attemptId)}/commands/${encodeURIComponent(commandId)}`;
  let receipt = await requestLocal<CommandReceipt>(path);
  while (receipt.state === "queued" || receipt.state === "running") {
    if (receipt.state === "running" && !running) {
      running = true;
      deadline = Date.now() + executionMs + CLASSROOM_TIMING.responseGrace;
    }
    if (Date.now() >= deadline) throw new Error("仍在等待 Blender。请查看 Blender 窗口后重试。");
    await wait(400);
    receipt = await requestLocal<CommandReceipt>(path);
  }
  if (receipt.state !== "succeeded") throw receiptError(receipt.error, "Blender 未完成这次操作。");
  return receipt.result ?? {};
}

async function requestStepCommand(
  request: Pick<CheckRequest, "attemptId" | "lessonId"> &
    Partial<Pick<CheckRequest, "stepId" | "intentId">>,
  type: "read_scene" | "capture_view" | "open_exercise",
) {
  const commandId = randomId();
  await requestLocal(`${attemptPath(request.attemptId)}/commands`, {
    type,
    commandId,
    lessonId: request.lessonId,
    ...(request.intentId ? { intentId: request.intentId } : {}),
    ...(request.stepId ? { stepId: request.stepId } : {}),
  });
  return commandId;
}

// ---------- 真机后端 ----------

type LevelTermSpec = {
  id: string;
  label?: string;
  quantity?: string;
  min?: number;
  max?: number;
  target?: number;
  tol?: number;
};

type ScorableLevel = {
  id: string;
  scene?: { groundPlaneZ?: number; objects?: Record<string, unknown> };
  scoring?: { terms?: LevelTermSpec[]; passScore?: number; hardFloor?: number; stars?: unknown[] };
  steps?: Array<{ id: string }>;
};

const ALL_CATALOGS = [batch3, batch4, modeling, studioFrame, lightUnit] as const;

function lessonLevel(lessonId: string): ScorableLevel | undefined {
  for (const catalog of ALL_CATALOGS) {
    const found = (catalog.levels as ScorableLevel[]).find((item) => item.id === lessonId);
    if (found) {
      const resolved =
        "template" in catalog ? (resolveLevel(catalog, found) as ScorableLevel) : found;
      const baseScene = resolved.scene ?? {};
      return {
        ...resolved,
        scene: {
          ...baseScene,
          groundPlaneZ: typeof baseScene.groundPlaneZ === "number" ? baseScene.groundPlaneZ : 0,
          objects: baseScene.objects ?? {},
        },
      };
    }
  }
  return undefined;
}

export function criterionLabel(lessonId: string, termId: string) {
  return lessonLevel(lessonId)?.scoring?.terms?.find(term => term.id === termId)?.label ??
    findPlan(lessonId)?.terms?.find(term => term.id === termId)?.label;
}

/** 归档分数以连接器回执为准；各检查只补自己的分项和证据。 */
function savedResult(
  saved: Awaited<ReturnType<typeof archiveHomework>>,
  terms = saved.terms ?? [],
  extra: Partial<CheckResult> = {},
): CheckResult {
  const image = originalShotOf(saved);
  return {
    homework: saved,
    homeworkId: saved.homeworkId,
    checkedAt: saved.savedAt,
    score: { score: saved.score, stars: saved.stars, passed: saved.passed, terms },
    image: { state: image.state, ...(image.url ? { url: image.url } : {}) },
    ...extra,
  };
}

function buildTermAdvice(
  spec: LevelTermSpec | undefined,
  rawTerm: { id: string; hit: number; advice?: string; value?: unknown },
): string | undefined {
  if (rawTerm.hit >= 1) return undefined;
  if (typeof rawTerm.advice === "string" && rawTerm.advice.trim()) return rawTerm.advice.trim();
  const num = typeof rawTerm.value === "number" && Number.isFinite(rawTerm.value) ? rawTerm.value : undefined;
  switch (spec?.quantity) {
    case "view.orthographic":
      return "当前视口仍为透视视图，请将鼠标移入三维视口按小键盘 5 切为「用户正交」";
    case "camera.aspect":
      return `当前画幅比例 ${num !== undefined ? num.toFixed(2) : "未读取"}。在「输出 → 格式」选择横幅 1920×1080 或竖幅 1080×1920。`;
    case "camera.align":
      return `当前相机与视口偏差 ${num !== undefined ? `${num.toFixed(1)}°` : "偏大"}，请按 Ctrl + Alt + 小键盘 0 对齐当前视角`;
    case "light.type":
      return "请选中主光，在右侧绿色灯泡「数据」里切换为本步要求的灯光种类。";
    case "light.displacement":
      return "主光移动的距离还不够。按 G 再按 X 把灯移到方块右侧，确认后按 G 再按 Z 降低灯位。";
    default:
      return spec?.label
        ? `「${spec.label}」未达标${num !== undefined ? `（当前读数 ${Number(num.toFixed(2))}）` : ""}，对照本步示范调整后再检查`
        : undefined;
  }
}

/**
 * 真机后端。打开练习、读场景、按第三批和第四批关卡判分、归档作业、保存作答。
 */
export function createLiveBackend(): ExerciseBackend {
  const initialSnapshots = new Map<string, unknown>();
  return {
    async open(lessonId: string): Promise<AttemptRef> {
      await requireClassroomSession();
      const attempt = await requestLocal<{
        attemptId: string;
        initialSnapshot?: unknown;
      }>("/attempts", {
        requestId: randomId(),
        templateId: "light",
        lessonId,
      });
      const commandId = await requestStepCommand(
        { attemptId: attempt.attemptId, lessonId },
        "open_exercise",
      );
      const opened = await waitForCommand(attempt.attemptId, commandId, CLASSROOM_TIMING.open);
      const seedSnapshot = attempt.initialSnapshot ?? opened.snapshot;
      if (seedSnapshot) initialSnapshots.set(attempt.attemptId, seedSnapshot);
      return {
        attemptId: attempt.attemptId,
        lessonId,
        layerNames: layerNames(opened.snapshot ?? seedSnapshot),
      };
    },
    async retake(request: StepCaptureRequest): Promise<StepCapture> {
      const commandId = await requestStepCommand(request, request.annotate ? "read_scene" : "capture_view");
      const budget = request.annotate && findPlan(request.lessonId)?.unit === "light"
        ? CLASSROOM_TIMING.lighting : CLASSROOM_TIMING.command;
      const result = await waitForCommand(request.attemptId, commandId, budget);
      const capture = result.frame?.commandId === commandId ? toStepCapture(request, result.frame) : undefined;
      return capture ?? { attemptId: request.attemptId, commandId, image: { state: "missing" } };
    },
    async restoreCapture(request: StepCaptureRequest): Promise<StepCapture | undefined> {
      const suffix = `${attemptPath(request.attemptId)}/frames?lessonId=${encodeURIComponent(request.lessonId)}`;
      const { frames } = await requestLocal<{ frames: CommandFrame[] }>(suffix);
      return frames.map((frame) => toStepCapture(request, frame)).filter(Boolean).at(-1);
    },
    async check(request: CheckRequest): Promise<CheckResult> {
      const commandId = request.annotation?.commandId ?? await requestStepCommand(request, "read_scene");
      const creation = request.lessonId === "creation-01";
      const finalRender = creation && request.stepId === "submit";
      const budget = finalRender ? CLASSROOM_TIMING.graduation
        : findPlan(request.lessonId)?.unit === "light" ? CLASSROOM_TIMING.lighting : CLASSROOM_TIMING.command;
      const { snapshot, frame, pointShadowCommandId } = await waitForCommand(request.attemptId, commandId, budget);
      if (!snapshot) throw new Error("Blender 没有读到本步练习，请重新检查。");
      const archive = {
        homeworkId: commandId,
        commandId,
        lessonId: request.lessonId,
        stepId: request.stepId,
      };
      if (request.annotation && (!frame?.available || frame.frameId !== request.annotation.frameId ||
          frame.lessonId !== request.lessonId || frame.stepId !== request.stepId)) {
        throw new Error("这张画面不属于当前练习，请重新读取本步画面。");
      }
      if (creation) {
        if (!request.creation) throw new Error("请先为作品选一个主题。");
        const saved = await archiveHomework(request.attemptId, {
          ...archive,
          score: 0,
          passed: true,
          creation: request.creation,
        });
        if (finalRender && !isGraduationWork(saved)) {
          throw new Error("成图或创作文件未保存完整，请回到这份作品重新提交。");
        }
        return savedResult(saved);
      }
      const level = lessonLevel(request.lessonId);
      if (!level) throw new Error("暂时无法检查这一关，请把关卡名称告诉老师。");
      if (
        request.lessonId === "studio-02-identify" &&
        request.stepId === "select"
      ) {
        const recognition = recognizeSelection(snapshot);
        const hit = Number(recognition.selected);
        const saved = await archiveHomework(request.attemptId, {
          ...archive,
          score: hit,
          stars: 0,
          passed: recognition.selected,
          terms: [{ id: "names", hit, label: "当前选中", ...(hit ? {} : { advice: recognition.message }) }],
        });
        return savedResult(
          saved,
          (saved.terms ?? []).map((term) => ({
            ...term,
            label: "当前选中",
            advice: recognition.message,
          })),
          { names: recognition.names, recognition },
        );
      }
      const stepId =
        request.stepId && level.steps?.some((step) => step.id === request.stepId)
          ? request.stepId
          : undefined;
      let initialSnapshot = initialSnapshots.get(request.attemptId);
      if (!initialSnapshot) {
        const fetched = await requestLocal<{ initialSnapshot?: unknown }>(
          attemptPath(request.attemptId),
        ).catch(() => undefined);
        if (fetched?.initialSnapshot) {
          initialSnapshot = fetched.initialSnapshot;
          initialSnapshots.set(request.attemptId, initialSnapshot);
        }
      }
      const pointShadow = pointShadowCommandId === commandId ? snapshot : pointShadowCommandId
        ? (await waitForCommand(request.attemptId, pointShadowCommandId, CLASSROOM_TIMING.lighting)).snapshot : undefined;
      const rawScore = scoreLevel(level, snapshot, {
        ...(pointShadow ? { pointShadow } : {}),
        ...(initialSnapshot ? { initialSnapshot } : {}),
        ...(request.intentId ? { intentId: request.intentId } : {}),
        ...(stepId ? { stepId } : {}),
      });
      const specById = new Map((level.scoring?.terms ?? []).map((spec) => [spec.id, spec]));
      const enrichedTerms = rawScore.terms.map((term) => {
        const spec = specById.get(term.id);
        const advice = buildTermAdvice(
          spec,
          term as { id: string; hit: number; advice?: string; value?: unknown },
        );
        const label =
          ("label" in term && typeof term.label === "string" && term.label) || spec?.label;
        return {
          ...term,
          ...(label ? { label } : {}),
          ...(advice ? { advice } : {}),
        };
      });
      const score = { ...rawScore, terms: enrichedTerms };
      // REQ-012：归档保留页面请求的 stepId，即使关卡配置还没把该步登记进 steps；
      // 这样同一关卡的先后步骤各自留一张实机画面，不会互相顶替。
      const plan = findPlan(request.lessonId);
      const step = plan && unifiedDoSteps(plan.unit).find(
        (entry) => entry.lessonId === request.lessonId && entry.stepId === request.stepId,
      );
      if (step?.annotate && !request.annotation) {
        throw new Error("请在当前画面上标完对应位置，再点检查。");
      }
      const saved = await archiveHomework(request.attemptId, {
        ...archive,
        score: score.score,
        stars: score.passed ? score.stars : 0,
        passed: score.passed,
        terms: score.terms.map(({ id, hit, label, advice }) => ({
          id, hit, ...(label ? { label } : {}), ...(advice ? { advice } : {}),
        })),
        ...(request.intentId ? { intentId: request.intentId } : {}),
        ...(request.annotation ? {
          annotation: { frameId: request.annotation.frameId, marks: request.annotation.marks },
        } : {}),
      });
      const archivedTerms = (saved.terms ?? []).map((term) => ({
        ...enrichedTerms.find((item) => item.id === term.id),
        ...term,
      }));
      return savedResult(saved, archivedTerms, {
        ...(request.lessonId.startsWith("space-") ? { layerNames: layerNames(snapshot) } : {}),
        ...(saved.annotation ? { annotation: saved.annotation } : {}),
      });
    },
  };
}
