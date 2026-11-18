import type { Scene } from "@sketch/scene-schema";
import { copy } from "./i18n/zh-CN";

export function createBlankScene(): Scene {
  return {
    schemaVersion: 1,
    meta: { title: copy.untitled },
    objects: {},
    rootOrder: [],
    materials: {},
    lights: {
      key: {
        id: "key",
        name: copy.keyLight,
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
            name: copy.landscape,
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
            name: copy.portrait,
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
