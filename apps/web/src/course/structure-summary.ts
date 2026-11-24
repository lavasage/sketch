const BASIC = new Set(["cube", "uv_sphere", "cylinder", "cone"]);
const key = (levelId: string) => `sketch.summary.${levelId}`;

function storage(): Storage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

export function readSummary(levelId: string): string {
  return storage()?.getItem(key(levelId)) ?? "";
}

export function writeSummary(levelId: string, text: string): void {
  try {
    storage()?.setItem(key(levelId), text.slice(0, 200));
  } catch {
    // 写不进时这一步仍用页面上的句子检查。
  }
}

export function basicPrimitiveCount(snapshot: unknown): number {
  const added = (snapshot as { added?: Array<{ primitive?: string }> } | undefined)?.added ?? [];
  return added.filter((item) => item.primitive && BASIC.has(item.primitive)).length;
}
