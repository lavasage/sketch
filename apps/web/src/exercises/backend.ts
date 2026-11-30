/** 课堂实练通过本机连接器开练、读取当前步骤的实机画面并归档检查结果。 */
import { archiveHomework, requestLocal } from "../blender-classroom-live";
import { receiptError } from "../connection-diagnosis";
import { checkSetup, resolveLevel, scoreLevel } from "../course/score-reference.js";
import { setupGap, type SetupItem } from "../course/practice-score";
import { originalShotOf } from "../homework-image";
import batch3 from "../../../../docs/design/levels/batch3.levels.json";
import batch4 from "../../../../docs/design/levels/batch4.levels.json";
import lightUnit from "../../../../docs/design/levels/light-unit.levels.json";
import modeling from "../../../../docs/design/levels/modeling.levels.json";
import studioFrame from "../../../../docs/design/levels/studio-frame.levels.json";
import { isGraduationWork } from "./creation";
import { asPracticeSource } from "./practice-source";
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

type CommandResult = { snapshot?: unknown; practiceSource?: string; frame?: CommandFrame; pointShadowCommandId?: string };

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
  timeoutMs = 20_000,
): Promise<CommandResult> {
  const deadline = Date.now() + timeoutMs;
  let receipt = await requestLocal<{
    state: string;
    error?: { code?: string; message?: string };
    result?: CommandResult;
  }>(`/attempts/${encodeURIComponent(attemptId)}/commands/${encodeURIComponent(commandId)}`);
  while (receipt.state === "queued" || receipt.state === "running") {
    if (Date.now() >= deadline) throw new Error("仍在等待 Blender。请查看 Blender 窗口后重试。");
    await wait(400);
    receipt = await requestLocal(
      `/attempts/${encodeURIComponent(attemptId)}/commands/${encodeURIComponent(commandId)}`,
    );
  }
  if (receipt.state !== "succeeded") throw receiptError(receipt.error, "Blender 未完成这次操作。");
  return receipt.result ?? {};
}

