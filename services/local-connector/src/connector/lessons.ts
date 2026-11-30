/**
 * 关卡模板注册表、跨关承接路径与构图摆放判定。
 */

import { createHash } from "node:crypto";
import { createReadStream, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import batch3 from "../../../../docs/design/levels/batch3.levels.json" with { type: "json" };
// 承接复用课程判分规则。
// @ts-expect-error 该模块没有声明文件，由 Node 直接加载。
import { checkSetup, scoreLevel } from "../../../../docs/design/levels/tools/score.mjs";
import { COMPOSITION_ROOM, PLACE, isCompositionLesson } from "../composition.ts";
import { type CompositionSource, type Snapshot, fail } from "../protocol.ts";
import type { AttemptRecord, HomeworkRecord } from "../store.ts";
import type { ConnectorContext, UnitName } from "./types.ts";

export const shadowTileTemplate = "light-01-shadow-tile";
export const roomShadowTileTemplate = "studio-room-shadow-tile";
export const shadowWorkSlot = "studio-room-shadow-tile-composition";
export const roomWalkTemplate = "studio-room-walk-around";
// 结构单元的静物台：与画室同一套场景，只差台面上的东西。
export const structureRoomTemplate = "studio-room-structure";

// 结构单元按顺序练：第 2 关接第 1 关的副本，第 3 关接第 2 关；副本里的东西原样带下去。
const structureChain: Record<string, string> = {
  "structure-02-jar": "structure-01-lamp-frame",
  "structure-03-book": "structure-02-jar",
  "structure-04-bull": "structure-03-book",
};
const perspectiveBoxId = "perspective-00-box";
const perspectiveChain: Record<string, string> = {
  "perspective-01-face": perspectiveBoxId,
  "perspective-02-corner": "perspective-01-face",
  "perspective-03-pitch": "perspective-02-corner",
  "perspective-04-ortho": "perspective-03-pitch",
};
const perspectiveBoxLevel = batch3.levels.find((level) => level.id === perspectiveBoxId);

export const lessonCarry: Record<string, string> = {
  ...structureChain,
  ...perspectiveChain,
  "material-01-value": "structure-03-book",
  "material-02-roughness": "structure-03-book",
  "material-03-metal": "structure-03-book",
  "material-04-glass": "structure-03-book",
  "material-05-assign": "structure-03-book",
  "space-01-layers": "structure-03-book",
  "space-02-overlap": "space-01-layers",
  "space-03-depth-of-field": "space-02-overlap",
  "space-04-mark-layers": "space-03-depth-of-field",
  "space-05-finish": "space-04-mark-layers",
  "creation-01": "space-05-finish",
};

/** 没有上一关副本时，从构图作业另存一份，不写回构图原件。 */
export const forksComposition = new Set([
  "structure-01-lamp-frame",
  "perspective-00-box",
  "perspective-01-face",
  "light-04-three-planes",
  "light-04-kinds",
  "light-06-real-source",
  "light-07-contrast",
  "material-01-value",
  "material-02-roughness",
  "material-03-metal",
  "material-04-glass",
  "material-05-assign",
]);

const SPACE_LAYER_ROLES = [
  { role: "front", primitive: "cube", location: [0, -0.25, 0.08] },
  { role: "middle", primitive: "uv_sphere", location: [0, 0, 0.08] },
  { role: "back", primitive: "cylinder", location: [0, 0.25, 0.08] },
].map((item) => ({ ...item, allowAssets: true }));

export const spaceCheckpointLessons = new Set([
  "space-01-layers",
  "space-02-overlap",
  "space-03-depth-of-field",
  "space-04-mark-layers",
  "space-05-finish",
]);

export const studioRoomSample = "p048-composition-sample";

/**
 * 关卡 → 练习副本与当前练习槽。键是 `docs/design/levels/*.levels.json` 里的关卡 ID。
 *
 * - `template`：`templatesDir` 下的副本文件名（不含扩展名），起始机位与镜头的差异
 *   烘焙在副本里，连接器不再另传一份关卡配置。
 * - `slot`：这一关的当前练习槽。同一槽再次请求复用同一份，不同关卡各占一槽，
 *   两个构图关因此不会互相顶掉。
 *
 * 明暗三关仍共用第一关的副本与槽：省略 `lessonId` 的 v0.1 老入口行为一字不差。
 */
export const lessonTemplates: Record<
  string,
  {
    template: string;
    unit: UnitName;
    slot: string;
    setup?: { objects: unknown[]; isolate?: string[] };
  }
> = {
  // 结构单元：第 2、3 关接着上一关的副本练，别每次从空台面重来。

  [PLACE]: { template: COMPOSITION_ROOM, unit: "composition", slot: COMPOSITION_ROOM },
  "light-01-shadow-tile": { template: shadowTileTemplate, unit: "light", slot: shadowTileTemplate },
  "light-02-rembrandt-key": {
    template: shadowTileTemplate,
    unit: "light",
    slot: shadowTileTemplate,
  },
  "light-03-ask-the-agent": {
    template: shadowTileTemplate,
    unit: "light",
    slot: shadowTileTemplate,
  },
  "studio-01-walk-around": {
    template: "unit-studio",
    unit: "studio",
    slot: "studio-01-walk-around",
  },
  "composition-01-how-big": {
    template: "unit-composition-how-big",
    unit: "composition",
    slot: "composition-01-how-big",
  },
  "composition-02-where": {
    template: "unit-composition-where",
    unit: "composition",
    slot: "composition-02-where",
  },
  [studioRoomSample]: {
    template: "studio-room-composition-sample",
    unit: "composition",
    slot: studioRoomSample,
  },
  // 结构三关共用画室静物台。角色表由每关的 setup 在开练时重写，不另做三份空台面。
  // 第 2、3 关从上一关已归档的副本接续（见 structureChain）。
  "structure-01-lamp-frame": {
    template: "studio-room-structure",
    unit: "studio",
    slot: "structure-01-lamp-frame",
    setup: {
      objects: [
        { role: "lamp-base", primitive: "cube", location: [0, -0.12, 0.015] },
        { role: "lamp-rod", primitive: "cylinder", location: [0, -0.12, 0.13] },
        { role: "lamp-shade", primitive: "cone", location: [0, -0.12, 0.25] },
      ],
    },
  },
  "structure-02-jar": {
    template: "studio-room-structure",
    unit: "studio",
    slot: "structure-02-jar",
    setup: { objects: [{ role: "jar", primitive: "cylinder", location: [0.24, -0.04, 0.1] }] },
  },
  "structure-03-book": {
    template: "studio-room-structure",
    unit: "studio",
    slot: "structure-03-book",
    setup: { objects: [{ role: "book", primitive: "cube", location: [-0.24, 0.04, 0.015] }] },
  },
  "structure-04-bull": {
    template: "studio-room-structure",
    unit: "studio",
    slot: "structure-04-bull",
    setup: { objects: [] },
  },
  "perspective-00-box": {
    template: "studio-room-composition",
    unit: "perspective",
    slot: "perspective-00-box",
    setup: {
      objects: [{ role: "subject-cube", primitive: "cube", location: [0, 0, 0.07] }],
    },
  },
  "perspective-01-face": {
    template: "studio-room-composition",
    unit: "perspective",
    slot: "perspective-01-face",
    setup: { objects: [] },
  },
  "perspective-02-corner": {
    template: "studio-room-composition",
    unit: "perspective",
    slot: "perspective-02-corner",
    setup: { objects: [] },
  },
  "perspective-03-pitch": {
    template: "studio-room-composition",
    unit: "perspective",
    slot: "perspective-03-pitch",
    setup: { objects: [] },
  },
  "perspective-04-ortho": {
    template: "studio-room-composition",
    unit: "perspective",
    slot: "perspective-04-ortho",
    setup: { objects: [] },
  },
  "light-04-three-planes": {
    template: "studio-room-shadow-tile",
    unit: "light",
    slot: "light-04-three-planes",
    setup: {
      objects: [
        {
          role: "subject-cube",
          primitive: "cube",
          location: [-0.3, 0.105, 0.12],
          dimensions: [0.24, 0.24, 0.24],
        },
      ],
      isolate: ["subject-cube"],
    },
  },
  "light-04-kinds": {
    template: "studio-room-shadow-tile",
    unit: "light",
    slot: "light-04-kinds",
    setup: { objects: [], isolate: ["subject-cube"] },
  },
  "material-01-value": {
    template: "studio-room-structure",
    unit: "material",
    slot: "material-01-value",
    setup: { objects: [], isolate: ["jar"] },
  },
  "light-06-real-source": {
    template: "studio-room-shadow-tile",
    unit: "light",
    slot: "light-06-real-source",
    setup: {
      objects: [
        {
          role: "subject-cube",
          primitive: "cube",
          location: [-0.3, 0.105, 0.12],
          dimensions: [0.24, 0.24, 0.24],
        },
      ],
      isolate: ["subject-cube"],
    },
  },
  "light-07-contrast": {
    template: "studio-room-shadow-tile",
    unit: "light",
    slot: "light-07-contrast",
    setup: { objects: [], isolate: ["subject-cube"] },
  },
  "material-02-roughness": {
    template: "studio-room-structure",
    unit: "material",
    slot: "material-02-roughness",
    setup: { objects: [], isolate: ["jar"] },
  },
  "material-03-metal": {
    template: "studio-room-structure",
    unit: "material",
    slot: "material-03-metal",
    setup: { objects: [], isolate: ["jar"] },
  },
  "material-04-glass": {
    template: "studio-room-structure",
    unit: "material",
    slot: "material-04-glass",
    setup: { objects: [], isolate: ["jar", "cup"] },
  },
  "material-05-assign": {
    template: "studio-room-structure",
    unit: "material",
    slot: "material-05-assign",
    setup: { objects: [], isolate: ["jar", "middle", "cup"] },
  },
  "space-01-layers": {
    template: "studio-room-structure",
    unit: "space",
    slot: "space-01-layers",
    setup: {
      objects: SPACE_LAYER_ROLES,
    },
  },
  "space-02-overlap": {
    template: "studio-room-structure",
    unit: "space",
    slot: "space-02-overlap",
    setup: { objects: SPACE_LAYER_ROLES },
  },
  "space-03-depth-of-field": {
    template: "studio-room-structure",
    unit: "space",
    slot: "space-03-depth-of-field",
    setup: { objects: SPACE_LAYER_ROLES },
  },
  "space-04-mark-layers": {
    template: "studio-room-structure",
    unit: "space",
    slot: "space-04-mark-layers",
    setup: { objects: SPACE_LAYER_ROLES },
  },
  "space-05-finish": {
    template: "studio-room-structure",
    unit: "space",
    slot: "space-05-finish",
    setup: { objects: SPACE_LAYER_ROLES },
  },
  "creation-01": {
    template: structureRoomTemplate,
    unit: "creation",
    slot: "creation-01",
    setup: { objects: [] },
  },
  "studio-02-identify": {
    template: "studio-room-walk-around",
    unit: "studio",
    slot: "studio-02-identify",
    setup: { objects: [] },
  },
};

let placeSetupCache: { objects: unknown[] } | null = null;

function compositionPlaceSetup(): { objects: unknown[] } {
  if (placeSetupCache) return placeSetupCache;
  const path = new URL("../../../../docs/design/levels/modeling.levels.json", import.meta.url);
  const levels = JSON.parse(readFileSync(path, "utf8")) as {
    levels: Array<{ id: string; setup?: { objects: unknown[] } }>;
  };
  const setup = levels.levels.find((level) => level.id === "composition-00-place")?.setup;
  if (!setup) throw new Error("摆静物关卡没有 setup。");
  placeSetupCache = setup;
  return setup;
}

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
      slot:
        ctx.exerciseTemplateKey === roomShadowTileTemplate
          ? shadowSlot(ctx)
          : ctx.exerciseTemplateKey,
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
          : // 结构三关各用一份带 sketch_setup 的模板，不走共用画室副本。
            null;
  if (roomTemplate && ctx.roomTemplates.has(roomTemplate)) {
    return {
      templateKey: roomTemplate,
      slot: roomTemplate === roomShadowTileTemplate ? shadowSlot(ctx) : roomTemplate,
      lessonId: raw,
    };
  }
  return {
    templateKey: entry.template,
    slot: entry.slot,
    lessonId: raw,
    ...(entry.setup === undefined ? {} : { setup: entry.setup }),
  };
}

