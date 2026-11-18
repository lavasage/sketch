import { bestSavedShadowStars, classroomStatus } from "../blender-classroom-live";
import { furthestStage } from "./course-data";

/** 连接器未就绪时全部返回空账本，页面按「未掌握」的淡线轮廓渲染。 */

export type LedgerEntry = {
  capabilityId: string;
  status: string;
  achievedAttempts?: number;
};

/** 一次「检查」回传的画面。与回执 commandId 绑定，用于「比」页前后对照。 */
export type FrameView = {
  commandId: string;
  url: string;
  width: number;
  height: number;
  bytes: number;
  captureMs: number;
  capturedAt: string;
};

export type Progress = {
  completedUnits: string[];
  ledger: LedgerEntry[];
  stageIndex: number;
  stageId: string | null;
  frames: FrameView[];
};

const localApi = "/local-blender/v1";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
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
  status: Awaited<ReturnType<typeof classroomStatus>>,
): Promise<FrameView[]> {
  try {
    const attemptId = status.attempt?.attemptId;
    if (!attemptId) return [];
    const response = await fetch(`${localApi}/attempts/${encodeURIComponent(attemptId)}/frames`, {
      signal: AbortSignal.timeout(2500),
      cache: "no-store",
    });
    if (!response.ok) return [];
    const body: unknown = await response.json();
    if (!isRecord(body) || !Array.isArray(body["frames"])) return [];
    return body["frames"].filter(isRecord).flatMap((frame): FrameView[] => {
      const commandId = frame["commandId"];
      const url = frame["url"];
      if (typeof commandId !== "string" || typeof url !== "string") return [];
      return [
        {
          commandId,
          url,
          width: typeof frame["width"] === "number" ? frame["width"] : 0,
          height: typeof frame["height"] === "number" ? frame["height"] : 0,
          bytes: typeof frame["bytes"] === "number" ? frame["bytes"] : 0,
          captureMs: typeof frame["captureMs"] === "number" ? frame["captureMs"] : 0,
          capturedAt: typeof frame["capturedAt"] === "string" ? frame["capturedAt"] : "",
        },
      ];
    });
  } catch {
    return [];
  }
}

export async function loadProgress(): Promise<Progress> {
  // 先做一次连接探测；连接器不在时不再发出后续请求，避免控制台反复报错。
  const status = await classroomStatus().catch(() => undefined);
  if (!status) {
    return { completedUnits: [], ledger: [], stageIndex: -1, stageId: null, frames: [] };
  }
  const [ledger, frames, shadowStars] = await Promise.all([
    loadLedger(),
    loadMyFrames(status),
    bestSavedShadowStars().catch(() => 0),
  ]);
  const completedUnits = shadowStars > 0 ? ["light"] : [];
  const stage = furthestStage(completedUnits);
  return {
    completedUnits,
    ledger,
    stageIndex: stage.index,
    stageId: stage.stage?.id ?? null,
    frames,
  };
}

export function skillStatus(ledger: readonly LedgerEntry[], id: string) {
  return ledger.find((entry) => entry.capabilityId === id)?.status ?? "unseen";
}
