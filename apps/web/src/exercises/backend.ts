/**
 * 练习后端的两种实现：
 * - `createMockBackend`：蓝图页用，按 `ExercisePlan` 造样例结果，不连 Blender；
 * - `createLiveBackend`：真机。已有协议能直接对上的方法在这里实现；其余标「待接入」，
 *   由开发按 `BackendCapability` 逐项补齐后把能力加进 `LIVE_CAPABILITIES`。
 */
import { archiveHomework, listHomework, requestLocal } from "../blender-classroom-live";
import { receiptError } from "../connection-diagnosis";
import { checkSetup, resolveLevel, scoreLevel } from "../course/score-reference.js";
import { imageStateOf, imageUrlOf, originalShotOf } from "../homework-image";
import batch3 from "../../../../docs/design/levels/batch3.levels.json";
import batch4 from "../../../../docs/design/levels/batch4.levels.json";
import lightUnit from "../../../../docs/design/levels/light-unit.levels.json";
import modeling from "../../../../docs/design/levels/modeling.levels.json";
import studioFrame from "../../../../docs/design/levels/studio-frame.levels.json";
import { isGraduationWork } from "./creation";
import { asPracticeSource } from "./practice-source";
import { recognizeSelection, sceneReadings } from "./scene-names";
import type {
  AnswerPayload,
  AttemptRef,
  BackendCapability,
  CheckRequest,
  CheckResult,
  ExerciseBackend,
  ExerciseImage,
  RestoredExercise,
  StepCapture,
  StepCaptureRequest,
} from "./contracts";
import { findPlan, type ExercisePlan } from "./plan";

/**
 * 真机后端目前已具备的新能力。开发接入一项就加一项，练习页的「待接入」会随之消失。
 * 棱、灯光、材质、景深、基本体个数都从 read_scene 快照判分；
 * 图上标记存在本机；前后两张对照图由同一次练习的两次检查留在页面上。
 */
export const LIVE_CAPABILITIES: ReadonlySet<BackendCapability> = new Set<BackendCapability>([
  "snapshot.edges",
  "snapshot.lights",
  "snapshot.materials",
  "snapshot.dof",
  "snapshot.primitives",
  "answer.marks",
  "image.pairs",
]);

/** 这一页在真机上还缺哪些能力。 */
export function missingCapabilities(plan: ExercisePlan): BackendCapability[] {
  return plan.needs.filter((need) => !LIVE_CAPABILITIES.has(need));
}

export const capabilityLabels: Record<BackendCapability, string> = {
  "snapshot.edges": "快照给出立方体的棱",
  "snapshot.lights": "快照给出灯光种类、强度、颜色、大小",
  "snapshot.materials": "快照给出材质参数",
  "snapshot.dof": "快照给出相机景深",
  "snapshot.primitives": "快照给出台面基本体的个数与类型",
  "command.applyLightPreset": "新指令：套用真实光源预设",
  "command.duplicateObject": "新指令：为对照复制物体",
  "ledger.selection": "能力账本记录点选与视图切换",
  "answer.marks": "作答接口保存图上标记",
  "image.pairs": "作业接口返回同一轮的前后两张图",
};

// ---------- 样例后端 ----------

const sampleAdvice: Record<string, { low: string; high: string }> = {
  face: { low: "正面还没有转正：再转一点，让正面和相机平行。", high: "转过头了：往回转一点。" },
  pitch: { low: "相机还太平：把相机再抬高或压低一些。", high: "俯仰太大，方盒快出画了：收一点。" },
  ratio: {
    low: "主辅光差得不够：把辅光调暗一点。",
    high: "差得太多，暗部全黑了：把辅光调亮一点。",
  },
  overlap: { low: "两件还分得太开：把前景往中景挪一点。", high: "挡得太多：把前景往旁边挪一点。" },
};

const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

export function createMockBackend(): ExerciseBackend {
  const rendering = new Map<string, ExerciseImage>();
  let counter = 0;
  return {
    mode: "mock",
    capabilities: new Set<BackendCapability>(Object.keys(capabilityLabels) as BackendCapability[]),
    async open(lessonId: string): Promise<AttemptRef> {
      await wait(300);
      return { attemptId: `mock-${lessonId}`, lessonId, source: "preset" };
    },
    async check(request: CheckRequest): Promise<CheckResult> {
      await wait(500);
      const plan = findPlan(request.lessonId);
      counter += 1;
      const homeworkId = `mock-hw-${counter}`;
      const terms = (plan?.terms ?? []).map((term, index) => {
        const hit = index === 0 ? 1 : 0.4;
        const advice = sampleAdvice[term.id];
        return {
          id: term.id,
          label: term.label,
          hit,
          ...(hit < 1 && advice ? { advice: advice.low } : {}),
        };
      });
      const score = terms.length
        ? terms.reduce((sum, term) => sum + term.hit, 0) / terms.length
        : 1;
      const marksBlocked =
        plan?.kind === "annotate" && (plan.marks?.length ?? 0) > 0 && request.marksReady !== true;
      const finalImage: ExerciseImage = {
        state: "ready",
        url: plan?.sample ?? "",
      };
      rendering.set(homeworkId, finalImage);
      return {
        homeworkId,
        checkedAt: new Date().toISOString(),
        score: {
          score,
          passed: score >= 0.75 && !marksBlocked,
          stars: !marksBlocked && score >= 0.98 ? 3 : !marksBlocked && score >= 0.75 ? 1 : 0,
          terms,
        },
        image: { state: "rendering" },
        ...(plan?.imageOnly ? { imageOnly: plan.imageOnly } : {}),
      };
    },
    async refreshImage(homeworkId: string): Promise<ExerciseImage> {
      await wait(1200);
      return rendering.get(homeworkId) ?? { state: "missing" };
    },
    async capture(attemptId: string) {
      await wait(400);
      const plan = findPlan(attemptId.replace(/^mock-/, ""));
      return { captured: 1, image: { state: "ready" as const, url: plan?.sample ?? "" } };
    },
    async saveAnswer() {
      await wait(200);
    },
    async applyLightPreset() {
      await wait(400);
    },
  };
}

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

