import { bestSavedShadowStars, classroomStatus } from "../blender-classroom-live";
import { furthestStage } from "./course-data";

/** 连接器未就绪时全部返回空账本，页面按「未掌握」的淡线轮廓渲染。 */

export type LedgerEntry = {
  capabilityId: string;
  status: string;
  achievedAttempts?: number;
};

export type Progress = {
  completedUnits: string[];
  ledger: LedgerEntry[];
  stageIndex: number;
  stageId: string | null;
  frameUrl: string | null;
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

async function loadMyFrame(
  status: Awaited<ReturnType<typeof classroomStatus>>,
): Promise<string | null> {
  try {
    const attemptId = status.attempt?.attemptId;
    if (!attemptId) return null;
    const response = await fetch(`${localApi}/attempts/${encodeURIComponent(attemptId)}/frames`, {
      signal: AbortSignal.timeout(2500),
      cache: "no-store",
    });
    if (!response.ok) return null;
    const body: unknown = await response.json();
    if (!isRecord(body) || !Array.isArray(body["frames"])) return null;
    const first = body["frames"].find(isRecord);
    return typeof first?.["url"] === "string" ? first["url"] : null;
  } catch {
    return null;
  }
}

export async function loadProgress(): Promise<Progress> {
  // 先做一次连接探测；连接器不在时不再发出后续请求，避免控制台反复报错。
  const status = await classroomStatus().catch(() => undefined);
  if (!status) {
    return { completedUnits: [], ledger: [], stageIndex: -1, stageId: null, frameUrl: null };
  }
  const [ledger, frameUrl, shadowStars] = await Promise.all([
    loadLedger(),
    loadMyFrame(status),
    bestSavedShadowStars().catch(() => 0),
  ]);
  const completedUnits = shadowStars > 0 ? ["light"] : [];
  const stage = furthestStage(completedUnits);
  return {
    completedUnits,
    ledger,
    stageIndex: stage.index,
    stageId: stage.stage?.id ?? null,
    frameUrl,
  };
}

export function skillStatus(ledger: readonly LedgerEntry[], id: string) {
  return ledger.find((entry) => entry.capabilityId === id)?.status ?? "unseen";
}
