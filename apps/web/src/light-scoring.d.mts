type GradeTerm = { id: string; value: number; hit: number };
type Grade = {
  levelId: string;
  score: number;
  passed: boolean;
  hardOk: boolean;
  stars: number;
  terms: GradeTerm[];
};
export function resolveLevel(unit: unknown, level: unknown): unknown;
export function scoreLevel(level: unknown, snapshot: unknown): Grade;
