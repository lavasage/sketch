/**
 * 摆放、微调和分项建议都走 Dev-Blender 的参考实现，网页不再自己算一遍。
 * 意图覆盖只改本次判分用的关卡副本；连接器还没有 intentId 字段，选择先记在本机。
 */

import frameLevels from "../../../../docs/design/levels/studio-frame.levels.json";
import placeLevels from "../../../../docs/design/levels/modeling.levels.json";
import { checkSetup, resolveLevel, scoreLevel } from "./score-reference.js";

export type SetupItem = {
  role: string;
  field: string;
  axis?: string;
  value: number | string | null;
  target?: number | string;
  delta?: number | null;
  ok: boolean;
  /** 快照里有同名物体，但没有按基本体绑上这个角色。 */
  standIn?: boolean;
};

export type SetupReport = { passed: boolean; items: SetupItem[] };

export type AdjustIssue = {
  role: string;
  code: string;
  field?: string;
};

export type ScoredTerm = {
  id: string;
  hit: number;
  advice?: string;
  label?: string;
  reasons?: AdjustIssue[];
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

export type IntentGroup = { group?: string; prompt?: string; options: IntentOption[] };

/** 清单里意图有两种写法：单组对象，或多组数组（构图第二关）。 */
export type IntentSpec =
  | { prompt?: string; options: IntentOption[]; groups?: IntentGroup[] }
  | { groups: IntentGroup[]; options?: undefined; prompt?: undefined }
  | IntentGroup[];

export type SetupObject = {
  role: string;
  label?: string;
  primitive?: string;
  location?: number[];
  dimensions?: number[];
  rotationDeg?: number[];
  lens?: number;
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
    setupRoles?: string[];
    setupFields?: string[];
    /** 这一步只核对这些判分项（结构单元等无摆放参数的关）；缺省核对整关。 */
    terms?: string[];
    ghost?: boolean;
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

const FIELD_NAME: Record<string, string> = {
  location: "位置",
  dimensions: "尺寸",
  rotationDeg: "旋转",
  lens: "焦距",
  primitive: "类型",
};

export function roleLabel(level: GuideLevel, role: string): string {
  const objects = [
    ...(level.setup?.objects ?? []),
    ...(level.setup?.camera
      ? [{ ...level.setup.camera, role: "camera-main", label: level.setup.camera.label ?? "相机" }]
      : []),
    ...(level.setup?.light
      ? [{ ...level.setup.light, role: "key-light", label: level.setup.light.label ?? "主光" }]
      : []),
  ];
  return objects.find((item) => item.role === role)?.label ?? role;
}

export function intentOptions(spec: IntentSpec | undefined): IntentGroup[] {
  if (!spec) return [];
  if (Array.isArray(spec)) return spec;
  if (spec.groups) return spec.groups;
  return [{ prompt: spec.prompt ?? "选一个做法", options: spec.options ?? [] }];
}

export function findIntent(
  spec: IntentSpec | undefined,
  id: string | undefined,
): IntentOption | undefined {
  if (!id) return undefined;
  return intentOptions(spec)
    .flatMap((group) => group.options)
    .find((option) => option.id === id);
}

/** 把所选意图的 overrides 盖到判分项上，再交给 scoreLevel。 */
export function applyIntent<
  T extends { scoring?: { terms?: Array<{ id: string }> }; intents?: IntentSpec },
>(level: T, intentIds: readonly string[]): T {
  const overrides = intentIds.flatMap((id) => {
    const option = findIntent(level.intents, id);
    return option?.overrides ? [option.overrides] : [];
  });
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

export function inspectSetup(
  setup: GuideLevel["setup"],
  snapshot: unknown,
  options?: { roles?: readonly string[]; fields?: readonly string[] },
): SetupReport {
  return checkSetup(setup ?? {}, snapshot, options) as SetupReport;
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

/** 步骤卡可以只查某几个字段；基本体类型始终保留。 */
export function stepItems(
  items: readonly SetupItem[],
  roles: readonly string[] | undefined,
  fields: readonly string[] | undefined,
): SetupItem[] {
  return items.filter((item) => {
    if (roles && !roles.includes(item.role)) return false;
    if (fields && item.field !== "primitive" && !fields.includes(item.field)) return false;
    return true;
  });
}

/** 没到位的一项，说成「球体的 X 位置差了 0.4」。到位的不单列。 */
export function setupGap(item: SetupItem, label: string): string | undefined {
  if (item.ok) return undefined;
  const name = label || item.role;
  if (item.field === "primitive") {
    if (item.standIn || item.value === "unknown") {
      return `看到了${name}，但网格不是基本${name}`;
    }
    return item.value == null ? `还没有${name}` : `${name}的类型不对`;
  }
  const field = FIELD_NAME[item.field] ?? item.field;
  const axis = item.axis ? `${item.axis.toUpperCase()} ` : "";
  if (item.value == null) return `还没有读到${name}的${axis}${field}`;
  const amount =
    typeof item.delta === "number" ? String(Math.round(Math.abs(item.delta) * 1000) / 1000) : "";
  return `${name}的 ${axis}${field}差了 ${amount}`.replaceAll("  ", " ");
}

export function rangeWarning(issue: AdjustIssue, label: string): string {
  if (issue.code === "object_missing") return `还没有${label}`;
  if (issue.code === "not_operable") return `${label}不该在这一步被改动`;
  return `${label}移得太远了，超出了这一步允许的范围`;
}

export function limitSentence(
  label: string,
  limit: { maxOffset?: number; rotateDeg?: number; lens?: number[]; maxDimensionDelta?: number },
): string {
  const parts: string[] = [];
  if (limit.maxOffset !== undefined) parts.push(`离摆放位置不超过 ${limit.maxOffset} 米`);
  if (limit.rotateDeg !== undefined) parts.push(`转动不超过 ${limit.rotateDeg}°`);
  if (limit.lens) parts.push(`焦距在 ${limit.lens[0]} 到 ${limit.lens[1]} 毫米`);
  if (limit.maxDimensionDelta !== undefined)
    parts.push(`尺寸变化不超过 ${limit.maxDimensionDelta}`);
  return parts.length ? `${label}：${parts.join("，")}` : label;
}

const intentLevelKey = (levelId: string) => `sketch.intent.${levelId}`;
const intentUnitKey = (unitId: string) => `sketch.intent.unit.${unitId}`;

export type SavedIntent = { id: string; ids: string[]; label: string; levelId: string; at: string };

function storage(): Storage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

function readSaved(key: string): SavedIntent | undefined {
  try {
    const raw = storage()?.getItem(key);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as Partial<SavedIntent>;
    const ids = Array.isArray(parsed.ids)
      ? parsed.ids.filter((item): item is string => typeof item === "string")
      : typeof parsed.id === "string"
        ? [parsed.id]
        : [];
    if (ids.length === 0 || typeof parsed.label !== "string") return undefined;
    return {
      id: ids[0] ?? "",
      ids,
      label: parsed.label,
      levelId: typeof parsed.levelId === "string" ? parsed.levelId : "",
      at: typeof parsed.at === "string" ? parsed.at : "",
    };
  } catch {
    return undefined;
  }
}

/** 过关句跟着所选意图，不用关卡里那句固定反馈。 */
export function intentResultLine(
  level: GuideLevel,
  passed: boolean,
  intentIds: readonly string[],
): string | undefined {
  const chosen = intentIds
    .map((id) => findIntent(level.intents, id))
    .filter((option): option is IntentOption => Boolean(option));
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
  for (const id of intentIds) {
    const option = findIntent(level.intents, id);
    if (option?.overrides?.[termId] && option.description) return option.description;
  }
  return undefined;
}

export function readLevelIntent(levelId: string): SavedIntent | undefined {
  return readSaved(intentLevelKey(levelId));
}

export function readUnitIntent(unitId: string): SavedIntent | undefined {
  return readSaved(intentUnitKey(unitId));
}

export function writeIntent(
  unitId: string,
  levelId: string,
  options: readonly IntentOption[],
): SavedIntent {
  const saved: SavedIntent = {
    id: options[0]?.id ?? "",
    ids: options.map((option) => option.id),
    label: options.map((option) => option.label).join("、"),
    levelId,
    at: new Date().toISOString(),
  };
  try {
    storage()?.setItem(intentLevelKey(levelId), JSON.stringify(saved));
    storage()?.setItem(intentUnitKey(unitId), JSON.stringify(saved));
  } catch {
    // 写不进也不打断选择。
  }
  return saved;
}

export function ghostKey(levelId: string) {
  return `sketch.ghost.${levelId}`;
}

export function readGhost(levelId: string): boolean {
  return storage()?.getItem(ghostKey(levelId)) !== "off";
}

/** 作业带回的 intentId 换成清单上的说法。一组或多组都拼成「偏左、上松下紧」。 */
export function labelForIntent(intentId: string | string[] | undefined): string | undefined {
  if (intentId === undefined) return undefined;
  const ids = Array.isArray(intentId) ? intentId : [intentId];
  const catalogs = [frameLevels, placeLevels] as Array<{ levels?: GuideLevel[] }>;
  const options = catalogs.flatMap((catalog) =>
    (catalog.levels ?? []).flatMap((level) =>
      intentOptions(level.intents).flatMap((group) => group.options),
    ),
  );
  const labels = ids.map((id) => options.find((option) => option.id === id)?.label ?? id);
  return labels.length ? labels.join("、") : undefined;
}

export function writeGhost(levelId: string, on: boolean) {
  try {
    storage()?.setItem(ghostKey(levelId), on ? "on" : "off");
  } catch {
    // 同上。
  }
}