type CommandResult = { snapshot?: unknown; frame?: CommandFrame };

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

class PendingCapability extends Error {
  constructor(what: string) {
    super(`这一项还在接入中：${what}。请先用已开放的练习。`);
  }
}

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
      return `当前粗糙度 ${num !== undefined ? num.toFixed(2) : "未达标"}，提交需要 ≥ ${spec.min ?? 0.6}（请设为 0.75 后检查）`;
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
  const lessons = new Map<string, string>();
  const initialSnapshots = new Map<string, unknown>();
  return {
    mode: "live",
    capabilities: LIVE_CAPABILITIES,
    async open(lessonId: string): Promise<AttemptRef> {
      await requestLocal("/browser/session", {});
      const attempt = await requestLocal<{
        attemptId: string;
        practiceSource?: string;
        source?: string;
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
      const practiceSource = asPracticeSource(attempt.practiceSource);
      const fromStudent =
        practiceSource === "composition" ||
        practiceSource === "previous-lesson" ||
        attempt.source === "student-work";
      return {
        attemptId: attempt.attemptId,
        lessonId,
        source: fromStudent ? "student-work" : "preset",
        ...(practiceSource ? { practiceSource } : {}),
      };
    },
    async restore(lessonId: string): Promise<RestoredExercise | undefined> {
      try {
        await requestLocal("/browser/session", {});
      } catch {
        return undefined;
      }
      const [status, list] = await Promise.all([
        requestLocal<{
          attempt?: {
            attemptId: string;
            lessonId?: string;
            state?: string;
            practiceSource?: string;
          } | null;
        }>(`/status?lessonId=${encodeURIComponent(lessonId)}`).catch(() => undefined),
        listHomework(lessonId).catch(() => []),
      ]);
      const foundAttempt = status?.attempt;
      const practiceSource = asPracticeSource(foundAttempt?.practiceSource);
      const attempt: AttemptRef | undefined =
        foundAttempt &&
        (foundAttempt.state === "connected" || foundAttempt.state === "opening")
          ? {
              attemptId: foundAttempt.attemptId,
              lessonId,
              source:
                practiceSource === "composition" || practiceSource === "previous-lesson"
                  ? "student-work"
                  : "preset",
              ...(practiceSource ? { practiceSource } : {}),
            }
          : undefined;
      const latest = list[0];
      if (latest) lessons.set(latest.homeworkId, lessonId);
      const toImage = (entry: (typeof list)[number] | undefined): ExerciseImage | undefined => {
        if (!entry) return undefined;
        const state = imageStateOf(entry);
        const url = imageUrlOf(entry);
        return { state, ...(url ? { url } : {}) };
      };
      const beforeEntry = list.find((entry) => entry.stepId === "before");
      const afterEntry = list.find((entry) => entry.stepId !== "before");
      const beforeImg = toImage(beforeEntry);
      const afterImg = toImage(afterEntry);
      const pair =
        beforeImg || afterImg
          ? {
              ...(beforeImg ? { before: beforeImg } : {}),
              ...(afterImg ? { after: afterImg } : {}),
            }
          : undefined;
      const result: CheckResult | undefined = latest
        ? {
            homeworkId: latest.homeworkId,
            checkedAt: latest.savedAt,
            score: {
              score: latest.score,
              passed: latest.passed,
              stars: latest.stars,
              terms: (latest.terms ?? []).map((term) => ({ id: term.id, hit: term.hit })),
            },
            image: toImage(latest) ?? { state: "missing" },
          }
        : undefined;
      if (!attempt && !result) return undefined;
      return {
        ...(attempt ? { attempt } : {}),
        ...(result ? { result } : {}),
        ...(pair ? { pair } : {}),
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
      const { snapshot, frame } = await waitForCommand(request.attemptId, commandId, finalRender ? 300_000 : 20_000);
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
        lessons.set(commandId, request.lessonId);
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
        const url = imageUrlOf(saved);
        return {
          homeworkId: commandId,
          checkedAt: new Date().toISOString(),
          score,
          names: recognition.names,
          recognition,
          image: { state: imageStateOf(saved), ...(url ? { url } : {}) },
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
                  ? failed.slice(0, 3).map((item) => ({
                      id: `${item.role}-${item.field}${item.axis ? `-${item.axis}` : ""}`,
                      label: `${item.role === "subject-sphere" ? "球体" : "立方体"}${item.field === "dimensions" ? "尺寸" : "位置"}${item.axis ? ` ${item.axis.toUpperCase()}` : ""}`,
                      hit: 0,
                      advice: `当前 ${item.value ?? "缺失"}，目标 ${item.target ?? "按上方数值填写"}`,
                    }))
                  : [{ id: "setup", label: "静物尺寸与位置", hit: 1 }],
            };
          })()
        : scoreLevel(effectiveLevel, snapshot, {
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
      lessons.set(commandId, request.lessonId);
      // REQ-012：归档保留页面请求的 stepId，即使关卡配置还没把该步登记进 steps；
      // 这样同一关卡的先后步骤各自留一张实机画面，不会互相顶替。
      const archiveStepId = request.side === "before" ? "before" : request.stepId;
      const plan = findPlan(request.lessonId);
      // 只有真正的标注步（如 mark-planes 或 space-04-mark-layers）才要求先标满且不重叠；移动主光取图步（move-light）不被标注锁挡住。
      const isAnnotateStep =
        plan?.kind === "annotate" &&
        (plan.marks?.length ?? 0) > 0 &&
        (!request.stepId || request.stepId === "mark-planes" || request.stepId === request.lessonId);
      const marksBlocked = isAnnotateStep && !request.annotation && (request.stepId || request.marksReady !== true);
      if (marksBlocked && request.stepId) throw new Error("请在当前画面上标完对应位置，再点检查。");
      const passed = request.side === "before" ? false : score.passed && !marksBlocked;
      const markNames = plan?.marks?.map((m) => m.label).join("、") || "指定位置";
      const reported = marksBlocked
        ? {
            ...score,
            passed: false,
            terms: [
              ...score.terms,
              {
                id: "marks",
                label: "图上标注",
                hit: 0,
                advice: `请先在右侧实机画面上分别点出「${markNames}」（不要叠在同一个点），再点检查`,
              },
            ],
          }
        : score;
      const saved = await archiveHomework(request.attemptId, {
        homeworkId: commandId,
        commandId,
        lessonId: request.lessonId,
        score: score.score,
        stars: passed ? score.stars : 0,
        passed,
        terms: score.terms.map((term) => ({ id: term.id, hit: term.hit })),
        ...(request.intentId ? { intentId: request.intentId } : {}),
        ...(archiveStepId ? { stepId: archiveStepId } : {}),
        ...(creation && request.creation ? { creation: request.creation } : {}),
        ...(request.annotation ? {
          annotation: { frameId: request.annotation.frameId, marks: request.annotation.marks },
        } : {}),
      });
      if (creation) {
        if (finalRender && saved.passed && !isGraduationWork(saved)) {
          throw new Error("成图或创作文件未保存完整，请回到这份静物重新渲染并提交。");
        }
        const image = originalShotOf(saved);
        return {
          homeworkId: saved.homeworkId,
          checkedAt: saved.savedAt,
          score: {
            score: saved.score, stars: saved.stars, passed: saved.passed,
            terms: (saved.terms ?? []).map((term) => ({
              ...enrichedTerms.find((item) => item.id === term.id), ...term,
            })),
          },
          image: { state: image.state, ...(image.url ? { url: image.url } : {}) },
        };
      }
      const savedState = imageStateOf(saved);
      const savedUrl = savedState !== "missing" ? imageUrlOf(saved) : undefined;
      return {
        homeworkId: commandId,
        checkedAt: new Date().toISOString(),
        score: reported,
        readings: sceneReadings(snapshot),
        ...(saved.annotation ? { annotation: saved.annotation } : {}),
        image: {
          state: savedState,
          ...(savedUrl ? { url: savedUrl } : {}),
        },
      };
    },
    async refreshImage(homeworkId: string): Promise<ExerciseImage> {
      const lessonId = lessons.get(homeworkId);
      if (!lessonId) return { state: "missing" };
      const list = await listHomework(lessonId).catch(() => []);
      const found = list.find(
        (entry) => entry.homeworkId === homeworkId || entry.commandId === homeworkId,
      );
      const state = imageStateOf(found);
      const url = imageUrlOf(found);
      return {
        state,
        ...(url ? { url } : {}),
      };
    },
    async saveAnswer(questionId: string, payload: AnswerPayload) {
      if (payload.kind === "marks") {
        try {
          window.localStorage.setItem(`sketch.marks.${questionId}`, JSON.stringify(payload));
        } catch {
          // 写不进本机时，这一次的标记仍留在页面上。
        }
        return;
      }
      await requestLocal("/answers", { questionId, ...payload });
    },
  };
}