export function shadowSlot(ctx: ConnectorContext): string {
  return attemptForSlot(ctx, shadowWorkSlot) || compositionSeed(ctx)
    ? shadowWorkSlot
    : roomShadowTileTemplate;
}

export function compositionCheckpoint(attempt: AttemptRecord, commandId: string): string {
  return join(dirname(attempt.exercisePath), "composition-checks", `${commandId}.blend`);
}

export function spaceCheckpoint(attempt: AttemptRecord, commandId: string): string {
  return join(dirname(attempt.exercisePath), "space-checks", `${commandId}.blend`);
}

function usableFile(path: string): boolean {
  const info = statSync(path, { throwIfNoEntry: false });
  return Boolean(info?.isFile() && info.size > 0);
}

/** 教材里 02 与 07 每题各有一张完整操作卡。其它 stepId 仅是分步凭据。 */
function completedSnapshot(ctx: ConnectorContext, item: HomeworkRecord): Snapshot | undefined {
  if (!item.passed || (item.stepId !== undefined && item.stepId !== item.lessonId)) return;
  const command = ctx.store.read().commands[item.commandId];
  const attempt = ctx.store.read().attempts[item.attemptId];
  if (!attempt || command?.attemptId !== item.attemptId || command.state !== "succeeded" ||
      command.type !== "read_scene" || command.stepId !== item.stepId ||
      (command.composition?.lessonId ?? command.lessonId ?? attempt.lessonId) !== item.lessonId) return;
  return command.result?.["snapshot"] as Snapshot | undefined;
}

