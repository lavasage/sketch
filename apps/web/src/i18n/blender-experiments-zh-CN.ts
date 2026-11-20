import { experimentDefaults, type ExperimentValues } from "../blender-experiment-scene";
import type { LessonId } from "./blender-zh-CN";

type Slider = {
  key: keyof ExperimentValues;
  label: string;
  unit: string;
  min: number;
  max: number;
  step: number;
  precision?: number;
};

type Experiment = {
  sceneLabel: string;
  question: string;
  choices: readonly string[];
  correct: number;
  controls: readonly Slider[];
  direction: string;
  ready: (values: ExperimentValues) => boolean;
  explanation: string;
};

export const experiments: Record<LessonId, Experiment> = {
  volume: {
    sceneLabel: "同一组方体、球体和圆柱",
    question: "从更高处俯看时，圆柱顶面看起来会怎样？",
    choices: ["椭圆更扁", "椭圆更接近圆", "顶面轮廓不变"],
    correct: 1,
    controls: [{ key: "elevation", label: "俯视角度", unit: "°", min: 6, max: 52, step: 1 }],
    direction: "把俯视角度从 12° 调到至少 24°，切回初始画面对照。",
    ready: (values) => values.elevation >= 24,
    explanation: "俯视角度变大时，圆柱顶面看起来更接近圆。形体的尺寸和体积保持一致。",
  },
  perspective: {
    sceneLabel: "近处的棕色方体和远处的浅色方体一样大",
    question: "固定相机距离，只加大焦距，两方体的相对大小会怎样？",
    choices: ["近方体相对变大", "远方体相对变大", "保持原来的比例"],
    correct: 2,
    controls: [
      { key: "focal", label: "焦距", unit: " mm", min: 23, max: 60, step: 1 },
      {
        key: "distance",
        label: "相机距离",
        unit: " m",
        min: 4.5,
        max: 10,
        step: 0.5,
        precision: 1,
      },
    ],
    direction: "相机距离保持在 7 m，只改变焦距。再把焦距复位，试试改变相机距离。",
    ready: (values) =>
      values.focal > experimentDefaults.focal && values.distance === experimentDefaults.distance,
    explanation: "焦距改变取景范围，同一机位下近远比例保持不变。相机靠近时，近物比远物放大得更多。",
  },
  light: {
    sceneLabel: "同一组方体和球体",
    question: "主光从左侧移到右侧后，地面的投影往哪边偏？",
    choices: ["转向左侧", "转向右侧", "停在原位置"],
    correct: 0,
    controls: [
      {
        key: "lightX",
        label: "主光横向位置",
        unit: " m",
        min: -5,
        max: 5,
        step: 0.5,
        precision: 1,
      },
    ],
    direction: "把主光移到 +2.0 m 或更右，观察方体受光面和地面投影。",
    ready: (values) => values.lightX >= 2,
    explanation: "主光移到右侧，投影转向背光的左侧。球面朝向连续改变，受光到背光的过渡也更连续。",
  },
  material: {
    sceneLabel: "同色同形的两颗球，右球粗糙度固定为 0.75",
    question: "只提高左球的粗糙度，高光会怎样？",
    choices: ["更集中、边缘更硬", "更宽、边缘更柔", "保持同样的宽度和边缘"],
    correct: 1,
    controls: [
      {
        key: "roughness",
        label: "左球粗糙度",
        unit: "",
        min: 0.1,
        max: 0.9,
        step: 0.05,
        precision: 2,
      },
    ],
    direction: "把左球从 0.15 调到 0.55 以上，比较两球和初始画面的高光。",
    ready: (values) => values.roughness >= 0.55,
    explanation: "较高的粗糙度把反射分散到更宽的范围，因此高光较宽、较柔，峰值也会变低。",
  },
};
