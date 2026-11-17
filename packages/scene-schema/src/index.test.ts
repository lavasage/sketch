import { describe, expect, it } from "vitest";

import { CURRENT_SCHEMA_VERSION, migrateScene, SceneSchema } from "./index.js";
import type { Scene } from "./index.js";

const scene: Scene = {
  schemaVersion: CURRENT_SCHEMA_VERSION,
  meta: { title: "构成练习", theme: { type: "mood", value: "平静" } },
  objects: {
    block: {
      id: "block",
      kind: "primitive",
      name: "方体",
      primitive: { type: "box", params: {} },
      transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
      visible: true,
      locked: false,
      materialId: "gray",
    },
  },
  rootOrder: ["block"],
  lights: {
    key: {
      id: "key",
      name: "主光",
      type: "directional",
      role: "key",
      intensity: 1,
      temperatureKelvin: 5600,
      position: [3, 4, 5],
      castShadow: true,
    },
  },
  materials: {
    gray: { id: "gray", name: "浅灰", mode: "mono", color: "#aaaaaa", valueStep: 7 },
  },
  cameras: {
    landscape: { bookmarks: [] },
    portrait: { bookmarks: [] },
  },
  environment: { bg: { kind: "solid", color: "#ffffff" }, ground: { enabled: true } },
  renderSettings: { mode: "mono", shadow: "soft", exposure: 0 },
};

describe("SceneSchema", () => {
  it("validates a scene with independent cameras for both crops", () => {
    const withCameras = {
      ...scene,
      cameras: {
        landscape: {
          bookmarks: [
            { id: "wide", name: "横幅", position: [4, 3, 2], target: [0, 0, 0], focalLengthMm: 35 },
          ],
          activeCameraId: "wide",
        },
        portrait: {
          bookmarks: [
            { id: "tall", name: "竖幅", position: [5, 3, 1], target: [0, 0, 0], focalLengthMm: 50 },
          ],
          activeCameraId: "tall",
        },
      },
    };

    expect(SceneSchema.parse(withCameras)).toEqual(withCameras);
    expect(
      SceneSchema.safeParse({ ...scene, cameras: { landscape: { bookmarks: [] } } }).success,
    ).toBe(false);
  });

  it("rejects unversioned fields, non-finite values and timeline content", () => {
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

describe("migrateScene", () => {
  it("validates and preserves a current snapshot", () => {
    const snapshot: unknown = JSON.parse(JSON.stringify(scene));
    expect(migrateScene(snapshot)).toEqual(scene);
  });

  it("fails on invalid or future versions without guessing a fallback", () => {
    expect(() => migrateScene({ ...scene, schemaVersion: 0 })).toThrow();
    expect(() => migrateScene({ meta: scene.meta })).toThrow();
    expect(() => migrateScene({ ...scene, schemaVersion: CURRENT_SCHEMA_VERSION + 1 })).toThrow(
      RangeError,
    );
  });

  it("validates the complete snapshot even when its version is current", () => {
    expect(() => migrateScene({ schemaVersion: CURRENT_SCHEMA_VERSION })).toThrow();
  });
});
