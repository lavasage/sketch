/**
 * 练习页的前端架构契约（Leader，2026-11-23）。
 *
 * 所有计划中的练习页都只依赖这里的类型与 `ExerciseBackend` 接口：
 * - 页面组件按 `ExercisePlan` 渲染，不关心数据来自真机还是样例；
 * - 蓝图页用 `createMockBackend` 跑样例，开发接入时实现同一接口（`createLiveBackend`）替换；
 * - 新能力先在 `BackendCapability` 里登记，页面用它显示「待接入」，不写死开发进度。
 *
 * 结果类型与现有判分对齐：`ScoreReport`、`IntentOption` 来自 `course/practice-score`，
 * 作业图状态来自 `homework-image`。不要另起一套同义类型。
 */
import type { HomeworkImageState } from "../homework-image";
import type { IntentOption, ScoreReport, SetupReport } from "../course/practice-score";
import type { PracticeSource } from "./practice-source";

export type { HomeworkImageState, IntentOption, ScoreReport, SetupReport };

/** 课程单元 ID，与课程清单 `units[].id` 一致。 */
export type UnitId =
  "studio" | "composition" | "perspective" | "structure" | "light" | "material" | "space" | "creation";

/**
 * 练习类型决定页面骨架。同一类型的练习共用一个页面组件，差别只在 `ExercisePlan` 的数据里。
 * - `view-capture`：换视角拍几张（走进画室）
 * - `setup-adjust`：按参数摆放 → 选意图 → 微调 → 检查（构图、空间遮挡）
 * - `modeling-steps`：建模步骤卡，一步一检查（结构、摆方盒、摆三层）
 * - `perspective`：在回图上叠消失线，判一点／两点／三点透视
 * - `annotate`：在回图上点选或圈出区域（三大面、标三层）
 * - `param-compare`：只改一个参数，前后两张并排（光的种类、强度、材质、景深）
 * - `preset-match`：选一种真实光源预设，对照参考照片调到一致
 * - `reflect`：只写一句话加自评（正交对照、配材质、《公牛图》反向练习的说明部分）
 */
export type ExerciseKind =
  | "view-capture"
  | "setup-adjust"
  | "modeling-steps"
  | "perspective"
  | "annotate"
  | "param-compare"
  | "preset-match"
  | "reflect";

/**
 * 页面需要后端提供的能力。登记在这里，蓝图页据此显示「待接入」并列出接口名。
 * 已有能力（open、check、capture、homework、answer）不列。
 */
export type BackendCapability =
  | "snapshot.edges" // 快照给出立方体的棱（世界坐标），供网页投影消失线
  | "snapshot.lights" // 快照给出每盏灯的类型、强度、颜色、大小
  | "snapshot.materials" // 快照给出学生物体的材质参数（基础色明度、粗糙度、金属度、透射）
  | "snapshot.dof" // 快照给出相机景深（开关、对焦物体、光圈）
  | "snapshot.primitives" // 快照给出台面上基本体的个数与类型（《公牛图》反向练习）
  | "command.applyLightPreset" // 新指令：按预设切换灯光种类、方向、强度、色温
  | "command.duplicateObject" // 新指令：为对照练习复制一份物体（材质 A/B）
  | "ledger.selection" // 能力账本记录点选物体与视图切换（认一认）
  | "answer.marks" // 作答接口保存图上标记（归一化坐标）
  | "image.pairs"; // 作业接口返回同一轮的前后两张图

/** 打开练习后的引用，同一单元的多关可以共用一份 attempt。 */
export type AttemptRef = {
  attemptId: string;
  lessonId: string;
  /** 来源：学生上一单元的作品，还是预置台面（预置不冒充学生作品）。 */
  source: "student-work" | "preset";
  /** 连接器给出的起点。页面用它写「承接上一关／承接构图／预置示范」。 */
  practiceSource?: PracticeSource;
};

/** 一次检查的请求。字段与连接器协议 v0.3 的 read_scene 一致。 */
export type CheckRequest = {
  attemptId: string;
  lessonId: string;
  /** 单组意图是字符串，两组意图按顺序给数组。 */
  intentId?: string | string[];
  /** 建模步骤卡的当前步；整关检查不带。 */
  stepId?: string;
  /** 仅「摆静物」类关卡：显示目标轮廓的角色；空数组关闭，省略保持。 */
  goalGhost?: { roles: string[] };
  creation?: { theme: string; reflection?: string };
  /** param-compare：这一张是对照的哪一边。 */
  side?: "before" | "after";
  /** 标三层：三处标记都点完才允许把这一关记成通过。 */
  marksReady?: boolean;
  annotation?: { commandId: string; frameId: string; marks: ImageMark[] };
};

