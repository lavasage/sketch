import { SceneSchema, type PrimitiveType, type Scene } from "@sketch/scene-schema";
import { createRoot } from "react-dom/client";
import { SceneViewport } from "../src/index";

const shapes: PrimitiveType[] = [
  "box",
  "sphere",
  "cylinder",
  "cone",
  "pyramid",
  "torus",
  "capsule",
  "hemisphere",
  "wedge",
  "plane",
];

const monoColors = ["#b98a72", "#6c99ab", "#b9aa80", "#8f7fa8", "#7fae8b"];

export const galleryScene: Scene = SceneSchema.parse({
  schemaVersion: 1,
  meta: { title: "形体回归页" },
  objects: Object.fromEntries(
    shapes.map((type, index) => {
      const id = `shape-${type}`;
      const column = index % 5;
      const row = Math.floor(index / 5);
      return [
        id,
        {
          id,
          name: type,
          kind: "primitive",
          primitive: { type, params: {} },
          transform: {
            position: [(column - 2) * 1.55, 0.55, (row - 0.5) * 2.4],
            rotation: [0, 0, 0],
            scale: [1, 1, 1],
          },
          materialId: index % 2 === 0 ? `material-${index % 5}` : `material-full-${index % 5}`,
          visible: true,
          locked: false,
        },
      ];
    }),
  ),
  rootOrder: shapes.map((type) => `shape-${type}`),
  lights: {
    key: {
      id: "key",
      name: "主光",
      type: "directional",
      role: "key",
      intensity: 2.2,
      temperatureKelvin: 6500,
      position: [6, 9, 4],
      castShadow: true,
    },
    fill: {
      id: "fill",
      name: "补光",
      type: "point",
      role: "fill",
      intensity: 22,
      temperatureKelvin: 5200,
      position: [-5, 3.2, 4],
      castShadow: false,
    },
    rim: {
      id: "rim",
      name: "轮廓光",
      type: "spot",
      role: "rim",
      intensity: 28,
      temperatureKelvin: 4000,
      position: [0, 6.5, -6],
      castShadow: true,
    },
  },
  materials: Object.fromEntries(
    monoColors.flatMap((color, index) => [
      [
        `material-${index}`,
        { id: `material-${index}`, name: `单色 ${index}`, mode: "mono", color, valueStep: 3 },
      ],
      [
        `material-full-${index}`,
        {
          id: `material-full-${index}`,
          name: `完整 ${index}`,
          mode: "full",
          baseColor: color,
          roughness: 0.35,
          metalness: 0.45,
          emissive: "#000000",
          opacity: 1,
        },
      ],
    ]),
  ),
  cameras: {
    landscape: {
      bookmarks: [
        {
          id: "landscape-main",
          name: "横向主视角",
          position: [7.5, 5.4, 9.2],
          target: [0, 0.4, 0],
          focalLengthMm: 40,
        },
      ],
      activeCameraId: "landscape-main",
    },
    portrait: {
      bookmarks: [
        {
          id: "portrait-main",
          name: "纵向主视角",
          position: [6, 5.4, 10],
          target: [0, 0.4, 0],
          focalLengthMm: 35,
        },
      ],
      activeCameraId: "portrait-main",
    },
  },
  environment: { bg: { kind: "solid", color: "#2b333d" }, ground: { enabled: true } },
  renderSettings: { mode: "full", shadow: "soft", exposure: 1 },
});

const root = document.getElementById("root");
if (!root) throw new Error("Gallery mount element missing");
createRoot(root).render(
  <div style={{ width: "100%", height: "100%" }}>
    <SceneViewport scene={galleryScene} />
  </div>,
);
