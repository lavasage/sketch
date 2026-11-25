import { requestLocal } from "../blender-classroom-live";

/**
 * REQ-012「重置学习进度」。
 *
 * 两件事一起做：
 * 1. 请连接器清空本机课堂进度（POST /local-blender/v1/progress/reset）；
 * 2. 清掉网页写在 localStorage 里的课程键（阅读、看图、预测、反思、步骤、标注等）。
 *
 * 连接器地址等设备配置键必须保留，否则重置后页面会忘记该连哪台本机服务。
 */

export type ResetableStorage = {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  removeItem(key: string): void;
};

/** 这些键是设备配置，不属于学习进度。 */
const KEEP_KEYS = new Set(["sketch.connector.origin"]);

export function clearSketchCourseStorage(storage: ResetableStorage): number {
  const keys: string[] = [];
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index);
    if (key && key.startsWith("sketch.") && !KEEP_KEYS.has(key)) keys.push(key);
  }
  let cleared = 0;
  for (const key of keys) {
    try {
      storage.removeItem(key);
      cleared += 1;
    } catch {
      // 某一个键删不掉时继续清其余键。
    }
  }
  return cleared;
}

function defaultStorage(): ResetableStorage | undefined {
  try {
    return typeof window === "undefined" ? undefined : window.localStorage;
  } catch {
    return undefined;
  }
}

export type ResetOutcome = {
  connectorOk: boolean;
  cleared: number;
  message: string;
};

export async function resetProgress(
  request: (path: string, body?: Record<string, unknown>) => Promise<unknown> = requestLocal,
  storage: ResetableStorage | undefined = defaultStorage(),
): Promise<ResetOutcome> {
  let connectorOk = true;
  try {
    await request("/progress/reset", {});
  } catch {
    connectorOk = false;
  }
  const cleared = storage ? clearSketchCourseStorage(storage) : 0;
  return {
    connectorOk,
    cleared,
    message: connectorOk
      ? "学习进度已重置：本机课堂记录已清空，可以从第一课重新开始。"
      : "本机课堂记录已清空；连接器没有响应，请启动课堂后再点一次「检测连接」。",
  };
}
