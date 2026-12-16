import modeling from "../../../../curriculum/levels/modeling.levels.json" with { type: "json" };
import batch4 from "../../../../curriculum/levels/batch4.levels.json" with { type: "json" };
import { COMPOSITION_ROOM, PLACE, isCompositionLesson } from "../composition.ts";
import { fail } from "../protocol.ts";
import type { SceneGuide } from "../protocol-contract.ts";
import type { AttemptRecord } from "../store.ts";
import type { ConnectorContext, UnitName } from "./types.ts";

export const shadowTileTemplate = "light-01-shadow-tile";
export const roomShadowTileTemplate = "studio-room-shadow-tile";
export const roomWalkTemplate = "studio-room-walk-around";
// 结构单元的静物台：与画室同一套场景，只差台面上的东西。
export const structureRoomTemplate = "studio-room-structure";

const perspectiveRoomTemplate = "studio-room-perspective";

// 同一单元内从最近一步继续，首次进入单元使用本单元模板。
const perspectiveLessons = ["perspective-01-face", "perspective-02-corner", "perspective-03-pitch", "perspective-04-ortho"];
const lampLesson = "structure-01-lamp-frame";
const spaceLayers = "space-01-layers";
const lampGuide = modeling.levels.find(level => level.id === lampLesson)!.lampGuide!;
const placement = modeling.levels.find(level => level.id === PLACE)!.sceneGuide!;
const layers = batch4.levels.find(level => level.id === spaceLayers)!.sceneGuide!;
const placementObjects = placement.objects.map(target => {
  if (target.radius === undefined) throw new Error(`摆放参照线缺少半径 ${target.role}`);
  return { ...target, radius: target.radius };
});
const sceneGuides = new Map<string, SceneGuide>([
  [lampLesson, { ...lampGuide, kind: "lamp" }],
  [PLACE, { kind: "placement", objects: placementObjects }],
  [spaceLayers, { ...layers, kind: "layers" }],
]);
for (const level of modeling.levels) {
  const guide = level.sceneGuide;
  if (guide?.kind === "structure") sceneGuides.set(level.id, { ...guide, kind: "structure" });
}

export function sceneGuideFor(lessonId: string | undefined): SceneGuide | undefined {
  return lessonId === undefined ? undefined : sceneGuides.get(lessonId);
}
const structureLessons = {
  [lampLesson]: lampGuide.objects,
  "structure-02-jar": sceneGuides.get("structure-02-jar")!.objects,
  "structure-03-book": sceneGuides.get("structure-03-book")!.objects,
  "structure-04-bull": [],
};
const lessonSequences = [Object.keys(structureLessons), perspectiveLessons];

export function previousSteps(ctx: ConnectorContext, lessonId: string | null): AttemptRecord[] {
  if (!lessonId) return [];
  const sequence = lessonSequences.find(steps => steps.includes(lessonId));
  if (!sequence) return [];
  return sequence.slice(0, sequence.indexOf(lessonId)).reverse().flatMap(id => {
    const previous = attemptForSlot(ctx, resolveLesson(ctx, id).slot);
    return previous ? [previous] : [];
  });
}

export function isSpaceLesson(id: unknown): id is string {
  return typeof id === "string" && lessonTemplates[id]?.unit === "space";
}

export const studioRoomSample = "p048-composition-sample";

type LessonTemplate = {
  template: string;
  unit: UnitName;
  slot: string;
  setup?: { objects: unknown[]; isolate?: string[] };
};

function sameTemplate(
  template: string,
  unit: UnitName,
  lessons: readonly string[],
  options: { slot?: (lesson: string) => string; setup?: LessonTemplate["setup"] } = {},
): Record<string, LessonTemplate> {
  return Object.fromEntries(lessons.map((lesson) => [lesson, {
    template,
    unit,
    slot: options.slot?.(lesson) ?? lesson,
    ...(options.setup === undefined ? {} : { setup: options.setup }),
  }]));
}

const isolatedCube = { objects: [], isolate: ["subject-cube"] };
const isolatedJar = { objects: [], isolate: ["jar"] };
const lightSubject = {
  objects: [{ role: "subject-cube", primitive: "cube", location: [-0.3, 0.105, 0.12], dimensions: [0.24, 0.24, 0.24] }],
  isolate: ["subject-cube"],
};

/**
 * 关卡 → 练习副本与当前练习槽。键是 `curriculum/levels/*.levels.json` 里的关卡 ID。
 *
 * - `template`：`templatesDir` 下的副本文件名（不含扩展名），起始机位与镜头的差异
 *   烘焙在副本里，连接器不再另传一份关卡配置。
 * - `slot`：这一关的当前练习槽。同一槽再次请求复用同一份，不同关卡各占一槽，
 *   两个构图关因此不会互相顶掉。
 *
 * 明暗三关仍共用第一关的副本与槽：省略 `lessonId` 的 v0.1 老入口行为一字不差。
 */
