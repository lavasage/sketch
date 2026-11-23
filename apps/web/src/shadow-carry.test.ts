import { describe, expect, it } from "vitest";
import type { Snapshot } from "../../../services/local-connector/src/protocol";
import { unshiftCarried } from "./shadow-carry";

function snapshot(patch: Partial<Snapshot> = {}): Snapshot {
  const transform = (x: number, y: number, z: number) => ({
    location: [x, y, z] as [number, number, number],
    rotationQuaternion: [0, 0, 0, 1] as [number, number, number, number],
    scale: [1, 1, 1] as [number, number, number],
  });
  return {
    sessionId: "session-1",
    attemptId: "attempt-1",
    templateId: "light",
    templateVersion: 1,
    capturedAt: "2026-11-23T02:00:00.000Z",
    objects: {
      "camera-main": transform(0, -3, 2),
      "key-light": transform(1.2, 0.4, 2.6),
      "shape-cube": transform(0.3, 0.2, 0),
      "shape-sphere": transform(0.9, 0.4, 0),
    },
    ...patch,
  };
}

describe("P0-56 承接作品的光影判分", () => {
  it("有 shadowOffset 时把方体与主光减回原坐标", () => {
    const carried = { ...snapshot(), shadowOffset: [0.25, -0.1, 0] } as Snapshot;
    const shifted = unshiftCarried(carried);
    expect(shifted.objects["shape-cube"]?.location).toEqual([
      expect.closeTo(0.05, 6),
      expect.closeTo(0.3, 6),
      0,
    ]);
    expect(shifted.objects["key-light"]?.location).toEqual([
      expect.closeTo(0.95, 6),
      expect.closeTo(0.5, 6),
      expect.closeTo(2.6, 6),
    ]);
    // 机位与球不动：机位由 preservedTransform 单独守，球不参与红格覆盖判分。
    expect(shifted.objects["camera-main"]).toEqual(carried.objects["camera-main"]);
    expect(shifted.objects["shape-sphere"]).toEqual(carried.objects["shape-sphere"]);
  });

  it("不改动传入的快照", () => {
    const carried = { ...snapshot(), shadowOffset: [0.25, -0.1, 0] } as Snapshot;
    unshiftCarried(carried);
    expect(carried.objects["shape-cube"]?.location).toEqual([0.3, 0.2, 0]);
  });

  it("没有该字段时原样返回", () => {
    const plain = snapshot();
    expect(unshiftCarried(plain)).toBe(plain);
  });

  it("字段不合法就不动，老作业里的坏数据不把判分带偏", () => {
    for (const bad of [[0, 0], [0, 0, 0, 0], [0, "1", 0], null, "offset"]) {
      const value = { ...snapshot(), shadowOffset: bad } as unknown as Snapshot;
      expect(unshiftCarried(value)).toBe(value);
    }
  });

  it("缺少某个形体时只平移存在的那件", () => {
    const base = snapshot();
    const partial = {
      ...base,
      objects: {
        "key-light": base.objects["key-light"],
        "camera-main": base.objects["camera-main"],
      },
      shadowOffset: [0, 0.5, 0],
    } as unknown as Snapshot;
    const shifted = unshiftCarried(partial);
    expect(shifted.objects["key-light"]?.location).toEqual([
      expect.closeTo(1.2, 6),
      expect.closeTo(-0.1, 6),
      expect.closeTo(2.6, 6),
    ]);
    expect(shifted.objects["shape-cube"]).toBeUndefined();
  });
});