type CarrySource = { path: string; homeworkId?: string; jarSource?: { path: string; name?: string } };

function spaceCheckpointFor(ctx: ConnectorContext, attempt: AttemptRecord, lessonId: string): CarrySource | null {
  const homework = Object.values(ctx.store.read().homework)
    .filter(item => item.attemptId === attempt.attemptId && item.lessonId === lessonId)
    .reverse()
    .sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  let legacy: CarrySource | null = null;
  for (const item of homework) {
    const snapshot = completedSnapshot(ctx, item);
    if (!["front", "middle", "back"].every(role => snapshot?.added?.some(obj => obj.role === role))) continue;
    const path = spaceCheckpoint(attempt, item.commandId);
    if (usableFile(path)) return { path, homeworkId: item.homeworkId };
    // 在结业关新增检查点之前，整关成图记录只附学生自己的工程。
    if (lessonId === "space-05-finish" && item.stepId === undefined && usableFile(attempt.exercisePath)) {
      legacy ??= { path: attempt.exercisePath, homeworkId: item.homeworkId };
    }
  }
  return legacy;
}

export async function exerciseChanged(attempt: AttemptRecord): Promise<boolean> {
  const digest = createHash("sha256");
  for await (const chunk of createReadStream(attempt.exercisePath)) digest.update(chunk);
  return digest.digest("hex") !== attempt.templateDigest;
}

