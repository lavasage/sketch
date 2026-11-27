/** 统一分步练习工作区使用的本机连接器数据。 */
import type { HomeworkImageState } from "../homework-image";
import type { IntentOption, ScoreReport, SetupReport } from "../course/practice-score";
import type { PracticeSource } from "./practice-source";
import type { HomeworkEntry } from "../blender-classroom-live";

export type { HomeworkImageState, IntentOption, ScoreReport, SetupReport };

/** 课程单元 ID，与课程清单 `units[].id` 一致。 */
export type UnitId =
  "studio" | "composition" | "perspective" | "structure" | "light" | "material" | "space" | "creation";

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
  stepId: string;
  creation?: { theme: string; reflection?: string };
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
};

/** 一次检查的结果。 */
export type CheckResult = {
  homework: HomeworkEntry;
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
};

/** 图上标记：点或矩形，坐标归一化到图片宽高（0–1，左上为原点）。 */
export type ImageMark = {
  label: string;
  kind: "point" | "rect";
  at: [number, number];
  size?: [number, number];
};

export interface ExerciseBackend {
  open(lessonId: string): Promise<AttemptRef>;
  check(request: CheckRequest): Promise<CheckResult>;
  retake(request: StepCaptureRequest): Promise<StepCapture>;
  restoreCapture(request: StepCaptureRequest): Promise<StepCapture | undefined>;
}
