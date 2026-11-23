/**
 * 步骤卡的本地进度：哪一步过了、当前停在哪一步。
 *
 * 关卡自带 `steps[]` 时，学生做完一步才解锁下一步；刷新后按这里的记录恢复。
 * 只存本机（与意图、目标轮廓同一类草稿），正式作业仍由连接器按每次检查归档。
 * 步骤 ID 换了（关卡改配置）就丢掉对不上的旧记录，不让旧关卡串到新步骤上。
 */

export type StepCheck = {
  passed: boolean;
  /** 这一步检查用的回执，作业按它归档，也用它找到这一步的图。 */
  commandId: string;
  at: string;
  /** 没过时的偏差句子；刷新后仍能回看这一步差在哪。 */
  gaps?: string[];
  /** 只能看图核验的项：单独显示「待图证」，不当成通过也不当成失败。 */
  pending?: string[];
};

export type StepProgress = {
  /** 当前停在第几步（已解锁范围内）。 */
  current: number;
  checks: Record<string, StepCheck>;
};

export const emptyStepProgress: StepProgress = { current: 0, checks: {} };

const key = (levelId: string) => `sketch.steps.${levelId}`;

/**
 * 浏览器里用 localStorage；单元测试与无 window 的环境退到进程内 Map，
 * 让解锁与刷新恢复的逻辑能被直接测到，不必引入 jsdom。
 */
const memory = new Map<string, string>();
function storage(): Pick<Storage, "getItem" | "setItem"> {
  if (typeof window !== "undefined" && window.localStorage) return window.localStorage;
  return {
    getItem: (name) => memory.get(name) ?? null,
    setItem: (name, value) => {
      memory.set(name, value);
    },
  };
}

function isCheck(value: unknown): value is StepCheck {
  if (!value || typeof value !== "object") return false;
  const check = value as Partial<StepCheck>;
  return (
    typeof check.passed === "boolean" &&
    typeof check.commandId === "string" &&
    typeof check.at === "string"
  );
}

/** 第 index 步是否解锁：第一步永远可做，之后要求前面每一步都过了。 */
export function stepUnlocked(
  progress: StepProgress,
  stepIds: readonly string[],
  index: number,
): boolean {
  if (index <= 0) return true;
  return stepIds.slice(0, index).every((id) => progress.checks[id]?.passed === true);
}

/** 第一个还没过的步骤；全过时停在最后一步，方便回看。 */
export function firstOpenStep(progress: StepProgress, stepIds: readonly string[]): number {
  const open = stepIds.findIndex((id) => progress.checks[id]?.passed !== true);
  return open === -1 ? Math.max(0, stepIds.length - 1) : open;
}

/** 已过的步骤数。 */
export function passedCount(progress: StepProgress, stepIds: readonly string[]): number {
  return stepIds.filter((id) => progress.checks[id]?.passed === true).length;
}

/** 读完把当前步收到已解锁范围：手改缓存、步骤变少都不会停在锁着的步上。 */
function normalize(progress: StepProgress, stepIds: readonly string[]): StepProgress {
  const checks = Object.fromEntries(
    Object.entries(progress.checks).filter(([id, check]) => stepIds.includes(id) && isCheck(check)),
  );
  let current = Number.isInteger(progress.current) ? progress.current : 0;
  current = Math.min(Math.max(current, 0), Math.max(0, stepIds.length - 1));
  while (current > 0 && !stepUnlocked({ current, checks }, stepIds, current)) current -= 1;
  return { current, checks };
}

export function readStepProgress(levelId: string, stepIds: readonly string[]): StepProgress {
  try {
    const raw = storage().getItem(key(levelId));
    if (!raw) return normalize(emptyStepProgress, stepIds);
    const parsed = JSON.parse(raw) as Partial<StepProgress>;
    const checks = parsed?.checks && typeof parsed.checks === "object" ? parsed.checks : {};
    return normalize(
      { current: Number(parsed?.current ?? 0), checks: checks as StepProgress["checks"] },
      stepIds,
    );
  } catch {
    return normalize(emptyStepProgress, stepIds);
  }
}

export function writeStepProgress(levelId: string, progress: StepProgress): void {
  try {
    storage().setItem(key(levelId), JSON.stringify(progress));
  } catch {
    // 存不了（隐私模式／配额满）只影响刷新恢复，不拦着继续做。
  }
}

/** 记下这一步的结果；同一步重查只更新，不新增。 */
export function markStep(progress: StepProgress, stepId: string, check: StepCheck): StepProgress {
  return { ...progress, checks: { ...progress.checks, [stepId]: check } };
}

/** 切到某一步；只允许已解锁的步骤（回看已完成的步骤也算解锁）。 */
export function goToStep(
  progress: StepProgress,
  stepIds: readonly string[],
  index: number,
): StepProgress {
  if (index < 0 || index >= stepIds.length) return progress;
  if (!stepUnlocked(progress, stepIds, index)) return progress;
  return { ...progress, current: index };
}

const homeworkKey = (levelId: string) => `sketch.stepHomework.${levelId}`;

/**
 * 作业条目不记步骤字段（契约里没有），网页在本机记一份「回执 → 步骤标题」，
 * 让「我的作业」能说清这条是哪一步查的。只做展示，不影响判分与归档。
 */
export function rememberStepHomework(levelId: string, commandId: string, title: string): void {
  try {
    const raw = storage().getItem(homeworkKey(levelId));
    const parsed = raw ? (JSON.parse(raw) as Record<string, string>) : {};
    const entries = Object.entries(parsed).filter(([key]) => key !== commandId);
    // 只留最近 20 条，避免长期使用把本机存储撑满。
    const next = Object.fromEntries([...entries.slice(-19), [commandId, title]]);
    storage().setItem(homeworkKey(levelId), JSON.stringify(next));
  } catch {
    // 记不住只是少一行说明，不影响作业本身。
  }
}

export function stepHomeworkTitles(levelId: string): Record<string, string> {
  try {
    const raw = storage().getItem(homeworkKey(levelId));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    return Object.fromEntries(
      Object.entries(parsed as Record<string, unknown>).flatMap(([key, value]) =>
        typeof value === "string" ? [[key, value]] : [],
      ),
    );
  } catch {
    return {};
  }
}