async function structureSource(ctx: ConnectorContext, slot: string) {
  const attempt = attemptForSlot(ctx, slot);
  if (!attempt || !usableFile(attempt.exercisePath)) return null;
  const objects = attempt.lastSnapshot?.added;
  if (objects) {
    if (!objects.some(obj => obj.role === "book" || obj.role === "jar")) return null;
  } else {
    // An older saved .blend may have no role readback. Ignore untouched exercise forks.
    if (!(await exerciseChanged(attempt))) return null;
  }
  return { path: attempt.exercisePath, objects };
}

async function structureStillLife(ctx: ConnectorContext): Promise<CarrySource | null> {
  const book = await structureSource(ctx, "structure-03-book");
  if (book?.objects?.some(obj => obj.role === "jar")) return { path: book.path };
  const jar = await structureSource(ctx, "structure-02-jar");
  if (!book) return jar && { path: jar.path };
  if (!jar) return { path: book.path };
  // Independently started structure cards can contain one handmade piece each.
  const name = jar.objects?.find(obj => obj.role === "jar")?.name;
  return { path: book.path, jarSource: { path: jar.path, ...(name && { name }) } };
}

export async function upstreamCarry(ctx: ConnectorContext, lessonId: string | null): Promise<CarrySource | null> {
  if (!lessonId) return null;
  const carryLesson = lessonCarry[lessonId];
  if (!carryLesson) return null;
  if (spaceCheckpointLessons.has(lessonId)) {
    // A skipped or unfinished card must not discard an earlier successful space study.
    for (let previous = carryLesson; spaceCheckpointLessons.has(previous); previous = lessonCarry[previous]!) {
      const attempt = attemptForSlot(ctx, previous);
      const checkpoint = attempt && spaceCheckpointFor(ctx, attempt, previous);
      if (checkpoint) return checkpoint;
    }
    return structureStillLife(ctx);
  }
  const carryAttempt = attemptForSlot(ctx, carryLesson);
  if (carryAttempt) {
    if (spaceCheckpointLessons.has(carryLesson)) {
      const checked = spaceCheckpointFor(ctx, carryAttempt, carryLesson);
      if (checked) return checked;
    } else {
      if (carryLesson === perspectiveBoxId) {
        // 03-1 一打开就有副本，里面可能还只有 02 的构图方体。必须同时通过尺寸和位置检查。
        const snapshot = carryAttempt.lastSnapshot;
        if (!perspectiveBoxLevel) throw new Error("透视摆方盒关卡缺少判分规则。");
        if (!snapshot || !scoreLevel(perspectiveBoxLevel, snapshot).passed) return null;
      }
      if (usableFile(carryAttempt.exercisePath)) return { path: carryAttempt.exercisePath };
    }
  }
  if (lessonId.startsWith("material-")) {
    const jar = attemptForSlot(ctx, "structure-02-jar");
    if (jar && usableFile(jar.exercisePath)) return { path: jar.exercisePath };
  }
  return null;
}

