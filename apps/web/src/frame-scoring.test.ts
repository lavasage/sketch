import { describe, expect, it } from "vitest";
import studioDoc from "../../../docs/design/levels/studio-frame.levels.json";
import baseFixture from "../../../docs/design/levels/tools/fixtures/light-template.json";
import {
  applyFramePatch,
  resolveFrameLevel,
  scoreFrameLevel,
  type FrameLevel,
  type FrameSnapshot,
} from "./frame-scoring";
// 参考实现是不带类型声明的 .mjs：用变量路径避开 TS 的模块解析，运行时由 Vitest 直接加载。
const refPath = "../../../docs/design/levels/tools/score-frame.mjs";
const refModule = (await import(/* @vite-ignore */ refPath)) as {
  applyFramePatch: typeof applyFramePatch;
  resolveFrameLevel: typeof resolveFrameLevel;
  scoreFrameLevel: typeof scoreFrameLevel;
};
const {
  applyFramePatch: refPatch,
  resolveFrameLevel: refResolve,
  scoreFrameLevel: refScore,
} = refModule;

const base: FrameSnapshot = {
  ...(baseFixture as unknown as FrameSnapshot),
  cameras: { "camera-main": { lens: 50, sensorWidth: 36, aspect: 4 / 3 } },
};

type Patch = Record<string, unknown>;
const doc = studioDoc as unknown as {
  template: { objects: Record<string, unknown> };
  levels: Array<FrameLevel & { start: Patch; solution: Patch; nudged: Patch }>;
};

describe("P0-36 取景判分 · 网页口径与参考实现一致", () => {
  // 构图已改成学生摆放加意图，不走这套固定几何体。只留走进画室的多视角。
  for (const raw of doc.levels.filter((level) => level.id === "studio-01-walk-around")) {
    it(`${raw.id}: 起点不过、参考解三星、扰动掉星`, () => {
      const level = resolveFrameLevel(doc as never, raw);
      const start = scoreFrameLevel(level, applyFramePatch(base, raw.start));
      const solved = scoreFrameLevel(level, applyFramePatch(base, raw.solution));
      const nudged = scoreFrameLevel(level, applyFramePatch(base, raw.nudged));
      expect(start.passed).toBe(false);
      expect(solved.stars).toBe(3);
      expect(nudged.stars).toBeLessThan(3);
    });

    it(`${raw.id}: 三个快照的分数与参考实现逐字段相同`, () => {
      for (const patch of [raw.start, raw.solution, raw.nudged]) {
        const level = resolveFrameLevel(doc as never, raw);
        const web = scoreFrameLevel(level, applyFramePatch(base, patch));
        const ref = refScore(refResolve(studioDoc as never, raw as never), refPatch(base, patch));
        expect(web.score).toBe(ref.score);
        expect(web.passed).toBe(ref.passed);
        expect(web.stars).toBe(ref.stars);
        expect(web.terms.map((t) => [t.id, t.value, t.hit])).toEqual(
          ref.terms.map((t: { id: string; value: unknown; hit: unknown }) => [
            t.id,
            t.value,
            t.hit,
          ]),
        );
      }
    });
  }
});
