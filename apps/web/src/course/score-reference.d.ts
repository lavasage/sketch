import type { SetupReport, ScoreReport } from "./practice-score";

export function checkSetup(
  setup: unknown,
  snapshot: unknown,
  options?: { roles?: readonly string[]; fields?: readonly string[] },
): SetupReport;
export function resolveLevel(catalog: unknown, level: unknown): unknown;
export function scoreLevel(
  level: unknown,
  snapshot: unknown,
  options?: { initialSnapshot?: unknown; pointShadow?: unknown; intentId?: string | string[]; stepId?: string },
): ScoreReport;
