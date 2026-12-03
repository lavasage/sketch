import { describe, expect, it } from "vitest";
import studioDoc from "../../../../docs/design/levels/studio-frame.levels.json";
import { resolveLevel, scoreLevel } from "./score-reference.js";
import {
  intentResultLine,
  intentTermLabel,
  scorePractice,
  type GuideLevel,
} from "./practice-score";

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

describe("过关句跟着所选意图", () => {
  const howBig = doc.levels.find((level) => level.id === "composition-01-how-big");
  const where = doc.levels.find((level) => level.id === "composition-02-where");

  it("调整主体位置时，出框反馈指导学生保持焦距并微转主相机", () => {
    if (!where) throw new Error("缺少放在哪里");
    const snapshot = placed(where, where.solution);
    // PQA 实测的出框朝向，欧拉角 X=75.5°、Y=0°、Z=24°。
    snapshot.objects["camera-main"].rotationQuaternion = [
      0.773411109, 0.598838864, 0.12728713, 0.164393606,
    ];
    const result = scorePractice(
      where,
      snapshot,
      placed(where, where.start),
      ["center", "top-tight"],
      studioDoc,
    );
    expect(result.terms.find((term) => term.id === "margin")?.advice).toBe(
      "静物碰到了画框边缘。保持焦距不变，选中「主相机」，按 R 再按 Z 左右微转，或按 R 再按 X 上下微转，让整组静物回到画框内。",
    );
  });

  it("疏朗过关不说约占一半，失败也不叫人调焦距", () => {
    if (!howBig) throw new Error("缺少主体多大");
    expect(intentResultLine(howBig, true, ["open"])).toBe(
      "按你选的「疏朗」过了：主体小，四周大片留白。",
    );
    expect(intentResultLine(howBig, false, ["open"])).toContain("疏朗");
    expect(intentResultLine(howBig, false, ["open"])).not.toContain("焦距");
    expect(intentTermLabel(howBig, "fill", ["open"])).toBe("主体小，四周大片留白");
  });

  it("偏左加上松下紧连在同一句里", () => {
    if (!where) throw new Error("缺少放在哪里");
    const line = intentResultLine(where, true, ["left", "top-loose"]);
    expect(line).toContain("偏左");
    expect(line).toContain("上松下紧");
  });
});
