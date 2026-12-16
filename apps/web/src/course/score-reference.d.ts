import type { ScoreReport } from "./practice-score";

export function resolveLevel(catalog: unknown, level: unknown): unknown;
export function scoreLevel(
  level: unknown,
  snapshot: unknown,
  options?: { initialSnapshot?: unknown; pointShadow?: unknown; intentId?: string | string[]; stepId?: string },
): ScoreReport;
