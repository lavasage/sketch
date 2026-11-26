import { fail, isPlainObject } from "./protocol.ts";

export const COMPOSITION_ROOM = "studio-room-composition";
export const PLACE = "composition-00-place";
export const SIZE = "composition-01-how-big";
export const POSITION = "composition-02-where";
export const compositionLessons = [PLACE, SIZE, POSITION] as const;
export type CompositionLesson = (typeof compositionLessons)[number];
export type IntentId = string | string[];

export interface CompositionCommand {
  lessonId: CompositionLesson;
  intentId?: IntentId;
  goalGhost?: { roles: string[] };
}

export function isCompositionLesson(value: unknown): value is CompositionLesson {
  return compositionLessons.some((lesson) => lesson === value);
}

export function parseCompositionCommand(
  type: string,
  body: Record<string, unknown>,
): CompositionCommand {
  const { lessonId, intentId, goalGhost } = body;
  if (!isCompositionLesson(lessonId) ||
      (type !== "open_exercise" && type !== "read_scene" && type !== "capture_view")) {
    fail(400, "invalid_request", "构图共用副本的打开与检查必须指定构图关卡。");
  }
  const result: CompositionCommand = { lessonId };
  if (intentId !== undefined) {
    if (
      type === "read_scene" &&
      lessonId === SIZE &&
      typeof intentId === "string" &&
      ["open", "balanced", "full"].includes(intentId)
    ) {
      result.intentId = intentId;
    } else if (
      type === "read_scene" &&
      lessonId === POSITION &&
      Array.isArray(intentId) &&
      intentId.length === 2 &&
      ["center", "left", "right"].includes(intentId[0]) &&
      ["top-tight", "even", "top-loose"].includes(intentId[1])
    ) {
      result.intentId = [intentId[0], intentId[1]];
    } else {
      fail(400, "invalid_request", "所选意图与该构图关卡不匹配。");
    }
  }
  if (goalGhost !== undefined) {
    if (
      type !== "read_scene" ||
      lessonId !== PLACE ||
      !isPlainObject(goalGhost) ||
      !Array.isArray(goalGhost["roles"]) ||
      goalGhost["roles"].some((role) => role !== "subject-cube" && role !== "subject-sphere")
    ) {
      fail(400, "invalid_request", "目标轮廓只能用于摆静物关卡的指定物体。");
    }
    result.goalGhost = { roles: [...new Set<string>(goalGhost["roles"])].sort() };
  }
  return result;
}
