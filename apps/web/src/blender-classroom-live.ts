import type {
  AttemptView,
  BrowserCommandType,
  Snapshot,
  StatusView,
  WorldTransform,
} from "../../../services/local-connector/src/protocol";
import catalog from "./light-unit.levels.json";
import { resolveLevel, scoreLevel } from "./light-scoring.mjs";

const api = "/local-blender/v1";
const level = resolveLevel(catalog, catalog.levels[0]!);

const recovery: Record<string, string> = {
  attempt_not_connected: "请重新打开这份练习，再检查。",
  different_project: "Blender 当前打开的是另一份工程。请切回课堂练习，或点击「打开练习」。",
  edit_in_progress: "请在 Blender 中按 Enter 完成移动，或按 Esc 取消，再检查。",
  unsaved_changes: "当前 Blender 工程有未保存的改动。请先在 Blender 里处理，再打开课堂练习。",
  execution_unknown: "这次操作未获 Blender 确认。请查看 Blender 窗口，再重试。",
};

export async function requestLocal<T>(path: string, body?: Record<string, unknown>): Promise<T> {
  const response = await fetch(api + path, {
    ...(body === undefined
      ? {}
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
    signal: AbortSignal.timeout(6000),
  });
  if (!response.headers.get("content-type")?.includes("application/json")) {
    throw new Error("请先启动本机课堂连接器。");
  }
  const data = await response.json();
  if (!response.ok) throw commandError(data?.error);
  return data as T;
}

function commandError(error?: { code?: string; message?: string }) {
  return new Error(
    (error?.code && recovery[error.code]) || error?.message || "课堂连接未就绪，请重新检测。",
  );
}

export async function classroomStatus() {
  await requestLocal("/browser/session", {});
  return requestLocal<StatusView>("/status");
}

export function createShadowAttempt(restartFromAttemptId?: string) {
  return requestLocal<AttemptView>("/attempts", {
    requestId: crypto.randomUUID(),
    templateId: "light",
    ...(restartFromAttemptId === undefined ? {} : { restartFromAttemptId }),
  });
}

/** 评分后回填本次尝试的过关结果，供 v0.2 能力账本判定「掌握」。缺图或落盘失败不影响判分。 */
export async function submitOutcome(
  attemptId: string,
  outcome: { achieved: boolean; score?: number },
) {
  return requestLocal<{ outcome?: { achieved: boolean; score: number | null } }>(
    `/attempts/${encodeURIComponent(attemptId)}/outcome`,
    outcome,
  );
}

/** P0-37 作业记录：一次评分一条，画面由连接器从同一次检查的回执复制留存。 */
export type HomeworkEntry = {
  homeworkId: string;
  attemptId: string;
  lessonId: string;
  commandId: string;
  score: number;
  stars: number;
  passed: boolean;
  savedAt: string;
  imageState: "ready" | "missing";
  image: { url: string; width: number; height: number; bytes: number } | null;
};

export function archiveHomework(
  attemptId: string,
  entry: {
    homeworkId: string;
    commandId: string;
    lessonId: string;
    score: number;
    stars: number;
    passed: boolean;
  },
) {
  return requestLocal<HomeworkEntry>(`/attempts/${encodeURIComponent(attemptId)}/homework`, entry);
}

/**
 * P0-38 按关卡列作业：GET /homework?lessonId=… 跨同一关卡的多次练习汇总，
 * 学生重开练习后旧作业仍在列表里（§7）。老连接器没有这个接口时按空列表降级。
 */
export async function listHomework(lessonId: string): Promise<HomeworkEntry[]> {
  try {
    const body = await requestLocal<{ homework?: HomeworkEntry[] }>(
      `/homework?lessonId=${encodeURIComponent(lessonId)}`,
    );
    // 连接器或代理回的是未校验 JSON：只收带 homeworkId 的条目，坏数据不往列表里塞。
    return Array.isArray(body?.homework)
      ? body.homework.filter(
          (entry): entry is HomeworkEntry => Boolean(entry) && typeof entry.homeworkId === "string",
        )
      : [];
  } catch {
    // 老连接器没有这个接口（404）：按「还没有作业」处理，不影响评分。
    return [];
  }
}

type Receipt = {
  state: "queued" | "running" | "failed" | "succeeded";
  error?: { code: string; message: string };
  result?: { snapshot?: Snapshot; submissionId?: string };
};

export async function runClassroomCommand(
  attemptId: string,
  input: BrowserCommandType | { explanation: string },
) {
  const commandId = crypto.randomUUID();
  const root = `/attempts/${encodeURIComponent(attemptId)}`;
  const save = typeof input !== "string";
  const body = typeof input === "string" ? { type: input, commandId } : { ...input, commandId };
  let receipt = await requestLocal<Receipt>(`${root}/${save ? "submissions" : "commands"}`, body);
  const deadline = Date.now() + 45_000;
  while (receipt.state === "queued" || receipt.state === "running") {
    if (Date.now() >= deadline)
      throw new Error("仍在等待 Blender。请查看 Blender 窗口后重新检测。");
    await new Promise<void>((resolve) => window.setTimeout(resolve, 400));
    receipt = await requestLocal<Receipt>(`${root}/commands/${commandId}`);
  }
  if (receipt.state !== "succeeded") throw commandError(receipt.error);
  // 带上本次指令 ID：网页据此把「比」页的画面与这一次检查回执对齐。
  return { ...(receipt.result ?? {}), commandId };
}

function preservedTransform(before: WorldTransform, after: WorldTransform) {
  const equal = (a: number[], b: number[]) =>
    a.every((value, index) => Math.abs(value - (b[index] ?? Infinity)) <= 0.0001);
  return (
    equal(before.location, after.location) &&
    equal(before.scale, after.scale) &&
    (equal(before.rotationQuaternion, after.rotationQuaternion) ||
      equal(
        before.rotationQuaternion,
        after.rotationQuaternion.map((value) => -value),
      ))
  );
}

export function gradeShadow(initial: Snapshot | null, actual: Snapshot | undefined) {
  if (
    !initial ||
    !actual ||
    actual.attemptId !== initial.attemptId ||
    actual.sessionId !== initial.sessionId ||
    actual.templateId !== initial.templateId ||
    actual.templateVersion !== initial.templateVersion
  ) {
    throw new Error("场景读数与这份练习不一致。请重新打开练习后再检查。");
  }
  if (initial.templateId !== "light") throw new Error("这份场景不是影子进格练习。");
  for (const role of ["camera-main", "shape-cube", "shape-sphere"] as const) {
    if (!preservedTransform(initial.objects[role], actual.objects[role])) {
      throw new Error("机位或参考形体发生了变化。请在 Blender 撤销这些改动，再检查。");
    }
  }
  return scoreLevel(level, actual);
}

export type ShadowGrade = ReturnType<typeof gradeShadow>;

export async function loadShadowSubmission(submissionId: string) {
  const saved = await requestLocal<{ initialSnapshot: Snapshot; finalSnapshot: Snapshot }>(
    `/submissions/${encodeURIComponent(submissionId)}`,
  );
  return { grade: gradeShadow(saved.initialSnapshot, saved.finalSnapshot), submissionId };
}

export async function bestSavedShadowStars() {
  const history = await requestLocal<{
    submissions: Array<{
      initialSnapshot: Snapshot;
      finalSnapshot: Snapshot;
    }>;
  }>("/submissions?lessonId=light-01-shadow-tile");
  return history.submissions.reduce((best, saved) => {
    try {
      return Math.max(best, gradeShadow(saved.initialSnapshot, saved.finalSnapshot).stars);
    } catch {
      return best;
    }
  }, 0);
}
