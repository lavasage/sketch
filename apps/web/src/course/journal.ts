export type PredictRecord = {
  choice: number;
  option: string;
  at: string;
};

export const predictKey = (unitId: string) => `sketch.predict.${unitId}`;
function storage(): Storage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

export function readPredict(unitId: string): PredictRecord | undefined {
  try {
    const raw = storage()?.getItem(predictKey(unitId));
    if (!raw) return undefined;
    const value = JSON.parse(raw) as Partial<PredictRecord> | null;
    if (
      typeof value?.choice === "number" &&
      typeof value.option === "string" &&
      value.option &&
      typeof value.at === "string"
    ) {
      return { choice: value.choice, option: value.option, at: value.at };
    }
  } catch {
    // 忽略不可读的本机草稿。
  }
  return undefined;
}

/** 预测不评对错，只留第一次选择。后来的点击不覆盖。 */
export function savePredictFirst(unitId: string, choice: number, option: string): PredictRecord {
  const existing = readPredict(unitId);
  if (existing) return existing;
  const record: PredictRecord = { choice, option, at: new Date().toISOString() };
  try {
    storage()?.setItem(predictKey(unitId), JSON.stringify(record));
  } catch {
    // 隐私模式只丢持久化，当次仍用返回值。
  }
  return record;
}
