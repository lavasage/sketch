import { describe, expect, it } from "vitest";
import studioDoc from "../../../../docs/design/levels/studio-frame.levels.json";
import { resolveLevel, scoreLevel } from "./score-reference.js";
import { scorePractice, type GuideLevel } from "./practice-score";

type LevelFile = {
  levels: Array<
    GuideLevel & {
      start: Record<string, unknown>;
      solution: Record<string, unknown>;
      nudged: Record<string, unknown>;
    }
  >;
};

const doc = studioDoc as unknown as LevelFile;

/** 学生已按参数摆好的静物，相机用关卡给出的起点、参考解或扰动。 */
function placed(level: (typeof doc.levels)[number], patch: Record<string, unknown>) {
  const camera = patch["camera-main"] as {
    location: number[];
    rotationQuaternion: number[];
  };
  const cameras = patch["cameras"] as Record<string, unknown>;
  return {
    objects: {
      "camera-main": {
        location: camera.location,
        rotationQuaternion: camera.rotationQuaternion,
        scale: [1, 1, 1],
      },
    },
    cameras,
    added: (level.setup?.objects ?? []).map((object) => ({
      name: object.role,
      role: object.role,
      primitive: object.primitive,
      location: object.location,
      dimensions: object.dimensions,
      rotationDeg: object.rotationDeg ?? [0, 0, 0],
    })),
  };
}

const intentFor: Record<string, string | string[]> = {
  "composition-01-how-big": "balanced",
  "composition-02-where": ["center", "top-tight"],
};

describe("构图判分走参考实现，使用学生摆好的静物", () => {
  for (const level of doc.levels.filter((item) => item.id.startsWith("composition-"))) {
    const intentIds = intentFor[level.id];
    const ids = Array.isArray(intentIds) ? intentIds : intentIds ? [intentIds] : [];

    it(`${level.id}: 起点不过、参考解三星、扰动掉星，且与 scoreLevel 一致`, () => {
      const startSnap = placed(level, level.start);
      for (const name of ["start", "solution", "nudged"] as const) {
        const snapshot = placed(level, level[name]);
        const web = scorePractice(level, snapshot, startSnap, ids, studioDoc);
        const ref = scoreLevel(resolveLevel(studioDoc, level), snapshot, {
          initialSnapshot: startSnap,
          ...(intentIds ? { intentId: intentIds } : {}),
        });
        expect(web.score).toBe(ref.score);
        expect(web.passed).toBe(ref.passed);
        expect(web.stars).toBe(ref.stars);
        expect(web.terms.map((term) => [term.id, term.hit])).toEqual(
          ref.terms.map((term) => [term.id, term.hit]),
        );
      }
      expect(
        scorePractice(level, placed(level, level.start), startSnap, ids, studioDoc).passed,
      ).toBe(false);
      const solved = scorePractice(level, placed(level, level.solution), startSnap, ids, studioDoc);
      expect(solved.stars).toBe(3);
      expect(
        scorePractice(level, placed(level, level.nudged), startSnap, ids, studioDoc).stars,
      ).toBeLessThan(3);
    });
  }
});
