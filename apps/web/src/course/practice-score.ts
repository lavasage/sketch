/**
 * 摆放、微调和分项建议都走 Dev-Blender 的参考实现，网页不再自己算一遍。
 * 意图覆盖只改本次判分用的关卡副本；连接器还没有 intentId 字段，选择先记在本机。
 */

import { resolveLevel, scoreLevel } from "./score-reference.js";

type AdjustIssue = {
  role: string;
  code: string;
  field?: string;
};

type ScoredTerm = {
  id: string;
  hit: number;
  advice?: string;
  label?: string;
  reasons?: AdjustIssue[];
  /** 后端判分项附带的具体失败原因或老师提示。 */
  reason?: string;
  note?: string;
  /** 距离类判分：超出及格带的厘米数。 */
  deltaCm?: number;
};

export type ScoreReport = {
  score: number;
  passed: boolean;
  stars: number;
  terms: ScoredTerm[];
  adjust?: { passed: boolean; issues: AdjustIssue[] };
};

export type IntentOption = {
  id: string;
  label: string;
  description?: string;
  overrides?: Record<string, Record<string, unknown>>;
};

type IntentGroup = { group?: string; prompt?: string; options: IntentOption[] };

/** 清单里意图有两种写法：单组对象，或多组数组（构图第二关）。 */
type IntentSpec =
  | { prompt?: string; options: IntentOption[]; groups?: IntentGroup[] }
  | { groups: IntentGroup[]; options?: undefined; prompt?: undefined }
  | IntentGroup[];

type SetupObject = {
  role: string;
  label?: string;
  primitive?: string;
  location?: number[];
  dimensions?: number[];
  rotationDeg?: number[];
  lens?: number;
  tolerance?: { location?: number; dimensions?: number; rotationDeg?: number; lens?: number };
};

export type GuideLevel = {
  id: string;
  title?: string;
  goal?: string;
  setup?: { objects?: SetupObject[]; camera?: SetupObject; light?: SetupObject };
  adjust?: {
    operable?: string[];
    limits?: Record<
      string,
      { maxOffset?: number; rotateDeg?: number; lens?: number[]; maxDimensionDelta?: number }
    >;
  };
  intents?: IntentSpec;
  steps?: Array<{
    id: string;
    title: string;
    goal?: string;
    skills?: string[];
    /** 这一步只核对这些判分项（结构单元等无摆放参数的关）；缺省核对整关。 */
    terms?: string[];
    hint?: string;
    done?: string;
    /** 看图核对的一步：不记通过，也不挡住其余步骤的整关结果。 */
    imageCheck?: boolean;
    /** 《公牛图》：数基本体，并要学生写一句概括。 */
    summary?: boolean;
    /** 这一步另外要学生看见的一句，例如书脊不在这里判。 */
    pendingNote?: string;
  }>;
  /** 整关判分之外、必须留在页面上的看图句。 */
  imageNotes?: string[];
  /** 没有关卡模板时，给相对坐标判分一个空场景，避免读包围盒抛错。 */
  scene?: { groundPlaneZ?: number; objects?: Record<string, unknown> };
  scoring?: {
    terms?: Array<{
      id: string;
      label?: string;
      advice?: { low?: string; high?: string };
      /** 只能看图核验的项（如陶罐口腔、书脊倒角）：网页标「待图证」，不当作通过。 */
      imageOnly?: boolean;
    }>;
  };
};

function intentOptions(spec: IntentSpec | undefined): IntentGroup[] {
  if (!spec) return [];
  if (Array.isArray(spec)) return spec;
  if (spec.groups) return spec.groups;
  return [{ prompt: spec.prompt ?? "选一个做法", options: spec.options ?? [] }];
}

function chosenIntents(spec: IntentSpec | undefined, ids: readonly string[]): IntentOption[] {
  const options = intentOptions(spec).flatMap((group) => group.options);
  return ids.flatMap((id) => (id && options.find((option) => option.id === id)) || []);
}

/** 把所选意图的 overrides 盖到判分项上，再交给 scoreLevel。 */
function applyIntent<
  T extends { scoring?: { terms?: Array<{ id: string }> }; intents?: IntentSpec },
>(level: T, intentIds: readonly string[]): T {
  const overrides = chosenIntents(level.intents, intentIds).flatMap(
    (option) => option.overrides ?? [],
  );
  if (overrides.length === 0 || !level.scoring?.terms) return level;
  return {
    ...level,
    scoring: {
      ...level.scoring,
      terms: level.scoring.terms.map((term) => {
        const over = Object.assign({}, ...overrides.map((item) => item[term.id] ?? {}));
        return Object.keys(over).length ? { ...term, ...over } : term;
      }),
    },
  };
}

export function scorePractice(
  level: GuideLevel,
  snapshot: unknown,
  initialSnapshot: unknown,
  intentIds: readonly string[],
  catalog?: unknown,
  stepId?: string,
): ScoreReport {
  const prepared = catalog
    ? resolveLevel(catalog, applyIntent(level, intentIds))
    : applyIntent(level, intentIds);
  const intentId = intentIds.length > 1 ? [...intentIds] : intentIds[0];
  return scoreLevel(prepared, snapshot, {
    initialSnapshot,
    ...(intentId ? { intentId } : {}),
    ...(stepId ? { stepId } : {}),
  }) as ScoreReport;
}

/** 过关句跟着所选意图，不用关卡里那句固定反馈。 */
export function intentResultLine(
  level: GuideLevel,
  passed: boolean,
  intentIds: readonly string[],
): string | undefined {
  const chosen = chosenIntents(level.intents, intentIds);
  if (chosen.length === 0) return undefined;
  const names = chosen.map((option) => option.label).join("、");
  const detail = chosen
    .map((option) => option.description)
    .filter((line): line is string => Boolean(line))
    .join("；");
  if (passed)
    return detail ? `按你选的「${names}」过了：${detail}。` : `按你选的「${names}」过了。`;
  return detail
    ? `你选的是「${names}」，还没做到：${detail}。`
    : `你选的是「${names}」，还没做到。`;
}

/** 这一项被所选意图改过目标时，用那个选项的说明，不用关卡上的固定标签。 */
export function intentTermLabel(
  level: GuideLevel,
  termId: string,
  intentIds: readonly string[],
): string | undefined {
  return chosenIntents(level.intents, intentIds).find(
    (option) => option.overrides?.[termId] && option.description,
  )?.description;
}