export function compositionSnapshotReady(snapshot: Snapshot): boolean {
  try {
    return checkSetup(compositionPlaceSetup(), snapshot).passed === true;
  } catch {
    return false;
  }
}

export function compositionSeed(ctx: ConnectorContext): CompositionSource | null {
  const state = ctx.store.read();
  const homework = Object.values(state.homework)
    .filter(
      (item) => item.passed && isCompositionLesson(item.lessonId),
    )
    .reverse()
    .sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  for (const item of homework) {
    const attempt = state.attempts[item.attemptId];
    const checked = completedSnapshot(ctx, item);
    if (!attempt?.sharedComposition || !checked?.added) continue;
    const objects = checked.added.map(({ name, role, location, dimensions }) => ({
      name,
      role,
      location,
      dimensions,
    }));
    if (
      !objects.some(({ role }) => role === "subject-cube") ||
      !objects.some(({ role }) => role === "subject-sphere")
    )
      continue;
    // 网页标了通过也不够：整关快照必须自己过摆放检查。较新的失败记录不能盖住上一份合格作品。
    if (!compositionSnapshotReady(checked)) continue;
    const path = compositionCheckpoint(attempt, item.commandId);
    if (usableFile(path)) return { path, objects, sourceId: item.commandId };
  }
  return null;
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
