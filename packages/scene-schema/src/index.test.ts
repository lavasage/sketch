import { readFileSync } from "node:fs";
import { describe, expect, expectTypeOf, it } from "vitest";

import {
  createSceneJsonSchema,
  CURRENT_SCHEMA_VERSION,
  migrateScene,
  SceneSchema,
} from "./index.js";

import type { Scene, SceneObject } from "./index.js";

const snapshot: unknown = JSON.parse(
  readFileSync(new URL("../examples/dual-camera.scene.json", import.meta.url), "utf8"),
);
const scene = SceneSchema.parse(snapshot);

describe("SceneSchema", () => {
  it("validates the JSON example with an active camera in each crop", () => {
    expect(scene).toEqual(snapshot);
    expect(scene.cameras.landscape.activeCameraId).toBe(scene.cameras.landscape.bookmarks[0]?.id);
    expect(scene.cameras.portrait.activeCameraId).toBe(scene.cameras.portrait.bookmarks[0]?.id);
    expect(scene.cameras.landscape.activeCameraId).not.toBe(scene.cameras.portrait.activeCameraId);
  });

  it("requires both crops in a snapshot and accepts empty draft bookmarks", () => {
    expect(
      SceneSchema.safeParse({ ...scene, cameras: { landscape: { bookmarks: [] } } }).success,
    ).toBe(false);
    expect(
      SceneSchema.safeParse({
        ...scene,
        cameras: { landscape: { bookmarks: [] }, portrait: { bookmarks: [] } },
      }).success,
    ).toBe(true);
  });

  it("keeps typed map entries and validates the reserved own key before omitting it", () => {
    expectTypeOf<Scene["objects"]>().toEqualTypeOf<Record<string, SceneObject>>();
    expectTypeOf<Scene["animation"]>().toEqualTypeOf<Record<string, never> | undefined>();
    const block = scene.objects.block;
    if (block?.kind !== "primitive") throw new Error("Expected a primitive in the sample");
    const withParams = (params: unknown) => ({
      ...scene,
      objects: { block: { ...block, primitive: { ...block.primitive, params } } },
    });

    const params = SceneSchema.parse(withParams(JSON.parse('{"size":2,"__proto__":1}'))).objects
      .block;
    if (params?.kind !== "primitive") throw new Error("Expected a parsed primitive");
    expect(params.primitive.params).toEqual({ size: 2 });
    expect(Object.hasOwn(params.primitive.params, "__proto__")).toBe(false);
    expect(SceneSchema.safeParse(withParams(JSON.parse('{"__proto__":"invalid"}'))).success).toBe(
      false,
    );
    expect(
      SceneSchema.safeParse({ ...scene, animation: JSON.parse('{"__proto__":1}') }).success,
    ).toBe(false);
  });

  it("rejects unknown fields, non-finite values and timeline content", () => {
    expect(SceneSchema.safeParse({ ...scene, extra: true }).success).toBe(false);
    expect(
      SceneSchema.safeParse({
        ...scene,
        renderSettings: { ...scene.renderSettings, exposure: Infinity },
      }).success,
    ).toBe(false);
    expect(SceneSchema.safeParse({ ...scene, animation: { tracks: [] } }).success).toBe(false);
    expect(SceneSchema.safeParse({ ...scene, animation: {} }).success).toBe(true);
  });
});

describe("createSceneJsonSchema", () => {
  it("describes the same version and required camera sets as the snapshot parser", () => {
    expect(createSceneJsonSchema()).toMatchObject({
      $schema: "https://json-schema.org/draft/2020-12/schema",
      additionalProperties: false,
      required: expect.arrayContaining(["schemaVersion", "cameras"]),
      properties: {
        schemaVersion: { const: CURRENT_SCHEMA_VERSION },
        cameras: {
          additionalProperties: false,
          required: ["landscape", "portrait"],
          properties: {
            landscape: {
              properties: {
                bookmarks: { items: { properties: { position: { minItems: 3, maxItems: 3 } } } },
              },
            },
          },
        },
      },
    });
  });
});

describe("migrateScene", () => {
  it("validates and preserves the example as a current snapshot", () => {
    expect(migrateScene(snapshot)).toEqual(snapshot);
  });

  it("fails on invalid or future versions without guessing a fallback", () => {
    expect(() => migrateScene({ ...scene, schemaVersion: 0 })).toThrow();
    expect(() => migrateScene({ meta: scene.meta })).toThrow();
    expect(() => migrateScene({ ...scene, schemaVersion: CURRENT_SCHEMA_VERSION + 1 })).toThrow(
      RangeError,
    );
  });

  it("classifies an integer beyond the safe range as a future version", () => {
    expect(() => migrateScene({ ...scene, schemaVersion: Number.MAX_SAFE_INTEGER + 1 })).toThrow(
      RangeError,
    );
  });

  it("validates the complete snapshot even when its version is current", () => {
    expect(() => migrateScene({ schemaVersion: CURRENT_SCHEMA_VERSION })).toThrow();
  });
});
