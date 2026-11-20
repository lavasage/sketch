/**
 * 预测和一句话先存在本机。
 * 键名 `sketch.predict.<单元>`、`sketch.reflect.<单元>`。
 * P0-48 把作答接口扩成 kind 之后，再改接连接器；本机记录只做缓存。
 */

export type PredictRecord = {
  choice: number;
  option: string;
  at: string;
};

export type ReflectRecord = {
  text: string;
  selfCheck: number[];
  at: string;
};

export const predictKey = (unitId: string) => `sketch.predict.${unitId}`;
export const reflectKey = (unitId: string) => `sketch.reflect.${unitId}`;

const NO_PREDICTION = "这轮还没有记录预测";

function storage(): Storage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

function readRecord<T>(key: string, accept: (value: Partial<T>) => value is T): T | undefined {
  try {
    const raw = storage()?.getItem(key);
    if (!raw) return undefined;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return undefined;
    return accept(parsed as Partial<T>) ? (parsed as T) : undefined;
  } catch {
    return undefined;
  }
}

function isPredict(value: Partial<PredictRecord>): value is PredictRecord {
  return (
    typeof value.choice === "number" &&
    typeof value.option === "string" &&
    value.option.length > 0 &&
    typeof value.at === "string"
  );
}

function isReflect(value: Partial<ReflectRecord>): value is ReflectRecord {
  return (
    typeof value.text === "string" &&
    Array.isArray(value.selfCheck) &&
    value.selfCheck.every((item) => typeof item === "number") &&
    typeof value.at === "string"
  );
}

export function readPredict(unitId: string): PredictRecord | undefined {
  return readRecord(predictKey(unitId), isPredict);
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

export function readReflect(unitId: string): ReflectRecord | undefined {
  return readRecord(reflectKey(unitId), isReflect);
}

/** 一句话允许改。每次写入覆盖本机缓存，并记下时间。 */
export function writeReflect(
  unitId: string,
  draft: { text: string; selfCheck: readonly number[] },
): ReflectRecord {
  const record: ReflectRecord = {
    text: draft.text.slice(0, 200),
    selfCheck: [...draft.selfCheck],
    at: new Date().toISOString(),
  };
  try {
    storage()?.setItem(reflectKey(unitId), JSON.stringify(record));
  } catch {
    // 同上：写不进也不打断输入。
  }
  return record;
}

/**
 * `recall` 里的 `{prediction}` 换成学生的首次预测原文。
 * 清单没有 recall 时不显示；有模板但还没猜过，用固定的一句，不留空括号。
 */
export function recallLine(
  template: string | undefined,
  prediction: PredictRecord | undefined,
): string | undefined {
  if (!template) return undefined;
  if (!prediction) return NO_PREDICTION;
  return template.replaceAll("{prediction}", prediction.option);
}