export const lessonTemplates: Record<string, LessonTemplate> = {
  [PLACE]: { template: COMPOSITION_ROOM, unit: "composition", slot: COMPOSITION_ROOM },
  ...sameTemplate(shadowTileTemplate, "light", [
    "light-01-shadow-tile", "light-02-rembrandt-key", "light-03-ask-the-agent",
  ], { slot: () => shadowTileTemplate }),
  "studio-01-walk-around": { template: "unit-studio", unit: "studio", slot: "studio-01-walk-around" },
  "composition-01-how-big": { template: "unit-composition-how-big", unit: "composition", slot: "composition-01-how-big" },
  "composition-02-where": { template: "unit-composition-where", unit: "composition", slot: "composition-02-where" },
  [studioRoomSample]: { template: "studio-room-composition-sample", unit: "composition", slot: studioRoomSample },
  // 结构课共享静物台，每关只写自己的角色要求。
  ...Object.fromEntries(Object.entries(structureLessons).map(([slot, objects]) => [
    slot, { template: structureRoomTemplate, unit: "studio", slot, setup: { objects } } as const,
  ])),
  // 新静物台使用自己的练习槽，旧场景留在原作业中供回看。
  ...sameTemplate(perspectiveRoomTemplate, "perspective", perspectiveLessons, {
    slot: (lesson) => "studio-room-" + lesson,
    setup: { objects: [] },
  }),
  ...sameTemplate(roomShadowTileTemplate, "light", ["light-04-three-planes", "light-06-real-source"], { setup: lightSubject }),
  ...sameTemplate(roomShadowTileTemplate, "light", ["light-04-kinds", "light-07-contrast"], { setup: isolatedCube }),
  ...sameTemplate(structureRoomTemplate, "material", ["material-01-value", "material-02-roughness", "material-03-metal"], { setup: isolatedJar }),
  ...sameTemplate(structureRoomTemplate, "material", ["material-04-glass"], { setup: { objects: [], isolate: ["jar", "cup"] } }),
  ...sameTemplate(structureRoomTemplate, "material", ["material-05-assign"], { setup: { objects: [], isolate: ["jar", "middle", "cup"] } }),
  ...sameTemplate(structureRoomTemplate, "space", [
    spaceLayers, "space-02-overlap", "space-03-depth-of-field", "space-04-mark-layers", "space-05-finish",
  ], { slot: () => "independent-space", setup: { objects: layers.objects } }),
  ...sameTemplate("studio-room-creation", "creation", ["creation-01"], { setup: { objects: [] } }),
  ...sameTemplate(roomWalkTemplate, "studio", ["studio-02-identify"], { setup: { objects: [] } }),
};

/** 每个练习槽各留一份当前练习；状态接口按槽取那一份。 */
export function attemptForSlot(ctx: ConnectorContext, slot: string): AttemptRecord | null {
  const state = ctx.store.read();
  const attemptId = state.attemptBySlot[slot];
  if (!attemptId) return null;
  return state.attempts[attemptId] ?? null;
}

/** 这份练习属于哪个单元；没有关卡标识的老练习按 v0.1 的明暗课算。 */
export function attemptUnit(attempt: AttemptRecord): UnitName {
  const lesson = attempt.lessonId === undefined ? null : lessonTemplates[attempt.lessonId];
  return lesson?.unit ?? "light";
}

/**
 * 关卡 ID → 副本与练习槽。`lessonId` 缺省时沿用启动时选定的默认模板（明暗老流程）。
 * 给了但不在表里就报 404，别拿别的单元的副本顶替——学生会看到不相干的静物。
 */
export function resolveLesson(
  ctx: ConnectorContext,
  raw: unknown,
): {
  templateKey: string;
  slot: string;
  lessonId: string | null;
  setup?: { objects: unknown[] };
} {
  if (raw === undefined || raw === null) {
    return {
      templateKey: ctx.exerciseTemplateKey,
      slot: ctx.exerciseTemplateKey,
      lessonId: null,
    };
  }
  if (typeof raw !== "string") fail(400, "invalid_request", "字段 lessonId 必须是字符串。");
  const entry = lessonTemplates[raw];
  if (entry === undefined) fail(404, "template_not_found", "没有这个关卡对应的练习副本。");
  const roomTemplate =
    raw === "studio-01-walk-around"
      ? roomWalkTemplate
      : raw === shadowTileTemplate
        ? roomShadowTileTemplate
        : isCompositionLesson(raw)
          ? COMPOSITION_ROOM
          : null;
  if (roomTemplate && ctx.roomTemplates.has(roomTemplate)) {
    return {
      templateKey: roomTemplate,
      slot: roomTemplate,
      lessonId: raw,
    };
  }
  return {
    templateKey: entry.template,
    // 新模板另占一槽，历史作业的工程仍可回看。
    slot: /^(structure|material|creation|light-0[4-7])/.test(raw) ? `independent-${entry.slot}` : entry.slot,
    lessonId: raw,
    ...(entry.setup === undefined ? {} : { setup: entry.setup }),
  };
}

/**
 * 一条作业归到哪一关。
 *
 * 权威是练习自己的 `lessonId`（创建练习时就定下）；请求里给的 `lessonId` 只用来对账，
 * 对不上就是「错关卡的作业」，宁可拒绝也不要挂到别的关下面。v0.1 老流程开的练习
 * 没有关卡标识，那时只有明暗课，按 `light` 认。
 */
export function homeworkLesson(attempt: AttemptRecord, requested: string | undefined): string {
  const own = attempt.lessonId ?? null;
  if (requested === undefined) {
    if (own === null) fail(400, "invalid_request", "这份练习没有关卡标识，归档要带 lessonId。");
    return own;
  }
  const lesson = lessonTemplates[requested];
  if (lesson === undefined) fail(400, "invalid_request", "没有这个关卡。");
  if (own !== null && own !== requested) {
    fail(409, "receipt_conflict", `这份练习是 ${own}，不是 ${requested}。`);
  }
  if (own === null && lesson.unit !== attemptUnit(attempt)) {
    fail(409, "receipt_conflict", `这条回执不属于「${lesson.unit}」单元。`);
  }
  return requested;
}
