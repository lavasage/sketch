/**
 * 练习后端的两种实现：
 * - `createMockBackend`：蓝图页用，按 `ExercisePlan` 造样例结果，不连 Blender；
 * - `createLiveBackend`：真机。已有协议能直接对上的方法在这里实现；其余标「待接入」，
 *   由开发按 `BackendCapability` 逐项补齐后把能力加进 `LIVE_CAPABILITIES`。
 */
import { archiveHomework, listHomework, requestLocal } from "../blender-classroom-live";
import { scoreLevel } from "../course/score-reference.js";
import { imageStateOf, imageUrlOf } from "../homework-image";
import batch3 from "../../../../docs/design/levels/batch3.levels.json";
import batch4 from "../../../../docs/design/levels/batch4.levels.json";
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

async function waitForCommand(
  attemptId: string,
  commandId: string,
): Promise<{ snapshot?: unknown }> {
  const deadline = Date.now() + 20_000;
  let receipt = await requestLocal<{
    state: string;
    error?: { message?: string };
    result?: { snapshot?: unknown };
  }>(`/attempts/${encodeURIComponent(attemptId)}/commands/${encodeURIComponent(commandId)}`);
  while (receipt.state === "queued" || receipt.state === "running") {
    if (Date.now() >= deadline) throw new Error("仍在等待 Blender。请查看 Blender 窗口后重试。");
    await wait(400);
    receipt = await requestLocal(
      `/attempts/${encodeURIComponent(attemptId)}/commands/${encodeURIComponent(commandId)}`,
    );
  }
  if (receipt.state !== "succeeded") throw new Error(receipt.error?.message ?? "Blender 执行失败。");
  return receipt.result ?? {};
}

async function waitForSnapshot(attemptId: string, commandId: string): Promise<unknown> {
  const result = await waitForCommand(attemptId, commandId);
  if (!result.snapshot) throw new Error("回执里没有场景快照。");
  return result.snapshot;
}

// ---------- 真机后端 ----------

class PendingCapability extends Error {
  constructor(what: string) {
    super(`这一项还在接入中：${what}。请先用已开放的练习。`);
  }
}

type ScorableLevel = {
  id: string;
  scene?: { groundPlaneZ?: number; objects?: Record<string, unknown> };
  steps?: Array<{ id: string }>;
};

function lessonLevel(lessonId: string): ScorableLevel | undefined {
  const levels = [...batch3.levels, ...batch4.levels] as ScorableLevel[];
  const found = levels.find((item) => item.id === lessonId);
  if (!found) return undefined;
  return found.scene ? found : { ...found, scene: { groundPlaneZ: 0, objects: {} } };
}

/**
 * 真机后端。打开练习、读场景、按第三批和第四批关卡判分、归档作业、保存作答。
 */
export function createLiveBackend(): ExerciseBackend {
  const lessons = new Map<string, string>();
  return {
    mode: "live",
    capabilities: LIVE_CAPABILITIES,
    async open(lessonId: string): Promise<AttemptRef> {
      await requestLocal("/browser/session", {});
      const attempt = await requestLocal<{
        attemptId: string;
        practiceSource?: string;
        source?: string;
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
      await waitForCommand(attempt.attemptId, commandId);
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
    async check(request: CheckRequest): Promise<CheckResult> {
      const commandId = crypto.randomUUID();
      await requestLocal(`/attempts/${encodeURIComponent(request.attemptId)}/commands`, {
        type: "read_scene",
        commandId,
        lessonId: request.lessonId,
        ...(request.intentId ? { intentId: request.intentId } : {}),
        ...(request.stepId ? { stepId: request.stepId } : {}),
      });
      const snapshot = await waitForSnapshot(request.attemptId, commandId);
      const level = lessonLevel(request.lessonId);
      if (!level) throw new Error("这一关还没有判分配置。");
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
        await archiveHomework(request.attemptId, {
          homeworkId: commandId,
          commandId,
          lessonId: request.lessonId,
          score: recognition.selected ? 1 : 0,
          stars: 0,
          passed: false,
          terms: [{ id: "names", hit: recognition.selected ? 1 : 0 }],
          stepId: "select",
        }).catch(() => undefined);
        return {
          homeworkId: commandId,
          checkedAt: new Date().toISOString(),
          score,
          names: recognition.names,
          recognition,
          image: { state: "rendering" },
        };
      }
      const stepId =
        request.stepId && level.steps?.some((step) => step.id === request.stepId)
          ? request.stepId
          : undefined;
      const score = scoreLevel(level, snapshot, {
        ...(request.intentId ? { intentId: request.intentId } : {}),
        ...(stepId ? { stepId } : {}),
      });
      lessons.set(commandId, request.lessonId);
      // REQ-012：归档保留页面请求的 stepId，即使关卡配置还没把该步登记进 steps；
      // 这样同一关卡的先后步骤各自留一张实机画面，不会互相顶替。
      const archiveStepId = request.side === "before" ? "before" : request.stepId;
      const plan = findPlan(request.lessonId);
      const marksRequired = plan?.kind === "annotate" && (plan.marks?.length ?? 0) > 0;
      const marksBlocked = marksRequired && request.marksReady !== true;
      const passed = request.side === "before" ? false : score.passed && !marksBlocked;
      const reported = marksBlocked ? { ...score, passed: false } : score;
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
      }).catch(() => undefined);
      return {
        homeworkId: commandId,
        checkedAt: new Date().toISOString(),
        score: reported,
        readings: sceneReadings(snapshot),
        image: {
          state: saved ? "rendering" : "missing",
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
