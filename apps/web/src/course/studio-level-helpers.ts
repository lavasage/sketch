import { requestLocal, type HomeworkEntry, type ViewportStatus } from "../blender-classroom-live";
import doc from "../../../../docs/design/levels/studio-frame.levels.json";
import modelingDoc from "../../../../docs/design/levels/modeling.levels.json";
import { scoreFrameLevel, type FrameSnapshot } from "../frame-scoring";
import { structureLevels } from "./structure-levels";
import type { GuideLevel } from "./practice-score";

/**
 * 「拍一张」只读指令名尚未在协议 v0.2 定稿（Dev-Blender 待交），暂集中在 CAPTURE_VIEW_COMMAND。
 * 未实现时连接器回 `unsupported_command`，页面给明确提示，不拿样例画面冒充学生作品。
 */
export const CAPTURE_VIEW_COMMAND = "capture_view" as const;
export const MAX_CAPTURES = 3;
export const STUDIO_JUDGE_KEY = "sketch.judge.studio-01-walk-around";

export type View = {
  commandId?: string;
  viewRotation: [number, number, number, number];
  viewLocation: [number, number, number];
  viewDistance: number;
  viewPerspective?: string;
};

export type LevelConfig = {
  id: string;
  courseUnit: string;
  title: string;
  goal: string;
  durationSec: number;
  skills: string[];
  hints: Array<{ text: string }>;
  feedback: Array<{ minScore: number; text: string }>;
  start: Record<string, unknown>;
  [key: string]: unknown;
};

export type LessonAttempt = {
  attemptId: string;
  state: string;
  lessonId?: string;
  unit?: string;
  practiceSource?: "preset" | "composition" | "previous-lesson";
  views?: View[];
  initialSnapshot?: FrameSnapshot | null;
};

export type Capture = { commandId: string; view: View };

export type LevelState = {
  captures: Capture[];
  snapshot?: FrameSnapshot | undefined;
  grade?: ReturnType<typeof scoreFrameLevel> | undefined;
  notice: string;
  error: string;
  /** 本关作业（连接器按关卡读回）与最近一次存作业的结果说明。 */
  homework?: HomeworkEntry[] | undefined;
  homeworkNote?: string | undefined;
};

export type Receipt = {
  state: "queued" | "running" | "failed" | "succeeded";
  error?: { code: string; message: string };
  result?: { view?: View; snapshot?: FrameSnapshot };
};

export type StepReceipt = {
  stepId: string;
  passed: boolean;
  levelPassed: boolean;
  commandId: string;
  gaps: string[];
  pending: string[];
};

export type ViewReport = {
  status?: ViewportStatus | undefined;
  detached: boolean;
  docked: boolean;
};

export type LevelReveal = { work: string; image: string; caption: string };

export const emptyState: LevelState = { captures: [], notice: "", error: "" };

export const studioDoc = doc as unknown as {
  template: { objects: Record<string, unknown> };
  levels: LevelConfig[];
};

export const placeDoc = modelingDoc as unknown as { levels: LevelConfig[] };

export const compositionLessons = new Set([
  "composition-00-place",
  "composition-01-how-big",
  "composition-02-where",
]);

const lessonOrder = [
  "composition-00-place",
  "composition-01-how-big",
  "composition-02-where",
  "studio-01-walk-around",
];

export function resolveUnitLevels(unitId: string): LevelConfig[] {
  if (unitId === "structure") return structureLevels() as unknown as LevelConfig[];
  const owned = [
    ...placeDoc.levels.filter((level) => level.courseUnit === unitId),
    ...studioDoc.levels.filter((level) => level.courseUnit === unitId),
  ];
  return owned.sort((left, right) => {
    const leftOrder = lessonOrder.indexOf(left.id);
    const rightOrder = lessonOrder.indexOf(right.id);
    return (leftOrder < 0 ? 99 : leftOrder) - (rightOrder < 0 ? 99 : rightOrder);
  });
}

export function structureSourceLine(source: LessonAttempt["practiceSource"]): string {
  if (source === "preset") return "这次用的是预置台面，不是你的构图作业。";
  if (source === "composition") return "这次从你通过的构图作业接着做。";
  if (source === "previous-lesson") return "这次接着上一关的作品。";
  return "";
}

export function savedCaptures(views: readonly View[] = []): Capture[] {
  return views
    .flatMap((view) => (view.commandId ? [{ commandId: view.commandId, view }] : []))
    .slice(-MAX_CAPTURES);
}

export function levelReveal(level: LevelConfig): LevelReveal | undefined {
  const reveal = level["reveal"];
  if (!reveal || typeof reveal !== "object") return undefined;
  const record = reveal as { work?: unknown; image?: unknown; caption?: unknown };
  if (typeof record.work !== "string" || typeof record.image !== "string") return undefined;
  return {
    work: record.work,
    image: record.image,
    caption: typeof record.caption === "string" ? record.caption : "",
  };
}

export function feedbackFor(level: LevelConfig, score: number): string {
  const list = Array.isArray(level.feedback) ? level.feedback : [];
  if (list.length === 0) return "";
  const tiers = [...list].sort((a, b) => b.minScore - a.minScore);
  return tiers.find((tier) => score >= tier.minScore)?.text ?? tiers.at(-1)?.text ?? "";
}

export function guideLevel(current: LevelConfig): GuideLevel | undefined {
  if (!current.setup && !current.adjust && !current.intents && !current.steps) return undefined;
  return current as unknown as GuideLevel;
}

export async function waitForReceipt(attemptId: string, commandId: string) {
  const deadline = Date.now() + 20_000;
  let receipt = await requestLocal<Receipt>(
    `/attempts/${encodeURIComponent(attemptId)}/commands/${commandId}`,
  );
  while (receipt.state === "queued" || receipt.state === "running") {
    if (Date.now() >= deadline) throw new Error("仍在等待 Blender。请查看 Blender 窗口后重试。");
    await new Promise<void>((resolve) => window.setTimeout(resolve, 400));
    receipt = await requestLocal<Receipt>(
      `/attempts/${encodeURIComponent(attemptId)}/commands/${commandId}`,
    );
  }
  return receipt;
}
