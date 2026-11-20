import type { Material, PrimitiveType, Scene, SceneObject, Transform } from "@sketch/scene-schema";
import type { LessonId } from "./i18n/blender-zh-CN";
import { createBlankScene } from "./scene";

export const experimentDefaults = {
  elevation: 12,
  focal: 35,
  distance: 7,
  lightX: -3.5,
  roughness: 0.15,
};

export type ExperimentValues = typeof experimentDefaults;
type Position = Transform["position"];

const target: Position = [0, 0.22, 0];

function primitive(
  id: string,
  type: PrimitiveType,
  position: Position,
  materialId: string,
  scale: Position = [1, 1, 1],
): SceneObject {
  return {
    id,
    name: id,
    kind: "primitive",
    primitive: { type, params: {} },
    transform: { position, rotation: [0, 0, 0], scale },
    materialId,
    visible: true,
    locked: true,
  };
}

function surface(id: string, baseColor: string, roughness: number): Material {
  return {
    id,
    name: id,
    mode: "full",
    baseColor,
    roughness,
    metalness: 0.02,
    emissive: "#000000",
    opacity: 1,
  };
}

function placeCamera(scene: Scene, position: Position, focalLengthMm: number, aim = target) {
  scene.cameras.landscape = {
    activeCameraId: "experiment",
    bookmarks: [{ id: "experiment", name: "实验相机", position, target: aim, focalLengthMm }],
  };
}

export const perspectiveDepth = 1.6;

export function createExperimentScene(lesson: LessonId, values: ExperimentValues): Scene {
  const scene = createBlankScene();
  scene.environment = {
    bg: { kind: "solid", color: "#30322f" },
    ground: { enabled: false },
  };
  scene.renderSettings.mode = "full";
  scene.materials = {
    floor: surface("floor", "#77756c", 0.94),
    clay: surface("clay", "#beb6a3", 0.68),
  };
  scene.lights.key = {
    id: "key",
    name: "主光",
    type: "directional",
    role: "key",
    intensity: 2.8,
    temperatureKelvin: 5500,
    position: [-3.5, 4.5, 5.2],
    castShadow: true,
  };
  const objects = [primitive("floor", "plane", [0, -0.56, 0], "floor", [65, 1, 65])];

  switch (lesson) {
    case "volume": {
      const elevation = (values.elevation * Math.PI) / 180;
      const radius = 6.6 * Math.cos(elevation);
      placeCamera(
        scene,
        [radius * 0.25, target[1] + 6.6 * Math.sin(elevation), radius * 0.968],
        37,
      );
      objects.push(
        primitive("box", "box", [-1.35, -0.06, 0], "clay"),
        primitive("sphere", "sphere", [0, 0, 0], "clay"),
        primitive("cylinder", "cylinder", [1.35, -0.06, 0], "clay"),
      );
      break;
    }
    case "perspective":
      placeCamera(scene, [0, 0.28, values.distance], values.focal, [0, 0.28, 0]);
      scene.materials.near = surface("near", "#c49c73", 0.66);
      objects.push(
        primitive("near", "box", [-0.83, -0.06, perspectiveDepth], "near"),
        primitive("far", "box", [0.8, -0.06, -perspectiveDepth], "clay"),
      );
      break;
    case "light":
      placeCamera(scene, [1.3, 2.7, 5.7], 34);
      scene.lights.key.position = [values.lightX, 3.1, 4.1];
      scene.lights.key.intensity = 3.5;
      objects.push(
        primitive("box", "box", [-0.72, -0.06, 0], "clay"),
        primitive("sphere", "sphere", [0.82, 0, 0.25], "clay"),
      );
      break;
    case "material":
      placeCamera(scene, [0, 1.05, 4.7], 39);
      scene.lights.key.position = [0, 3.3, 4.2];
      scene.lights.key.intensity = 4.4;
      scene.materials.trial = surface("trial", "#465f65", values.roughness);
      scene.materials.reference = surface("reference", "#465f65", 0.75);
      objects.push(
        primitive("trial", "sphere", [-0.76, 0, 0], "trial"),
        primitive("reference", "sphere", [0.76, 0, 0], "reference"),
      );
      break;
  }

  scene.objects = Object.fromEntries(objects.map((object) => [object.id, object]));
  scene.rootOrder = objects.map((object) => object.id);
  return scene;
}