async function requestStepCommand(
  request: Pick<CheckRequest, "attemptId" | "lessonId" | "stepId" | "intentId">,
  type: "read_scene" | "capture_view",
) {
  const commandId = crypto.randomUUID();
  await requestLocal(`/attempts/${encodeURIComponent(request.attemptId)}/commands`, {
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
  setup?: { objects?: unknown[] };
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
  return findPlan(lessonId)?.terms?.find(term => term.id === termId)?.label ??
    lessonLevel(lessonId)?.scoring?.terms?.find(term => term.id === termId)?.label;
}

export function placementFeedback(failed: SetupItem[]) {
  const missing = failed.filter(item => item.field === "primitive");
  const missingRoles = new Set(missing.map(item => item.role));
  const remaining = failed.filter(item => !missingRoles.has(item.role));
  const ordered = [...missing, ...remaining.filter(item => item.field === "dimensions"),
    ...remaining.filter(item => item.field !== "dimensions")];
  return ordered.slice(0, 3).map(item => {
    const object = item.role === "subject-sphere" ? "经纬球" : "立方体";
    const field = item.field === "dimensions" ? "尺寸" : item.field === "rotationDeg" ? "旋转" : "位置";
    const axis = item.axis?.toUpperCase() ?? "";
    const primitiveIssue = item.field === "primitive";
    const isMissing = primitiveIssue && item.value == null && !item.standIn && !item.outOfBounds;
    const target = item.field === "location" && axis !== "Z" && typeof item.target === "number"
      ? Number(item.target.toFixed(2)) : item.target;
    return {
      id: [item.role, item.field, item.axis].filter(Boolean).join("-"),
      label: primitiveIssue ? `${isMissing ? "添加" : "检查"}${object}` : `${object}${field} ${axis}`,
      hit: 0,
      advice: isMissing
        ? `台面上还没有可用的${object}。把鼠标移入三维视口，按 Shift+A → 网格 → ${object}，再按上方步骤填写尺寸和位置。`
        : primitiveIssue ? (setupGap(item, object) ?? `请在大纲中检查${object}。`) : `选中${object}，在三维视口按 N，在「条目 → ${field}」把 ${axis} 填为 ${target}。`,
    };
  });
}

function buildTermAdvice(
  spec: LevelTermSpec | undefined,
  rawTerm: { id: string; hit: number; advice?: string; value?: unknown },
): string | undefined {
  if (rawTerm.hit >= 1) return undefined;
  if (typeof rawTerm.advice === "string" && rawTerm.advice.trim()) return rawTerm.advice.trim();
  const num = typeof rawTerm.value === "number" && Number.isFinite(rawTerm.value) ? rawTerm.value : undefined;
  switch (spec?.quantity) {
    case "camera.pitch":
      return `当前俯仰 ${num !== undefined ? `${num.toFixed(1)}°` : "不足"}，需要至少 ${spec.min ?? 15}°（请把主相机「旋转 X」改为 65°）`;
    case "view.orthographic":
      return "当前视口仍为透视视图，请将鼠标移入 3D 视口按小键盘 5 切为「用户正交」";
    case "view.faceAngle":
      if (spec.target !== undefined) {
        return `当前夹角 ${num !== undefined ? `${num.toFixed(1)}°` : "偏差较大"}，需要约 ${spec.target}°±${spec.tol ?? 15}°（请在 N 侧栏把立方体「旋转 Z」设为 45°）`;
      }
      return `当前正面夹角 ${num !== undefined ? `${num.toFixed(1)}°` : "偏大"}，需要 ≤ ${spec.max ?? 5}°（请把立方体「旋转 Z」改为 0°）`;
    case "material.roughness":
      return `当前糙度 ${num !== undefined ? num.toFixed(2) : "未达标"}，提交需要 ≥ ${spec.min ?? 0.6}（请设为 0.75 后检查）`;
    case "material.value":
      return `当前基础色明度 ${num !== undefined ? num.toFixed(2) : "偏亮"}，需要 ≤ ${spec.max ?? 0.35}（请调深至深灰或深褐）`;
    case "material.metallic":
      return `当前金属度 ${num !== undefined ? num.toFixed(2) : "偏低"}，需要 ≥ ${spec.min ?? 0.8}（请调到 0.9～1.0）`;
    case "material.transmission":
      return `当前透射权重 ${num !== undefined ? num.toFixed(2) : "偏低"}，需要 ≥ ${spec.min ?? 0.5}（请调到 0.9～1.0）`;
    case "camera.aspect":
      return `当前画幅比例 ${num !== undefined ? num.toFixed(2) : "未读取"}。在「输出 → 格式」选择横幅 1920×1080 或竖幅 1080×1920。`;
    case "camera.align":
      return `当前相机与视口偏差 ${num !== undefined ? `${num.toFixed(1)}°` : "偏大"}，请按 Ctrl + Alt + 小键盘 0 对齐当前视角`;
    case "light.displacement":
      return "主光还未明显移动，请把主光移到方体侧上方（如 N 侧栏位置 X=0.45、Y=-0.45、Z=0.55）";
    default:
      return spec?.label
        ? `「${spec.label}」未达标${num !== undefined ? `（当前读数 ${Number(num.toFixed(2))}）` : ""}，请按上方操作详解调整数值后重查`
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
      await requestLocal("/browser/session", {});
      const attempt = await requestLocal<{
        attemptId: string;
        practiceSource?: string;
        initialSnapshot?: unknown;
      }>("/attempts", {
        requestId: crypto.randomUUID(),
        templateId: "light",
        lessonId,
      });
      const commandId = crypto.randomUUID();
      await requestLocal(`/attempts/${encodeURIComponent(attempt.attemptId)}/commands`, {
        type: "open_exercise",
        commandId,
        lessonId,
      });
      const opened = await waitForCommand(attempt.attemptId, commandId);
      const seedSnapshot = attempt.initialSnapshot ?? opened.snapshot;
      if (seedSnapshot) initialSnapshots.set(attempt.attemptId, seedSnapshot);
      const practiceSource = asPracticeSource(opened.practiceSource ?? attempt.practiceSource);
      return {
        attemptId: attempt.attemptId,
        lessonId,
        ...(practiceSource ? { practiceSource } : {}),
        layerNames: layerNames(opened.snapshot ?? seedSnapshot),
      };
    },
    async retake(request: StepCaptureRequest): Promise<StepCapture> {
      const commandId = await requestStepCommand(request, request.annotate ? "read_scene" : "capture_view");
      const result = await waitForCommand(request.attemptId, commandId);
      const capture = result.frame?.commandId === commandId ? toStepCapture(request, result.frame) : undefined;
      return capture ?? { attemptId: request.attemptId, commandId, image: { state: "missing" } };
    },
    async restoreCapture(request: StepCaptureRequest): Promise<StepCapture | undefined> {
      const suffix = `/attempts/${encodeURIComponent(request.attemptId)}/frames?lessonId=${encodeURIComponent(request.lessonId)}`;
      const { frames } = await requestLocal<{ frames: CommandFrame[] }>(suffix);
      return frames.map((frame) => toStepCapture(request, frame)).filter(Boolean).at(-1);
    },
    async check(request: CheckRequest): Promise<CheckResult> {
      const commandId = request.annotation?.commandId ?? await requestStepCommand(request, "read_scene");
      const creation = request.lessonId === "creation-01";
      const finalRender = creation && request.stepId === "submit";
      const { snapshot, frame, pointShadowCommandId } = await waitForCommand(request.attemptId, commandId, finalRender ? 300_000 : 20_000);
      if (!snapshot) throw new Error("Blender 没有读到本步练习，请重新检查。");
      if (request.annotation && (!frame?.available || frame.frameId !== request.annotation.frameId ||
          frame.lessonId !== request.lessonId || frame.stepId !== request.stepId)) {
        throw new Error("这张画面不属于当前练习，请重新读取本步画面。");
      }
      const level = lessonLevel(request.lessonId);
      if (!level) throw new Error("暂时无法检查这一关，请把关卡名称告诉老师。");
      if (
        request.lessonId === "studio-02-identify" &&
        request.stepId === "select"
      ) {
        const recognition = recognizeSelection(snapshot);
        const score = {
          score: recognition.selected ? 1 : 0,
          passed: recognition.selected,
          stars: 0,
          terms: [
            {
              id: "names",
              label: "当前选中",
              hit: recognition.selected ? 1 : 0,
              advice: recognition.message,
            },
          ],
        };
        const saved = await archiveHomework(request.attemptId, {
          homeworkId: commandId,
          commandId,
          lessonId: request.lessonId,
          score: recognition.selected ? 1 : 0,
          stars: 0,
          passed: recognition.selected,
          terms: [{ id: "names", hit: recognition.selected ? 1 : 0 }],
          stepId: "select",
        });
        const image = originalShotOf(saved);
        return {
          homework: saved,
          homeworkId: saved.homeworkId,
          checkedAt: saved.savedAt,
          score,
          names: recognition.names,
          recognition,
          image: { state: image.state, ...(image.url ? { url: image.url } : {}) },
        };
      }
      // 摆静物（composition-00-place）走 setup 参数摆放核对，不再误报缺判分配置。
      const isSetupOnly =
        Boolean(level.setup?.objects?.length) && (level.scoring?.terms?.length ?? 0) === 0;
      const effectiveLevel: ScorableLevel =
        request.lessonId === "perspective-00-box" && request.stepId === "add" && level.scoring?.terms
          ? {
              ...level,
              scoring: {
                ...level.scoring,
                terms: level.scoring.terms.filter((term) => term.id === "size"),
              },
            }
          : level;
      const stepId =
        request.stepId && effectiveLevel.steps?.some((step) => step.id === request.stepId)
          ? request.stepId
          : undefined;
      let initialSnapshot = initialSnapshots.get(request.attemptId);
      if (!initialSnapshot) {
        const fetched = await requestLocal<{ initialSnapshot?: unknown }>(
          `/attempts/${encodeURIComponent(request.attemptId)}`,
        ).catch(() => undefined);
        if (fetched?.initialSnapshot) {
          initialSnapshot = fetched.initialSnapshot;
          initialSnapshots.set(request.attemptId, initialSnapshot);
        }
      }
      const pointShadow = pointShadowCommandId === commandId ? snapshot : pointShadowCommandId
        ? (await waitForCommand(request.attemptId, pointShadowCommandId)).snapshot : undefined;
      const rawScore = isSetupOnly
        ? (() => {
            const setupReport = checkSetup(level.setup, snapshot);
            const failed = setupReport.items.filter((item) => !item.ok);
            const hitRatio =
              setupReport.items.length > 0
                ? (setupReport.items.length - failed.length) / setupReport.items.length
                : 0;
            return {
              score: setupReport.passed ? 1 : hitRatio,
              passed: setupReport.passed,
              stars: setupReport.passed ? 1 : 0,
              terms:
                failed.length > 0
                  ? placementFeedback(failed)
                  : [{ id: "setup", label: "静物尺寸与位置", hit: 1 }],
            };
          })()
        : scoreLevel(effectiveLevel, snapshot, {
            ...(pointShadow ? { pointShadow } : {}),
            ...(initialSnapshot ? { initialSnapshot } : {}),
            ...(request.intentId ? { intentId: request.intentId } : {}),
            ...(stepId ? { stepId } : {}),
          });
      const specById = new Map((effectiveLevel.scoring?.terms ?? []).map((spec) => [spec.id, spec]));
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
        homeworkId: commandId,
        commandId,
        lessonId: request.lessonId,
        score: score.score,
        stars: score.passed ? score.stars : 0,
        passed: score.passed,
        terms: score.terms.map((term) => ({ id: term.id, hit: term.hit })),
        ...(request.intentId ? { intentId: request.intentId } : {}),
        stepId: request.stepId,
        ...(creation && request.creation ? { creation: request.creation } : {}),
        ...(request.annotation ? {
          annotation: { frameId: request.annotation.frameId, marks: request.annotation.marks },
        } : {}),
      });
      const image = originalShotOf(saved);
      if (creation) {
        if (finalRender && saved.passed && !isGraduationWork(saved)) {
          throw new Error("成图或创作文件未保存完整，请回到这份静物重新渲染并提交。");
        }
        return {
          homework: saved,
          homeworkId: saved.homeworkId,
          checkedAt: saved.savedAt,
          score: {
            score: saved.score, stars: saved.stars, passed: saved.passed,
            terms: (saved.terms ?? []).map((term) => ({
              ...enrichedTerms.find((item) => item.id === term.id), ...term,
            })),
          },
          layerNames: layerNames(snapshot),
          image: { state: image.state, ...(image.url ? { url: image.url } : {}) },
        };
      }
      return {
        homework: saved,
        homeworkId: saved.homeworkId,
        checkedAt: saved.savedAt,
        score,
        ...(request.lessonId.startsWith("space-") ? { layerNames: layerNames(snapshot) } : {}),
        ...(saved.annotation ? { annotation: saved.annotation } : {}),
        image: {
          state: image.state,
          ...(image.url ? { url: image.url } : {}),
        },
      };
    },
  };
}
