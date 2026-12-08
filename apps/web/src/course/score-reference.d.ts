export type SetupItem = {
  role: string;
  field: string;
  axis?: string;
  value: number | string | null;
  target?: number | string;
  delta?: number | null;
  ok: boolean;
};

export type SetupReport = { passed: boolean; items: SetupItem[] };

export type AdjustIssue = { role: string; code: string; field?: string };

export type ScoredTerm = {
  label?: string;
  id: string;
  hit: number;
  advice?: string;
  reasons?: AdjustIssue[];
};

export type ScoreReport = {
  score: number;
  passed: boolean;
  stars: number;
  terms: ScoredTerm[];
  adjust?: { passed: boolean; issues: AdjustIssue[] };
};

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
