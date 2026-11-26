import { listHomework, requestLocal } from "../blender-classroom-live";
import type { HomeworkImageState } from "../homework-image";
import { furthestStage, openDoLevels, openLessonIds, units } from "./course-data";

/** 连接器未就绪时全部返回空账本，页面按「未掌握」的淡线轮廓渲染。 */

export type LedgerEntry = {
  capabilityId: string;
  status: string;
  achievedAttempts?: number;
};

/** 一次「检查」回传的画面。每张图独立分配 frameId 并绑定 lessonId，严禁跨关卡串图。 */
export type FrameView = {
  frameId?: string;
  lessonId?: string;
  commandId: string;
  url: string;
  width: number;
  height: number;
  bytes: number;
  captureMs: number;
  capturedAt: string;
  /** P0-51 异步渲染：渲染中／预览回退／正式图；老连接器与旧检查图没有这个字段。 */
  imageState?: HomeworkImageState;
  /** 0.2.28：按下检查那一刻的实机原图；`available: false` 时没有这一项。 */
  frameUrl?: string;
  available?: boolean;
  /** 0.2.28：`viewport_area`／`viewport_window_crop`。 */
  source?: string;
  /** 0.2.28：`ok`／`fallback`／`unavailable`。 */
  status?: string;
};

export type Progress = {
  unavailable?: boolean;
  completedUnits: string[];
  ledger: LedgerEntry[];
  stageIndex: number;
  stageId: string | null;
  frames: FrameView[];
  attemptId?: string;
  /** 本次进度绑定的练习所属关卡 ID，用于防止跨单元串图。 */
  attemptLessonId?: string;
  /** 已过关的关卡 id（来自读课程清单的 do.level），与「单元完成」分开。 */
  passedLessons: string[];
};

const localApi = "/local-blender/v1";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 只认协议里的四种状态；缺字段（老连接器）留空，页面按「有图就可用」处理。 */
function frameState(value: unknown): HomeworkImageState | undefined {
  return value === "ready" || value === "preview" || value === "rendering" || value === "missing"
    ? value
    : undefined;
}

async function loadLedger(): Promise<LedgerEntry[]> {
  try {
    const response = await fetch(`${localApi}/capabilities`, {
      signal: AbortSignal.timeout(2500),
      cache: "no-store",
    });
    if (!response.ok) return [];
    const body: unknown = await response.json();
    if (!isRecord(body) || !Array.isArray(body["capabilities"])) return [];
    return body["capabilities"].filter(isRecord).flatMap((entry) => {
      const id = entry["capabilityId"];
      const status = entry["status"];
      if (typeof id !== "string" || typeof status !== "string") return [];
      const achieved = entry["achievedAttempts"];
      return [
        {
          capabilityId: id,
          status,
          ...(typeof achieved === "number" ? { achievedAttempts: achieved } : {}),
        },
      ];
    });
  } catch {
    return [];
  }
}

async function loadMyFrames(
  attemptId: string | undefined,
  lessonId?: string,
): Promise<FrameView[]> {
  try {
    if (!attemptId) return [];
    const query = lessonId ? `?lessonId=${encodeURIComponent(lessonId)}` : "";
    const response = await fetch(
      `${localApi}/attempts/${encodeURIComponent(attemptId)}/frames${query}`,
      {
        signal: AbortSignal.timeout(2500),
        cache: "no-store",
      },
    );
    if (!response.ok) return [];
    const body: unknown = await response.json();
    if (!isRecord(body) || !Array.isArray(body["frames"])) return [];
    return body["frames"].filter(isRecord).flatMap((frame): FrameView[] => {
      const commandId = frame["commandId"];
      const url = frame["url"];
      if (typeof commandId !== "string" || typeof url !== "string") return [];
      const frameLessonId =
        typeof frame["lessonId"] === "string" && frame["lessonId"] ? frame["lessonId"] : undefined;
      if (lessonId && frameLessonId && frameLessonId !== lessonId) return [];
      const state = frameState(frame["imageState"]);
      return [
        {
          ...(typeof frame["frameId"] === "string" && frame["frameId"]
            ? { frameId: frame["frameId"] }
            : {}),
          ...(frameLessonId ? { lessonId: frameLessonId } : {}),
          commandId,
          url,
          width: typeof frame["width"] === "number" ? frame["width"] : 0,
          height: typeof frame["height"] === "number" ? frame["height"] : 0,
          bytes: typeof frame["bytes"] === "number" ? frame["bytes"] : 0,
          captureMs: typeof frame["captureMs"] === "number" ? frame["captureMs"] : 0,
          capturedAt: typeof frame["capturedAt"] === "string" ? frame["capturedAt"] : "",
          ...(state ? { imageState: state } : {}),
          ...(typeof frame["frameUrl"] === "string" && frame["frameUrl"]
            ? { frameUrl: frame["frameUrl"] }
            : {}),
          ...(typeof frame["available"] === "boolean" ? { available: frame["available"] } : {}),
          ...(typeof frame["source"] === "string" ? { source: frame["source"] } : {}),
          ...(typeof frame["status"] === "string" ? { status: frame["status"] } : {}),
        },
      ];
    });
  } catch {
    return [];
  }
}

/**
 * 画室与构图的「拍一张」画面不属于检查图列表（那是 read_scene 的图），
 * 按协议 6.3 从这一份练习的 views 逐条取回执里的 `result.frame.url`。
 */
