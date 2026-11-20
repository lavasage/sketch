/**
 * 能力账本的判定规则（纯函数，不碰 HTTP 与磁盘）。
 *
 * 课程口径来自 docs/design/course-map.md：
 * - **掌握**：在达成画面目标的实练里真正用过该操作。只看工具卡、拖了但没达成目标都不算。
 * - **熟练**：在三个不同实练里都实现过掌握。
 *
 * 为什么「达成目标」要由网页回填：判分依赖关卡配置与相机投影，只有网页知道这一关算不算过。
 * 连接器只负责把「用过」与「这一关过了」两条记录对上，不重复实现判分。
 */

import type { AttemptRecord } from "./store.ts";

/** 三个不同实练用过 = 熟练。 */
export const PROFICIENT_ATTEMPTS = 3;

export type CapabilityStatus = "seen" | "mastered" | "proficient";

export interface CapabilityUsage {
  capabilityId: string;
  /** 收到的事件条数。 */
  events: number;
  /** 操作段数；限定词（Y 轴约束等）由扩展标记为不开启新段，不计入。 */
  steps: number;
  firstAt: string;
  lastAt: string;
}

export interface LedgerEntry extends CapabilityUsage {
  status: CapabilityStatus;
  /** 达成目标的实练数：0 说明只是用过，没做成。 */
  achievedAttempts: number;
}

/** 一份实练里用过的能力，按首次出现时间排序。 */
export function attemptUsage(attempt: AttemptRecord): CapabilityUsage[] {
  const usage = attempt.capabilityUsage ?? {};
  return Object.entries(usage)
    .map(([capabilityId, record]) => ({
      capabilityId,
      events: record.events,
      steps: record.steps,
      firstAt: record.firstAt,
      lastAt: record.lastAt,
    }))
    .sort((left, right) => Date.parse(left.firstAt) - Date.parse(right.firstAt));
}

export interface AttemptCapabilityView {
  attemptId: string;
  lessonId: string | null;
  achieved: boolean;
  steps: number;
  capabilities: CapabilityUsage[];
}

export function attemptCapabilityView(attempt: AttemptRecord): AttemptCapabilityView {
  const capabilities = attemptUsage(attempt);
  return {
    attemptId: attempt.attemptId,
    lessonId: attempt.lessonId ?? null,
    achieved: attempt.achievedAt !== null,
    steps: capabilities.reduce((total, item) => total + item.steps, 0),
    capabilities,
  };
}

/**
 * 汇总成账本。只有「达成目标的实练」才累计掌握次数，
 * 因此拖了没做成的实练会留下 seen 记录，但不会把能力点亮。
 */
export function summarize(attempts: readonly AttemptRecord[]): LedgerEntry[] {
  const merged = new Map<string, LedgerEntry & { achievedIds: Set<string> }>();

  for (const attempt of attempts) {
    const achieved = attempt.achievedAt !== null;
    for (const item of attemptUsage(attempt)) {
      const existing = merged.get(item.capabilityId);
      if (!existing) {
        merged.set(item.capabilityId, {
          ...item,
          status: "seen",
          achievedAttempts: 0,
          achievedIds: new Set<string>(),
        });
        continue;
      }
      existing.events += item.events;
      existing.steps += item.steps;
      if (Date.parse(item.firstAt) < Date.parse(existing.firstAt)) existing.firstAt = item.firstAt;
      if (Date.parse(item.lastAt) > Date.parse(existing.lastAt)) existing.lastAt = item.lastAt;
    }
    if (!achieved) continue;
    for (const item of attemptUsage(attempt)) {
      merged.get(item.capabilityId)?.achievedIds.add(attempt.attemptId);
    }
  }

  return [...merged.values()]
    .map((entry) => {
      const achievedAttempts = entry.achievedIds.size;
      const status: CapabilityStatus =
        achievedAttempts >= PROFICIENT_ATTEMPTS
          ? "proficient"
          : achievedAttempts > 0
            ? "mastered"
            : "seen";
      const { achievedIds: _ignored, ...rest } = entry;
      return { ...rest, achievedAttempts, status };
    })
    .sort((left, right) => left.capabilityId.localeCompare(right.capabilityId));
}
