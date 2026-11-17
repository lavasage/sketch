import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { migrateScene } from "@sketch/scene-schema";

import {
  countLights,
  countObjects,
  distinctPrimitiveTypes,
  evaluateRule,
  hasCamera,
  hasLightType,
} from "./index.js";
import type { RuleExpression } from "./index.js";

const example: unknown = JSON.parse(
  readFileSync(
    new URL("../../scene-schema/examples/dual-camera.scene.json", import.meta.url),
    "utf8",
  ),
);
const scene = migrateScene(example);

function evaluate(expr: RuleExpression): boolean {
  return evaluateRule({ id: "review", label: "检查场景", expr }, scene);
}

describe("built-in scene rules", () => {
  it("counts objects and distinct primitive categories", () => {
    const block = scene.objects.block;
    if (block?.kind !== "primitive") throw new Error("Expected a primitive in the sample");
    const composed = {
      ...scene,
      objects: {
        block,
        block2: { ...block, id: "block2" },
        ball: { ...block, id: "ball", primitive: { ...block.primitive, type: "sphere" as const } },
      },
    };
    expect(countObjects(composed)).toBe(3);
    expect(distinctPrimitiveTypes(composed)).toBe(2);
    expect(evaluate({ op: "eq", left: { fn: "countObjects" }, right: 1 })).toBe(true);
    expect(evaluate({ op: "gte", left: { fn: "distinctPrimitiveTypes" }, right: 3 })).toBe(false);
  });

  it("counts lights and checks for a light type", () => {
    expect(countLights(scene)).toBe(1);
    expect(hasLightType(scene, "directional")).toBe(true);
    expect(hasLightType(scene, "point")).toBe(false);
    expect(evaluate({ op: "eq", left: { fn: "countLights" }, right: 1 })).toBe(true);
    expect(evaluate({ fn: "hasLightType", args: ["area"] })).toBe(false);
  });

  it("requires a bookmark in the requested crop", () => {
    expect(hasCamera(scene, "landscape")).toBe(true);
    expect(
      hasCamera({ ...scene, cameras: { ...scene.cameras, portrait: { bookmarks: [] } } }, "9:16"),
    ).toBe(false);
    expect(evaluate({ fn: "hasCamera", args: ["9:16"] })).toBe(true);
  });

  it("evaluates comparisons, conjunction, disjunction and negation", () => {
    expect(
      evaluate({
        op: "and",
        args: [
          { op: "gt", left: { fn: "countObjects" }, right: 0 },
          {
            op: "or",
            args: [
              { fn: "hasLightType", args: ["point"] },
              { op: "not", arg: { op: "lt", left: { fn: "countLights" }, right: 1 } },
            ],
          },
        ],
      }),
    ).toBe(true);
  });
});