async function loadCaptureFrames(attemptId: string | undefined): Promise<FrameView[]> {
  if (!attemptId) return [];
  try {
    const attempt = await requestLocal<{ views?: Array<{ commandId?: string }> }>(
      `/attempts/${encodeURIComponent(attemptId)}`,
    );
    const commandIds = (attempt.views ?? []).flatMap((view) =>
      view.commandId ? [view.commandId] : [],
    );
    const receipts = await Promise.all(
      commandIds.map((commandId) =>
        requestLocal<{
          result?: {
            frame?: {
              commandId?: string;
              url?: string;
              frameUrl?: string;
              available?: boolean;
              width?: number;
              height?: number;
              bytes?: number;
              captureMs?: number;
              capturedAt?: string;
              imageState?: string;
            };
          };
        }>(
          `/attempts/${encodeURIComponent(attemptId)}/commands/${encodeURIComponent(commandId)}`,
        ).catch(() => undefined),
      ),
    );
    return receipts.flatMap((receipt, index) => {
      const frame = receipt?.result?.frame;
      if (!frame?.url) return [];
      const state = frame.available === false ? "missing" : frameState(frame.imageState);
      return [
        {
          commandId: frame.commandId ?? commandIds[index] ?? "",
          url: frame.url,
          width: frame.width ?? 0,
          height: frame.height ?? 0,
          bytes: frame.bytes ?? 0,
          captureMs: frame.captureMs ?? 0,
          capturedAt: frame.capturedAt ?? "",
          ...(frame.frameUrl ? { frameUrl: frame.frameUrl } : {}),
          ...(frame.available === undefined ? {} : { available: frame.available }),
          ...(state ? { imageState: state } : {}),
        },
      ];
    });
  } catch {
    return [];
  }
}

/** A 期单元的已开放 do 关卡。完成口径只看这些关卡，未开放的不计入。 */
function aPhaseDoLessons(): Map<string, string[]> {
  const result = new Map<string, string[]>();
  for (const unit of units) {
    if (unit.phase !== "A") continue;
    result.set(unit.id, openDoLevels(unit));
  }
  return result;
}

/**
 * 纯函数：单元完成 = 该单元全部已开放的 do 关卡都过关；只过部分不算完成。
 * 未开放的关卡不在名单里，不影响完成。
 */
export function completedUnitIds(passed: ReadonlySet<string>): string[] {
  return [...aPhaseDoLessons().entries()]
    .filter(([, levels]) => levels.length > 0 && levels.every((id) => passed.has(id)))
    .map(([id]) => id);
}

/**
 * 已过关的关卡（只查已开放名单）。口径与「我的作业」一致：该关有一份 passed 的作业即过关；
 * 明暗第一关另外认可过关提交（/submissions，仅接入的关卡可查）。
 * 查询失败的关卡按未过关算，不在前端臆造成绩。
 */
async function loadPassedLessons(): Promise<{ passedLessons: string[]; unavailable: boolean }> {
  const checks = await Promise.all(
    openLessonIds.map(async (lessonId) => {
      const homework = await listHomework(lessonId, { strict: true }).catch(() => undefined);
      if (homework?.some((entry) => entry.passed)) return lessonId;
      if (lessonId === "light-01-shadow-tile") {
        try {
          const body = await requestLocal<{ submissions: unknown[] }>(
            `/submissions?lessonId=${encodeURIComponent(lessonId)}`,
          );
          if (Array.isArray(body?.submissions) && body.submissions.length > 0) return lessonId;
        } catch {
          // 查不到就按未过关。
        }
      }
      return homework ? null : undefined;
    }),
  );
  return {
    passedLessons: checks.filter((id): id is string => typeof id === "string"),
    unavailable: checks.includes(undefined),
  };
}

export async function loadProgress(
  lessonId?: string,
  frameSource: "views" | "checks" = "checks",
): Promise<Progress> {
  // 先做一次连接探测；连接器不在时不再发出后续请求，避免控制台反复报错。
  // 带 lessonId 时读该关卡槽位的当前练习，「比」页才看得到这一关自己的画面。
  let status: { attempt?: { attemptId?: string; lessonId?: string } | null } | undefined;
  try {
    await requestLocal("/browser/session", {});
    status = await requestLocal<{ attempt?: { attemptId?: string; lessonId?: string } | null }>(
      lessonId ? `/status?lessonId=${encodeURIComponent(lessonId)}` : "/status",
    );
  } catch {
    status = undefined;
  }
  if (!status) {
    return {
      unavailable: true,
      completedUnits: [],
      ledger: [],
      stageIndex: -1,
      stageId: null,
      frames: [],
      passedLessons: [],
    };
  }
  const attemptId = status.attempt?.attemptId;
  const attemptLessonId = status.attempt?.lessonId;
  // 显式指定 lessonId 时，如果连接器返回的 attempt 属于其它关卡（例如老连接器回退默认槽），绝不串图。
  const lessonMismatch = Boolean(lessonId && attemptLessonId && attemptLessonId !== lessonId);
  const [ledger, frames, { passedLessons, unavailable }] = await Promise.all([
    loadLedger(),
    lessonMismatch
      ? Promise.resolve([])
      : lessonId && frameSource === "views"
        ? loadCaptureFrames(attemptId)
        : loadMyFrames(attemptId, lessonId),
    loadPassedLessons(),
  ]);
  const completedUnits = completedUnitIds(new Set(passedLessons));
  const stage = furthestStage(completedUnits);
  return {
    ...(unavailable ? { unavailable: true } : {}),
    completedUnits,
    ledger,
    stageIndex: stage.index,
    stageId: stage.stage?.id ?? null,
    frames,
    ...(attemptId && !lessonMismatch ? { attemptId } : {}),
    ...(attemptLessonId && !lessonMismatch ? { attemptLessonId } : {}),
    passedLessons,
  };
}

export function skillStatus(ledger: readonly LedgerEntry[], id: string) {
  return ledger.find((entry) => entry.capabilityId === id)?.status ?? "unseen";
}