export type StepCaptureRequest = Pick<CheckRequest, "attemptId" | "lessonId"> & {
  stepId: string;
  annotate: boolean;
};

export type StepCapture = {
  attemptId: string;
  commandId: string;
  capturedAt?: string;
  image: ExerciseImage;
  frameId?: string;
  annotationMissing?: string[];
};

/** 作业图：分数先回，图片异步渲染。 */
export type ExerciseImage = {
  state: HomeworkImageState;
  url?: string;
  /** 透视等需要叠画时，图片对应的相机内参与投影后的线段（归一化 0–1，左下为原点）。 */
  overlay?: OverlayLine[];
};

export type OverlayLine = {
  /** 线段所属的一组平行边，用于着色和判断收拢方向。 */
  group: string;
  from: [number, number];
  to: [number, number];
};

/** 一次检查的结果。 */
export type CheckResult = {
  homeworkId: string;
  checkedAt: string;
  setup?: SetupReport;
  score?: ScoreReport;
  image: ExerciseImage;
  annotation?: Pick<NonNullable<CheckRequest["annotation"]>, "frameId" | "marks">;
  /** 机器读不出、要看图核对的项，例如陶罐口腔、书脊倒角。页面显示「待图证」，不算通过。 */
  imageOnly?: Array<{ id: string; label: string; view?: string }>;
  /** 「认一认」读到的物体名字，用来对照大纲。 */
  names?: string[];
  /** 「认一认」这一次点中了哪一件。没有选中时 selected 为 false。 */
  recognition?: { message: string; selected: boolean; names: string[] };
  /** 这一次快照里和对照有关的参数读数。 */
  readings?: Record<string, string | number | boolean | null>;
};

/** 图上标记：点或矩形，坐标归一化到图片宽高（0–1，左上为原点）。 */
export type ImageMark = {
  label: string;
  kind: "point" | "rect";
  at: [number, number];
  size?: [number, number];
};

/** 作答类型，与 `/answers` 的 kind 一致；`marks` 是图上标记。 */
export type AnswerKind = "look" | "predict" | "reflect" | "transfer" | "marks";

export type AnswerPayload =
  | { kind: "look" | "predict" | "transfer"; choice: number; answer?: number }
  | { kind: "reflect"; text: string; selfCheck: number[] }
  | { kind: "marks"; homeworkId: string; marks: ImageMark[] };

/** 光源预设（光影「模拟真实光源」）。灯光参数由 Dev-Blender 定，这里只定页面需要的字段。 */
export type LightPreset = {
  id: string;
  label: string;
  description: string;
  /** 参考照片，学生对照它调。 */
  reference?: string;
};

/** 刷新页面时从连接器恢复的练习与最近一次作业。 */
export type RestoredExercise = {
  attempt?: AttemptRef;
  result?: CheckResult;
  pair?: { before?: ExerciseImage; after?: ExerciseImage };
};

/**
 * 练习后端。蓝图用样例实现，开发接入时实现同一接口。
 * 所有方法失败时抛 Error，message 是给学生看的中文。
 */
export interface ExerciseBackend {
  readonly mode: "mock" | "live";
  /** 后端已具备的能力。页面对缺失的能力显示「待接入」。 */
  readonly capabilities: ReadonlySet<BackendCapability>;
  open(lessonId: string): Promise<AttemptRef>;
  /** 刷新或切回页面时恢复已有连接尝试与归档作业。 */
  restore?(lessonId: string): Promise<RestoredExercise | undefined>;
  check(request: CheckRequest): Promise<CheckResult>;
  /** 渲染中的作业图，轮询直到 ready 或 preview。 */
  refreshImage(homeworkId: string): Promise<ExerciseImage>;
  /** 拍一张（view-capture）。 */
  capture?(attemptId: string): Promise<{ captured: number; image: ExerciseImage }>;
  retake?(request: StepCaptureRequest): Promise<StepCapture>;
  restoreCapture?(request: StepCaptureRequest): Promise<StepCapture | undefined>;
  saveAnswer(questionId: string, payload: AnswerPayload): Promise<void>;
  /** 光影预设：需要 `command.applyLightPreset`。 */
  applyLightPreset?(attemptId: string, presetId: string): Promise<void>;
}
