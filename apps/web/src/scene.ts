import type { Scene } from "@sketch/scene-schema";

// 资料库「结构线／明暗体块」图层的基础场景；文案只保留场景自身的默认命名。
export function createBlankScene(): Scene {
  return {
    schemaVersion: 1,
    meta: { title: "未命名构成" },
    objects: {},
    rootOrder: [],
    materials: {},
    lights: {
      key: {
        id: "key",
        name: "主光",
        type: "directional",
        role: "key",
        intensity: 2.5,
        temperatureKelvin: 5600,
        position: [4, 7, 3],
        castShadow: true,
      },
    },
    cameras: {
      landscape: {
        bookmarks: [
          {
            id: "wide",
            name: "横幅构图",
            position: [5, 4, 7],
            target: [0, 0.5, 0],
            focalLengthMm: 35,
          },
        ],
        activeCameraId: "wide",
      },
      portrait: {
        bookmarks: [
          {
            id: "tall",
            name: "竖幅构图",
            position: [5, 4, 7],
            target: [0, 0.5, 0],
            focalLengthMm: 42,
          },
        ],
        activeCameraId: "tall",
      },
    },
    environment: { bg: { kind: "solid", color: "#deddd6" }, ground: { enabled: true } },
    renderSettings: { mode: "mono", shadow: "soft", exposure: 0 },
  };
}
