import { useEffect, useMemo, useRef, useState } from "react";
import {
  archiveHomework,
  listHomework,
  localConnectorBase,
  requestLocal,
  submitOutcome,
  type HomeworkEntry,
  type ViewportStatus,
} from "../blender-classroom-live";
import {
  anyRendering,
  imageDetail,
  imageLabel,
  originalShotOf,
  savedNote,
  shotSourceLabel,
} from "../homework-image";
import { useRenderWatch } from "../render-watch";
import {
  blockingDiagnosis,
  receiptError,
  type ConnectionStatus,
  type Diagnosis,
} from "../connection-diagnosis";
import doc from "../../../../docs/design/levels/studio-frame.levels.json";
import modelingDoc from "../../../../docs/design/levels/modeling.levels.json";
import {
  applyFramePatch,
  resolveFrameLevel,
  scoreFrameLevel,
  type FrameLevel,
  type FrameSnapshot,
} from "../frame-scoring";
import { findSkill, imageForCourseImage, type Unit } from "./course-data";
import { BlenderViewportStage, viewportStatusLine, type StageTab } from "./blender-viewport";
import { LocalImage } from "./local-image";
import { recognizeSelection } from "../exercises/scene-names";
import { PracticeGuide, type StepCheckInput } from "./practice-guide";
import { structureLevels } from "./structure-levels";
import {
  intentResultLine,
  readLevelIntent,
  scorePractice,
  type GuideLevel,
  type ScoreReport,
} from "./practice-score";
import { recordScoreEvidence } from "./knowledge";
import { rememberStepHomework } from "./step-progress";
import { ToolHintList } from "./tool-tray";

/**
 * 「走进画室」「构图」单元的实练框架。
 *
 * 连接与关卡契约：
 * - 按 `POST /attempts` 的可选 `lessonId` 开对应副本，`GET /status?lessonId=` 取那一槽的当前练习；
 * - 判分口径按回执里的 `unit`（studio／composition）分，不按 `templateId`（三份副本都是 light）；
 * - 一次观察 = 一张「拍一张」回执；按回执 ID 去重，0/3 到 3/3 都来自真实回执，不伪造。
 *
 * 「拍一张」只读指令名尚未在协议 v0.2 定稿（Dev-Blender 待交），暂集中在 CAPTURE_VIEW_COMMAND。
 * 未实现时连接器回 `unsupported_command`，页面给明确提示，不拿样例画面冒充学生作品。
 */

const CAPTURE_VIEW_COMMAND = "capture_view" as const;
const MAX_CAPTURES = 3;

type View = {
  commandId?: string;
  viewRotation: [number, number, number, number];
  viewLocation: [number, number, number];
  viewDistance: number;
  viewPerspective?: string;
};

type LevelConfig = {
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

type LessonAttempt = {
  attemptId: string;
  state: string;
  lessonId?: string;
  unit?: string;
  practiceSource?: "preset" | "composition" | "previous-lesson";
  views?: View[];
  initialSnapshot?: FrameSnapshot | null;
};

function structureSourceLine(source: LessonAttempt["practiceSource"]): string {
  if (source === "preset") return "这次用的是预置台面，不是你的构图作业。";
  if (source === "composition") return "这次从你通过的构图作业接着做。";
  if (source === "previous-lesson") return "这次接着上一关的作品。";
  return "";
}

type Capture = { commandId: string; view: View };

function savedCaptures(views: readonly View[] = []): Capture[] {
  return views
    .flatMap((view) => (view.commandId ? [{ commandId: view.commandId, view }] : []))
    .slice(-MAX_CAPTURES);
}

type LevelState = {
  captures: Capture[];
  snapshot?: FrameSnapshot | undefined;
  grade?: ReturnType<typeof scoreFrameLevel> | undefined;
  notice: string;
  error: string;
  /** 本关作业（连接器按关卡读回）与最近一次存作业的结果说明。 */
  homework?: HomeworkEntry[] | undefined;
  homeworkNote?: string | undefined;
};

const emptyState: LevelState = { captures: [], notice: "", error: "" };

const studioDoc = doc as unknown as {
  template: { objects: Record<string, unknown> };
  levels: LevelConfig[];
};
const placeDoc = modelingDoc as unknown as { levels: LevelConfig[] };
const compositionLessons = new Set([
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

function levelReveal(
  level: LevelConfig,
): { work: string; image: string; caption: string } | undefined {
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

function feedbackFor(level: LevelConfig, score: number): string {
  const list = Array.isArray(level.feedback) ? level.feedback : [];
  if (list.length === 0) return "";
  const tiers = [...list].sort((a, b) => b.minScore - a.minScore);
  return tiers.find((tier) => score >= tier.minScore)?.text ?? tiers.at(-1)?.text ?? "";
}

type Receipt = {
  state: "queued" | "running" | "failed" | "succeeded";
  error?: { code: string; message: string };
  result?: { view?: View; snapshot?: FrameSnapshot };
};

async function waitForReceipt(attemptId: string, commandId: string) {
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

export function StudioLevel({
  unit,
  onLessonChange,
}: {
  unit: Unit;
  sound?: boolean;
  onLessonChange?: (lessonId: string) => void;
}) {
  const levels = useMemo(() => {
    if (unit.id === "structure") return structureLevels() as unknown as LevelConfig[];
    const owned = [
      ...placeDoc.levels.filter((level) => level.courseUnit === unit.id),
      ...studioDoc.levels.filter((level) => level.courseUnit === unit.id),
    ];
    return owned.sort((left, right) => {
      const leftOrder = lessonOrder.indexOf(left.id);
      const rightOrder = lessonOrder.indexOf(right.id);
      return (leftOrder < 0 ? 99 : leftOrder) - (rightOrder < 0 ? 99 : rightOrder);
    });
  }, [unit.id]);
  const [levelIndex, setLevelIndex] = useState(0);
  const level = levels[levelIndex];
  const [byLevel, setByLevel] = useState<Record<string, LevelState>>({});
  const [attempts, setAttempts] = useState<Record<string, LessonAttempt>>({});
  const [pending, setPending] = useState<"opening" | "capturing" | undefined>();
  const [structureNote, setStructureNote] = useState("");
  // 独立窗口主架构：右侧默认停在「示范与回图」，学生自己的画面优先。
  const [stageTab, setStageTab] = useState<StageTab>("media");
  const [identifyFeedback, setIdentifyFeedback] = useState("");
  const [pickedPhoto, setPickedPhoto] = useState<number>();
  const [pickedFront, setPickedFront] = useState<string>();
  const [pickedCue, setPickedCue] = useState<string>();
  const [optionalNote, setOptionalNote] = useState("");
  /** P0-38：/status 的连接增量（commands／target／legacy／conflict），用来在发指令前诊断。 */
  const [connection, setConnection] = useState<ConnectionStatus>();
  const [block, setBlock] = useState<Diagnosis>();
  /** 右栏「我的画面」用：这一次检查的实机原图与偏差，刷新后仍在作业条里。 */
  const [receipt, setReceipt] = useState<{
    stepId: string;
    passed: boolean;
    levelPassed: boolean;
    commandId: string;
    gaps: string[];
    pending: string[];
  }>();
  /** 右栏面板：对照示范 / 我的画面。 */
  const [mediaPanel, setMediaPanel] = useState<"demo" | "mine">("demo");
  /** 视窗回执：左栏状态句与右栏顶栏读同一份。 */
  const [viewReport, setViewReport] = useState<{
    status?: ViewportStatus | undefined;
    detached: boolean;
    docked: boolean;
  }>({ detached: false, docked: false });
  const [shotRetry, setShotRetry] = useState<Record<string, number>>({});
  const quickCheck = useRef<() => void>(() => undefined);
  const judgeKey = "sketch.judge.studio-01-walk-around";

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(judgeKey);
      if (!raw) return;
      const saved = JSON.parse(raw) as {
        photo?: number;
        front?: string;
        cue?: string;
        note?: string;
        feedback?: string;
      };
      if (typeof saved.photo === "number") setPickedPhoto(saved.photo);
      if (typeof saved.front === "string") setPickedFront(saved.front);
      if (typeof saved.cue === "string") setPickedCue(saved.cue);
      if (typeof saved.note === "string") setOptionalNote(saved.note);
      if (typeof saved.feedback === "string") setIdentifyFeedback(saved.feedback);
    } catch {
      // 读不到上次判断时，学生可以重新点选。
    }
  }, [judgeKey]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        judgeKey,
        JSON.stringify({
          photo: pickedPhoto,
          front: pickedFront,
          cue: pickedCue,
          note: optionalNote,
          feedback: identifyFeedback,
        }),
      );
    } catch {
      // 写不进时，这一页上的选择仍然在。
    }
  }, [judgeKey, pickedPhoto, pickedFront, pickedCue, optionalNote, identifyFeedback]);

  const state = (level && byLevel[level.id]) || emptyState;
  const attempt = level ? attempts[level.id] : undefined;
  const attemptReady = attempt?.state === "connected" || attempt?.state === "opening";

  function patch(next: Partial<LevelState>) {
    if (!level) return;
    setByLevel((previous) => ({
      ...previous,
      [level.id]: { ...(previous[level.id] ?? emptyState), ...next },
    }));
  }

  /**
   * 发指令前先看 `/status`（P0-38）：能明确判定「连接器不认识」「目标掉线」「多窗口」
   * 「插件太旧或无法确认」时就不发指令，直接给下一步；老连接器缺字段时放行，交给回执错误码。
   */
  function guard(command: string): Diagnosis | undefined {
    const found = blockingDiagnosis(connection, command);
    if (found) {
      setBlock(found);
      patch({ error: "" });
    }
    return found;
  }

  useEffect(() => {
    setBlock(undefined);
    setReceipt(undefined);
    // 右栏默认停在「我的画面」：这一课的主线是学生的实机画面，没有记录时才退回示范。
    setMediaPanel((state.homework ?? []).length > 0 ? "mine" : "demo");
    if (!level) return;
    onLessonChange?.(level.id);
    let active = true;
    void (async () => {
      try {
        // 同一个 /status 既给这一槽的练习，也给连接增量（§8），不必额外再查一次。
        const status = await requestLocal<ConnectionStatus & { attempt: LessonAttempt | null }>(
          `/status?lessonId=${encodeURIComponent(level.id)}`,
        );
        if (!active) return;
        setConnection(status);
        const found = status.attempt;
        if (!found) return;
        // 老连接器忽略 lessonId 会回默认槽；不把别的单元当成这一关。
        const structureLesson = level.id.startsWith("structure-");
        const sameFamily =
          compositionLessons.has(level.id) ||
          (structureLesson && found.lessonId?.startsWith("structure-"));
        if (found.lessonId && found.lessonId !== level.id && !sameFamily) {
          return;
        }
        setAttempts((previous) => ({ ...previous, [level.id]: found }));
        // 构图三关共用一份副本；结构后一关从上一关的副本打开。进关时都要带 lessonId。
        if ((compositionLessons.has(level.id) || structureLesson) && found.attemptId) {
          void bindLesson(found.attemptId, level.id);
        }
        // 连接器留了 views：刷新或重进后直接恢复「已拍 n/3」，不用重拍。
        const restored = savedCaptures(found.views);
        patch({
          ...(restored.length ? { captures: restored } : {}),
          ...(found.initialSnapshot ? { snapshot: found.initialSnapshot } : {}),
        });
      } catch {
        // 连接器未启动：保持可读页面，等学生点「打开练习」时再给具体提示。
      }
    })();
    return () => {
      active = false;
    };
  }, [level?.id]);

  useEffect(() => {
    if (unit.id !== "structure") return;
    let active = true;
    void Promise.all(
      ["composition-00-place", "composition-01-how-big", "composition-02-where"].map((id) =>
        listHomework(id).catch(() => []),
      ),
    ).then((lists) => {
      if (!active) return;
      const ready = lists.flat().some((item) => item.passed);
      setStructureNote(
        ready ? "" : "还没有一份整关通过的构图作业。可以先用预置台面练；正式课请先回构图交作业。",
      );
    });
    return () => {
      active = false;
    };
  }, [unit.id]);

  async function bindLesson(attemptId: string, lessonId: string) {
    setPending("opening");
    try {
      const commandId = crypto.randomUUID();
      await requestLocal(`/attempts/${encodeURIComponent(attemptId)}/commands`, {
        type: "open_exercise",
        commandId,
        lessonId,
      });
      const receipt = await waitForReceipt(attemptId, commandId);
      if (receipt.state !== "succeeded") throw receiptError(receipt.error);
      setAttempts((previous) => ({
        ...previous,
        [lessonId]: {
          ...(previous[lessonId] ?? { attemptId, state: "connected" }),
          attemptId,
          state: "connected",
          lessonId,
        },
      }));
    } catch (cause) {
      patch({ error: cause instanceof Error ? cause.message : "这一关的镜头没有换过来。" });
    } finally {
      setPending(undefined);
    }
  }

  async function openExercise(restart = false) {
    if (!level) return;
    setPending("opening");
    patch({ error: "", notice: "" });
    try {
      const status = await requestLocal<ConnectionStatus>(
        `/status?lessonId=${encodeURIComponent(level.id)}`,
      );
      setConnection(status);
      const issue = blockingDiagnosis(status, "open_exercise");
      setBlock(issue);
      if (issue) return;

      const created = await requestLocal<LessonAttempt>("/attempts", {
        requestId: crypto.randomUUID(),
        templateId: "light",
        lessonId: level.id,
        ...(restart && attempt ? { restartFromAttemptId: attempt.attemptId } : {}),
      });
      setAttempts((previous) => ({ ...previous, [level.id]: created }));
      const commandId = crypto.randomUUID();
      await requestLocal(`/attempts/${encodeURIComponent(created.attemptId)}/commands`, {
        type: "open_exercise",
        commandId,
        lessonId: level.id,
      });
      const receipt = await waitForReceipt(created.attemptId, commandId);
      if (receipt.state !== "succeeded") throw receiptError(receipt.error);
      const initialSnapshot = created.initialSnapshot ?? receipt.result?.snapshot ?? null;
      setBlock(undefined);
      // 打开后连接器可能刚拉起目标窗口，重读一次连接状态，别拿旧目标拦下一次拍摄。
      try {
        const latest = await requestLocal<ConnectionStatus>(
          `/status?lessonId=${encodeURIComponent(level.id)}`,
        );
        setConnection(latest);
      } catch {
        // 读不到状态不影响已经打开的练习。
      }
      // 回执成功即这一关已连上；后续拍摄按它取视口与快照。
      setAttempts((previous) => ({
        ...previous,
        [level.id]: { ...created, state: "connected", initialSnapshot },
      }));
      patch({
        captures: savedCaptures(created.views),
        grade: undefined,
        snapshot: initialSnapshot ?? undefined,
        // 不写「已嵌入」这类断语：贴没贴上只认视窗回执，左栏按回执显示真实状态。
        notice:
          level.courseUnit === "studio"
            ? "练习已打开。先点选台上静物认一认，再绕静物拍下 3 个观察角度。"
            : "练习已打开。按左侧步骤在右侧 Blender 中操作，每一步做完再点检查。",
      });
      setStageTab("live");
    } catch (cause) {
      patch({ error: cause instanceof Error ? cause.message : "打开练习失败，请重试。" });
    } finally {
      setPending(undefined);
    }
  }

  async function capture() {
    if (!level || !attempt) return;
    if (guard(CAPTURE_VIEW_COMMAND)) return;
    setPending("capturing");
    patch({ error: "", notice: "" });
    try {
      const commandId = crypto.randomUUID();
      await requestLocal<Receipt>(`/attempts/${encodeURIComponent(attempt.attemptId)}/commands`, {
        type: CAPTURE_VIEW_COMMAND,
        commandId,
      });
      const receipt = await waitForReceipt(attempt.attemptId, commandId);
      if (receipt.state !== "succeeded") {
        const code = receipt.error?.code;
        throw new Error(
          code === "unsupported_command"
            ? "当前课堂插件还不支持「拍一张」。请等插件更新后再拍，页面不会用样例顶替你的画面。"
            : receiptError(receipt.error).message,
        );
      }
      const view = receipt.result?.view;
      if (!view) throw new Error("回执里没有视口状态。请更新课堂插件后再拍。");
      // 按回执 ID 去重：同一张回执重复读回不重复计数。
      const nextCaptures = state.captures.some((item) => item.commandId === commandId)
        ? state.captures
        : [...state.captures, { commandId, view }].slice(-MAX_CAPTURES);
      patch({
        captures: nextCaptures,
        ...(receipt.result?.snapshot ? { snapshot: receipt.result.snapshot } : {}),
        notice: `已记下第 ${nextCaptures.length}/${MAX_CAPTURES} 个观察位置。`,
      });
      setBlock(undefined);
    } catch (cause) {
      patch({ error: cause instanceof Error ? cause.message : "读取视口失败，请重新检测连接。" });
    } finally {
      setPending(undefined);
    }
  }

  function guideLevel(current: LevelConfig): GuideLevel | undefined {
    if (!current.setup && !current.adjust && !current.intents && !current.steps) return undefined;
    return current as unknown as GuideLevel;
  }

  async function readScene(request?: {
    intentIds?: string[];
    ghostRoles?: string[];
  }): Promise<{ snapshot: FrameSnapshot; commandId: string }> {
    if (!level || !attempt) throw new Error("先打开练习。");
    if (guard("read_scene")) throw new Error("先到准备页把 Blender 连上。");
    setPending("capturing");
    patch({ error: "", notice: "" });
    try {
      const commandId = crypto.randomUUID();
      const intentId =
        request?.intentIds && request.intentIds.length > 1
          ? request.intentIds
          : request?.intentIds?.[0];
      await requestLocal(`/attempts/${encodeURIComponent(attempt.attemptId)}/commands`, {
        type: "read_scene",
        commandId,
        lessonId: level.id,
        ...(intentId ? { intentId } : {}),
        ...(request?.ghostRoles ? { goalGhost: { roles: request.ghostRoles } } : {}),
      });
      const receipt = await waitForReceipt(attempt.attemptId, commandId);
      if (receipt.state !== "succeeded") throw receiptError(receipt.error);
      const snapshot = receipt.result?.snapshot;
      if (!snapshot) throw new Error("回执里没有场景快照。请更新课堂插件后再检查。");
      patch({ snapshot });
      return { snapshot, commandId };
    } finally {
      setPending(undefined);
    }
  }

  function keepScore(result: ScoreReport, commandId: string) {
    if (!level || !attempt) return;
    const terms = result.terms.map((term) => ({ id: term.id, hit: term.hit }));
    recordScoreEvidence({
      lessonId: level.id,
      attemptId: attempt.attemptId,
      commandId,
      passed: result.passed,
      terms,
    });
    const advice = result.terms
      .map((term) => term.advice)
      .filter((line): line is string => Boolean(line));
    const line =
      intentResultLine(
        level as unknown as GuideLevel,
        result.passed,
        readLevelIntent(level.id)?.ids ?? [],
      ) ?? (advice.length > 0 ? advice.join(" ") : feedbackFor(level, result.score));
    patch({
      notice: result.passed ? `过关：${line}` : line,
    });
    void saveCheckedHomework(attempt.attemptId, commandId, {
      score: result.score,
      stars: result.stars,
      passed: result.passed,
      terms,
    });
    void submitOutcome(attempt.attemptId, {
      achieved: result.passed,
      score: result.stars,
    }).catch(() => undefined);
  }

  async function checkComposition() {
    if (!level || !attempt) return;
    try {
      const intentIds = readLevelIntent(level.id)?.ids ?? [];
      // 目标轮廓只对摆静物这类带步骤的关卡有效；取景关附带会被连接器整条拒绝。
      const hasGhost = Array.isArray(level.steps) && level.steps.length > 0;
      const roles = hasGhost
        ? (level.setup as { objects?: Array<{ role: string }> } | undefined)?.objects?.map(
            (item) => item.role,
          )
        : undefined;
      const { snapshot, commandId } = await readScene({
        intentIds,
        ...(roles ? { ghostRoles: roles } : {}),
      });
      const catalog = level.id === "composition-00-place" ? placeDoc : studioDoc;
      const result = scorePractice(
        level as unknown as GuideLevel,
        snapshot,
        attempt.initialSnapshot,
        intentIds,
        catalog,
      );
      recordScoreEvidence({
        lessonId: level.id,
        attemptId: attempt.attemptId,
        commandId,
        passed: result.passed,
        terms: result.terms,
      });
      setBlock(undefined);
      const intentLine = intentResultLine(level as unknown as GuideLevel, result.passed, intentIds);
      patch({
        error: "",
        notice: result.passed
          ? `过关：${intentLine ?? feedbackFor(level, result.score)}`
          : (intentLine ?? feedbackFor(level, result.score)),
      });
      // 构图的同次成绩即作业：归档后按关卡读回「我的作业」（P0-25）。
      await saveCheckedHomework(attempt.attemptId, commandId, result);
      void submitOutcome(attempt.attemptId, {
        achieved: result.passed,
        score: result.stars,
      }).catch(() => undefined);
    } catch (cause) {
      patch({ error: cause instanceof Error ? cause.message : "判分失败，请重新检查。" });
    } finally {
      setPending(undefined);
    }
  }

  /**
   * 一次检查对应一份作业；重复存档时沿用检查回执 ID，刷新后也可重试。
   * 归档失败只说明状态，不抹掉分数；作业列表按关卡从连接器重读。
   */
  async function saveCheckedHomework(
    attemptId: string,
    commandId: string,
    result: {
      score: number;
      stars: number;
      passed: boolean;
      terms: Array<{ id: string; hit: number }>;
    },
  ) {
    if (!level) return;
    const lessonId = level.id;
    const failure = "分数已算出，这次作业未存下。请确认连接器在运行后再检查一次。";
    let saved: HomeworkEntry | undefined;
    try {
      saved = await archiveHomework(attemptId, {
        homeworkId: commandId,
        commandId,
        lessonId,
        score: result.score,
        stars: result.stars,
        passed: result.passed,
        terms: result.terms.map((term) => ({ id: term.id, hit: term.hit })),
      });
    } catch {
      // 老候选可能已经用随机 ID 归档过同一次检查。读取历史确认它仍可查看。
    }
    const homework = await listHomework(lessonId).catch(() => []);
    saved ??= homework.find(
      (entry) => entry.commandId === commandId && entry.attemptId === attemptId,
    );
    const homeworkNote = !saved ? failure : savedNote(originalShotOf(saved).state);
    patch({ homeworkNote, homework });
  }

  /**
   * 步骤卡每查一步就归档一份作业：回执 ID 同时做作业 ID，同一步重查覆盖同一份。
   * 带判分项的步骤顺带记知识证据；只核对摆放的步骤不带 terms，不污染知识点。
   */
  async function saveStepHomework(input: StepCheckInput) {
    if (!level || !attempt) return;
    // 这一步的回执：左栏只用一句话，右栏「我的画面」给原图、完整偏差与重试。
    setReceipt({
      stepId: input.stepId,
      passed: input.passed,
      levelPassed: input.levelPassed === true,
      commandId: input.commandId,
      gaps: input.gaps,
      pending: input.pending ?? [],
    });
    const terms = input.terms ?? [];
    if (terms.length > 0) {
      recordScoreEvidence({
        lessonId: level.id,
        attemptId: attempt.attemptId,
        commandId: input.commandId,
        passed: input.passed,
        terms,
      });
    }
    try {
      await archiveHomework(attempt.attemptId, {
        homeworkId: input.commandId,
        commandId: input.commandId,
        lessonId: level.id,
        score: input.score ?? (input.passed ? 1 : 0),
        stars: input.stars ?? 0,
        passed: input.passed && input.levelPassed === true,
        // 摆静物最后一步整关通过时不带步骤号，下一单元才能承接这份作品。
        // 其余单步仍标 stepId，连接器不会拿它当来源。
        ...(() => {
          const steps = (level.steps ?? []) as Array<{ id: string; imageCheck?: boolean }>;
          const lastId = steps.filter((item) => !item.imageCheck).at(-1)?.id;
          const whole =
            level.id === "composition-00-place" &&
            input.levelPassed === true &&
            input.passed &&
            input.stepId === lastId;
          return whole ? {} : { stepId: input.stepId };
        })(),
        ...(terms.length > 0 ? { terms } : {}),
      });
      // 契约里没有步骤字段：本机记一份回执→步骤标题，给「我的作业」补一句说明。
      const stepList = level.steps as Array<{ id: string; title: string }> | undefined;
      const title = stepList?.find((item) => item.id === input.stepId)?.title ?? input.stepId;
      rememberStepHomework(level.id, input.commandId, title);
      patch({ homework: await listHomework(level.id) });
    } catch {
      patch({ homeworkNote: "这一步的结果算出来了，作业没存下。可更新课堂插件后再查一次。" });
    }
  }

  // 「我的作业」按关卡读取：换练习、刷新后仍能看到本关旧作业（P0-37）。
  useEffect(() => {
    if (!level) return;
    let active = true;
    void listHomework(level.id).then((homework) => {
      if (active) patch({ homework });
    });
    return () => {
      active = false;
    };
  }, [level?.id]);

  // P0-51：这一关还有图在渲，就定时重取本关作业；渲完换成正式图或预览图，不再显示「正在渲染」。
  useRenderWatch(anyRendering(state.homework), () => {
    if (!level) return;
    void listHomework(level.id).then((homework) => patch({ homework }));
  });

  async function check() {
    if (!level) return;
    // 构图两关判的是这一眼的相机取景：读一次当前场景，用快照里的相机位姿与内参判分。
    if (level.courseUnit !== "studio") {
      await checkComposition();
      return;
    }
    const lastCapture = state.captures.at(-1);
    if (!lastCapture) {
      patch({ error: "还没有拍下观察位置。请先「拍一张」，并确认插件已更新。" });
      return;
    }
    // 判分按协议 6.4：起始快照的 objects／cameras + 这一关的 views。
    const base = attempt?.initialSnapshot ?? state.snapshot;
    if (!base) {
      patch({ error: "没有读到这次练习的起始快照，无法按参考规则判分。请重新打开练习。" });
      return;
    }
    setPending("capturing");
    try {
      const configured = resolveFrameLevel(studioDoc as never, level as unknown as FrameLevel);
      const patched = applyFramePatch(base, {
        views: state.captures.map((item) => item.view),
      });
      const result = scoreFrameLevel(configured, patched);
      patch({
        grade: result,
        error: "",
        notice: result.passed
          ? `过关：${feedbackFor(level, result.score)}`
          : feedbackFor(level, result.score),
      });
      if (attempt) {
        // 判分用同一练习里当前整组三拍。最后一次拍摄是这组的稳定回执和封面。
        await saveCheckedHomework(attempt.attemptId, lastCapture.commandId, result);
        // 评分即回填本次尝试的过关结果；回填失败只提示，不抹掉分数。
        void submitOutcome(attempt.attemptId, {
          achieved: result.passed,
          score: result.stars,
        }).catch(() => undefined);
      }
    } catch (cause) {
      patch({ error: cause instanceof Error ? cause.message : "判分失败，请重新检查。" });
    } finally {
      setPending(undefined);
    }
  }

  if (!level) {
    return <p className="course-note">这个单元的练习还没配好。</p>;
  }

  // 画室按三次「拍一张」判分；构图判这一眼的相机取景，不要求拍摄次数。
  const walkAround = level.courseUnit === "studio";
  const guided = guideLevel(level);
  const hasToolSkill = (level.skills ?? []).some((id) => findSkill(id) !== undefined);
  // 进来就先报：这一关的主要动作现在能不能做，以及该去哪里修。
  const gate = blockingDiagnosis(connection, walkAround ? CAPTURE_VIEW_COMMAND : "read_scene");
  /** §9 起开练也要求先选定窗口；掉线时不排队、不拉新进程。 */
  const openGate = blockingDiagnosis(connection, "open_exercise");
  const issue = block ?? gate;
  const reward =
    (unit.id === "studio" || unit.id === "composition") &&
    (state.grade?.passed || state.homework?.some((item) => item.passed && !item.stepId))
      ? levelReveal(level)
      : undefined;

  async function checkStudioIdentify() {
    if (!level || !attempt) return;
    setPending("capturing");
    setIdentifyFeedback("");
    try {
      const commandId = crypto.randomUUID();
      await requestLocal(`/attempts/${encodeURIComponent(attempt.attemptId)}/commands`, {
        type: "read_scene",
        commandId,
        lessonId: level.id,
      });
      const receipt = await waitForReceipt(attempt.attemptId, commandId);
      if (receipt.state !== "succeeded") throw receiptError(receipt.error);
      const recognized = recognizeSelection(receipt.result?.snapshot);
      const cardinal = (receipt.result?.snapshot as { viewportCardinal?: string } | undefined)
        ?.viewportCardinal;
      const viewMap: Record<string, string> = {
        front: "正前视图",
        side: "右侧视图",
        top: "顶视图",
      };
      const viewText = cardinal && viewMap[cardinal] ? ` · 当前视角：${viewMap[cardinal]}` : "";
      setIdentifyFeedback(`${recognized.message}${viewText}`);
    } catch (cause) {
      setIdentifyFeedback(cause instanceof Error ? cause.message : "还没读到场景，请先打开练习。");
    } finally {
      setPending(undefined);
    }
  }

  const stageProgress = walkAround
    ? Math.min(100, Math.round(((state.captures.length + (pickedCue ? 1 : 0)) / 4) * 100))
    : levels.length > 0
      ? Math.round(((levelIndex + 1) / levels.length) * 100)
      : 100;

  const demoImageSrc = imageForCourseImage(
    unit.id === "structure"
      ? "still-life-structure.jpg"
      : walkAround
        ? "studio-view-oblique.jpg"
        : "composition-fit.jpg",
  );

  const shots = (state.homework ?? []).slice(0, 3);
  /** 本步回执：优先用作业里带回来的实机原图地址（`frameUrl`），没归档到才回退到帧接口。 */
  const receiptEntry = receipt
    ? (state.homework ?? []).find((entry) => entry.commandId === receipt.commandId)
    : undefined;
  const receiptFallbackUrl =
    receipt && attempt?.attemptId
      ? `${localConnectorBase()}/attempts/${encodeURIComponent(attempt.attemptId)}/frames/${encodeURIComponent(receipt.commandId)}.png`
      : undefined;
  const receiptShot = receipt
    ? receiptEntry
      ? originalShotOf(receiptEntry)
      : receiptFallbackUrl
        ? { state: "ready" as const, url: receiptFallbackUrl }
        : { state: "missing" as const, reason: "还没打开练习，取不到实机画面。" }
    : undefined;
  const receiptStepTitle =
    (level.steps as Array<{ id: string; title: string }> | undefined)?.find(
      (item) => item.id === receipt?.stepId,
    )?.title ?? "这一步";
  const viewLine = viewportStatusLine({
    connected: attemptReady && gate === undefined,
    detached: viewReport.detached,
    fullscreen: false,
    status: viewReport.status,
  });

  const mediaContent = (
    <div className="studio-media-panel">
      <div className="studio-media-tabs" role="tablist" aria-label="右栏内容">
        <button
          type="button"
          role="tab"
          className="studio-media-tab"
          aria-selected={mediaPanel === "demo"}
          onClick={() => setMediaPanel("demo")}
        >
          对照示范
        </button>
        <button
          type="button"
          role="tab"
          className="studio-media-tab"
          aria-selected={mediaPanel === "mine"}
          onClick={() => setMediaPanel("mine")}
        >
          我的画面{state.homework?.length ? `（${state.homework.length}）` : ""}
        </button>
        <span className="studio-media-count">课程图只作对照，评分只看你的实机画面</span>
      </div>

      {mediaPanel === "demo" ? (
        <div className="studio-media-body">
          {walkAround && state.captures.length > 0 ? (
            <div className="studio-media-figure">
              <div className="studio-photo-strip">
                {state.captures.map((cap, idx) => (
                  <button
                    key={cap.commandId}
                    type="button"
                    className="studio-photo-card"
                    data-selected={pickedPhoto === idx || undefined}
                    onClick={() => setPickedPhoto(idx)}
                  >
                    {attempt?.attemptId ? (
                      <LocalImage
                        src={`${localConnectorBase()}/attempts/${encodeURIComponent(attempt.attemptId)}/frames/${encodeURIComponent(cap.commandId)}.png`}
                        alt={`第 ${idx + 1} 张观察画面`}
                      />
                    ) : (
                      <span>画面地址还没到</span>
                    )}
                    <span>
                      第 {idx + 1} 张{pickedPhoto === idx ? " · 我选最清楚" : ""}
                    </span>
                  </button>
                ))}
              </div>
              <figcaption>实机原图 · 你刚拍的 {state.captures.length} 个观察位置</figcaption>
            </div>
          ) : (
            <figure className="studio-media-figure">
              <img
                src={demoImageSrc}
                alt={
                  unit.id === "structure"
                    ? "体块结构与中轴示意"
                    : walkAround
                      ? "从斜侧面观察静物台"
                      : "Blender 静物取景示范"
                }
              />
              <figcaption>
                {unit.id === "structure"
                  ? "对照范例 · 体块结构与中轴示范"
                  : walkAround
                    ? "对照范例 · 从斜侧面观察静物台"
                    : "对照范例 · 静物取景示范"}
              </figcaption>
            </figure>
          )}
          {walkAround && state.captures.length > 0 && (
            <>
              <div className="visual-chip-row" role="group" aria-label="哪个形体在前面">
                {["立方体在前", "球体在前", "圆柱在前", "并排无遮挡"].map((item) => (
                  <button
                    key={item}
                    type="button"
                    className="visual-chip"
                    data-selected={pickedFront === item || undefined}
                    onClick={() => setPickedFront(item)}
                  >
                    {item}
                  </button>
                ))}
              </div>
              <div className="visual-chip-row" role="group" aria-label="观察依据">
                {[
                  "前面形体的完整轮廓截断了后面的边线",
                  "换了视角后被挡住的轮廓露出来了",
                  "阴影和底面位置分出了前后",
                ].map((cue) => (
                  <button
                    key={cue}
                    type="button"
                    className="visual-chip"
                    data-selected={pickedCue === cue || undefined}
                    onClick={() => setPickedCue(cue)}
                  >
                    {cue}
                  </button>
                ))}
              </div>
              {pickedPhoto !== undefined && pickedFront && pickedCue && (
                <p className="studio-media-notes" role="status">
                  已记下你的观察判断：第 {pickedPhoto + 1} 张最清楚 · {pickedFront} · {pickedCue}。
                </p>
              )}
            </>
          )}
          {hasToolSkill && <ToolHintList skills={level.skills ?? []} compact />}
          {(level.hints ?? []).length > 0 && (
            <ul className="studio-media-notes">
              {(level.hints ?? []).map((hint) => (
                <li key={hint.text}>{hint.text}</li>
              ))}
            </ul>
          )}
          {reward && (
            <section className="studio-reward" aria-label="过关名画">
              <h3>过关 · {reward.work}</h3>
              <img src={`/blender-lessons/${reward.image}`} alt={reward.work} />
              {reward.caption && <p>{reward.caption}</p>}
            </section>
          )}
        </div>
      ) : (
        <div className="studio-media-body">
          {receipt ? (
            <div className="studio-receipt">
              <figure className="studio-receipt-figure">
                {receiptShot?.url ? (
                  <LocalImage
                    key={`${receipt.commandId}:${shotRetry[receipt.commandId] ?? 0}`}
                    src={receiptShot.url}
                    alt={`${receiptStepTitle} 的实机原图`}
                  />
                ) : (
                  <div className="studio-receipt-empty">
                    {receiptShot?.reason ?? "这次没有留下画面。"}
                  </div>
                )}
                <figcaption>实机原图 · 按下检查那一刻的 Blender 画面</figcaption>
              </figure>
              <div className="studio-receipt-body">
                <p className="studio-receipt-verdict" data-passed={receipt.passed}>
                  {receipt.passed
                    ? receipt.levelPassed
                      ? "这一步到位，整关也过了。"
                      : "这一步到位了。"
                    : `还差 ${receipt.gaps.length} 处`}
                </p>
                {receipt.gaps.length > 0 && (
                  <ul className="studio-receipt-list">
                    {receipt.gaps.slice(0, 4).map((gap) => (
                      <li key={gap}>{gap}</li>
                    ))}
                    {receipt.gaps.length > 4 && (
                      <li>另有 {receipt.gaps.length - 4} 处，先按上面这几条调。</li>
                    )}
                  </ul>
                )}
                {receipt.pending.length > 0 && (
                  <ul className="studio-receipt-list">
                    {receipt.pending.slice(0, 2).map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                )}
                <div className="studio-receipt-actions">
                  <button
                    type="button"
                    className="course-secondary"
                    onClick={() =>
                      setShotRetry((prev) => ({
                        ...prev,
                        [receipt.commandId]: (prev[receipt.commandId] ?? 0) + 1,
                      }))
                    }
                  >
                    重新取这张图
                  </button>
                  <button
                    type="button"
                    className="course-secondary"
                    onClick={() => setStageTab("live")}
                  >
                    回到实时视窗
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <p className="studio-media-notes">
              还没有检查记录。做完一步点「检查这一步」，这里会显示那一刻的实机原图与偏差。
            </p>
          )}
          <div className="studio-shot-strip" data-empty={shots.length === 0 ? "true" : undefined}>
            {shots.length === 0 ? (
              <div className="studio-shot">
                <div className="studio-shot-empty">检查后这里出现你的实机画面</div>
                <p className="studio-shot-meta">成绩与画面都存在本机，刷新、重开都能查。</p>
              </div>
            ) : (
              shots.map((item) => {
                const shot = originalShotOf(item);
                const state_ = shot.state;
                const src = shot.url;
                return (
                  <div className="studio-shot" key={item.homeworkId}>
                    {src ? (
                      <LocalImage
                        key={`${item.homeworkId}:${shotRetry[item.homeworkId] ?? 0}`}
                        src={src}
                        alt={`作业实机画面 · 命中度 ${Math.round(item.score * 100)}%`}
                      />
                    ) : (
                      <div className="studio-shot-empty">
                        {imageLabel(state_) ?? "没有画面"}
                        <br />
                        {shot.reason ?? imageDetail(state_)}
                      </div>
                    )}
                    <p className="studio-shot-meta">
                      <strong>
                        {item.passed ? "过关" : "未过关"} · {Math.round(item.score * 100)}%
                      </strong>
                      {state_ === "preview" ? " · 预览图" : ""}
                      {shotSourceLabel(item.source) ? ` · ${shotSourceLabel(item.source)}` : ""}
                      {item.stepId ? " · 单步" : " · 整关"}
                    </p>
                    {!src && (
                      <button
                        type="button"
                        className="studio-shot-retry"
                        onClick={() =>
                          setShotRetry((prev) => ({
                            ...prev,
                            [item.homeworkId]: (prev[item.homeworkId] ?? 0) + 1,
                          }))
                        }
                      >
                        重新取图
                      </button>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );

  return (
    <section
      className="practice-unified-spread"
      data-lesson={level.id}
      aria-labelledby="studio-level-title"
    >
      <div className="practice-guide-column">
        <div className="studio-level-head">
          <span className="practice-kicker">
            {unit.title} · {level.title}
          </span>
          {levels.length > 1 && (
            <nav className="studio-level-levels" aria-label="选择练习">
              <span className="studio-level-levels-label">关卡</span>
              {levels.map((item, index) => (
                <button
                  key={item.id}
                  type="button"
                  aria-current={index === levelIndex ? "step" : undefined}
                  aria-label={`第 ${index + 1} 关：${item.title}`}
                  title={item.title}
                  onClick={() => setLevelIndex(index)}
                >
                  {index + 1}
                </button>
              ))}
            </nav>
          )}
        </div>

        <header>
          <h1 id="studio-level-title" className="slide-title">
            {level.title}
          </h1>
          {!level.intents && <p className="studio-goal">{level.goal}</p>}
          {structureSourceLine(attempt?.practiceSource) ? (
            <p className="course-note">{structureSourceLine(attempt?.practiceSource)}</p>
          ) : (
            structureNote && <p className="course-note">{structureNote}</p>
          )}
        </header>

        <div className="practice-progress-track" aria-hidden="true">
          <div className="practice-progress-fill" style={{ width: `${stageProgress}%` }} />
        </div>

        {/* 视窗状态只报回执里的事实：贴没贴上、在独立窗口还是视窗里。 */}
        {attemptReady && (
          <p className="studio-viewport-line" data-docked={viewLine.docked}>
            <span>视窗：{viewLine.label}</span>
            {!viewLine.docked && (
              <span className="studio-viewport-hint">
                在右侧点「打开或切到 Blender 独立窗口」即可把窗口唤到前面。
              </span>
            )}
          </p>
        )}

        {issue && (
          <div className="course-diagnosis" data-kind={issue.kind} role="status">
            <strong>{issue.title}</strong>
            <p>{issue.detail}</p>
            <a href="#prepare">
              {issue.action === "update_connector"
                ? "到准备工具页更新连接器"
                : issue.action === "update_extension"
                  ? "到准备工具页更新插件并重新配对"
                  : "到准备工具页重新配对"}
            </a>
          </div>
        )}

        <div className="studio-views">
          {attemptReady ? (
            <>
              {walkAround && (
                <>
                  <div className="studio-inline-step">
                    <span className="studio-inline-step-no">1</span>
                    <p>在右侧点选一件静物（小键盘 1／3／7 换视角），核对你选中了哪件。</p>
                    <button
                      type="button"
                      className="course-secondary"
                      disabled={pending !== undefined || gate !== undefined}
                      onClick={() => void checkStudioIdentify()}
                    >
                      认一认
                    </button>
                  </div>
                  {identifyFeedback && (
                    <p className="course-note" role="status">
                      {identifyFeedback}
                    </p>
                  )}
                  <div className="studio-inline-step">
                    <span className="studio-inline-step-no">2</span>
                    <p>
                      绕静物拍三张：已拍下 {state.captures.length}/3
                      {state.captures.length === 0 && " · 中键拖动环绕后点「拍一张」"}
                    </p>
                    <button
                      type="button"
                      className="course-secondary"
                      disabled={
                        pending !== undefined ||
                        state.captures.length >= MAX_CAPTURES ||
                        gate !== undefined
                      }
                      onClick={() => void capture()}
                    >
                      {state.captures.length >= MAX_CAPTURES ? "已拍满" : "拍一张"}
                    </button>
                  </div>
                  <div className="studio-inline-step">
                    <span className="studio-inline-step-no">3</span>
                    <p>对着右侧三张实机图，点选哪个形体在前、凭什么判断。</p>
                    <button
                      type="button"
                      className="course-primary"
                      disabled={
                        pending !== undefined || state.captures.length === 0 || gate !== undefined
                      }
                      onClick={() => {
                        void check().then(() => setStageTab("media"));
                      }}
                    >
                      检查并对比
                    </button>
                  </div>
                </>
              )}
              {!walkAround && !guided && (
                <div className="studio-inline-step">
                  <p>调好取景后点检查。</p>
                  <button
                    type="button"
                    className="course-primary"
                    disabled={pending !== undefined || gate !== undefined}
                    onClick={() => void check()}
                  >
                    检查取景
                  </button>
                </div>
              )}
              <div className="studio-actions-row">
                <button
                  type="button"
                  className="course-secondary"
                  disabled={pending !== undefined}
                  onClick={() => void openExercise(true)}
                >
                  重新开始这个练习
                </button>
                {guided && (
                  <button
                    type="button"
                    className="course-secondary"
                    onClick={() => {
                      setMediaPanel("mine");
                      setStageTab("media");
                    }}
                  >
                    看我的实机画面
                  </button>
                )}
              </div>
            </>
          ) : (
            <div className="studio-inline-step">
              <p>
                {level.id === "composition-00-place"
                  ? "Blender 会在独立窗口打开。"
                  : walkAround
                    ? "本关三步同页完成：认静物、绕静物拍三张、对着三张图点选判断。"
                    : "打开练习后，Blender 会用独立窗口开在桌面上，右边留着示范图和你的实机画面。"}
              </p>
              <button
                type="button"
                className="course-primary"
                disabled={pending !== undefined}
                title={openGate?.title}
                onClick={() => void openExercise()}
              >
                {pending === "opening" ? "正在打开……" : "打开练习"}
              </button>
            </div>
          )}
        </div>

        {guided && (
          <PracticeGuide
            key={level.id}
            unitId={unit.id}
            level={guided}
            busy={pending !== undefined}
            ready={attemptReady && gate === undefined}
            initialSnapshot={attempt?.initialSnapshot ?? undefined}
            catalog={
              unit.id === "structure"
                ? undefined
                : level.id === "composition-00-place"
                  ? placeDoc
                  : studioDoc
            }
            onRead={readScene}
            onScored={keepScore}
            onStepChecked={saveStepHomework}
            onBindQuickCheck={(fn) => {
              quickCheck.current = fn;
            }}
            onShowReceipt={() => {
              setMediaPanel("mine");
              setStageTab("media");
            }}
          />
        )}

        {guided?.imageNotes && guided.imageNotes.length > 0 && (
          <ul className="studio-media-notes studio-guide-notes">
            {guided.imageNotes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        )}

        {state.grade && !guided && (
          <div className="studio-grade" role="status">
            <p className="studio-grade-score">命中度 {Math.round(state.grade.score * 100)}%</p>
            <p>{feedbackFor(level, state.grade.score)}</p>
          </div>
        )}

        {state.homeworkNote && (
          <p className="course-note" role="status">
            {state.homeworkNote}
          </p>
        )}

        {state.notice && (
          <p className="course-note" role="status">
            {state.notice}
          </p>
        )}
        {state.error && (
          <p className="unit-feedback" role="alert">
            {state.error}
          </p>
        )}
      </div>

      <BlenderViewportStage
        lessonTitle={`${unit.title} · ${level.title}`}
        connected={attemptReady && gate === undefined}
        defaultTab="media"
        openLabel="打开练习并启动 Blender"
        activeTab={stageTab}
        onTabChange={setStageTab}
        mediaContent={mediaContent}
        onOpenExercise={() => void openExercise()}
        openDisabled={pending !== undefined}
        onStatusChange={setViewReport}
        onQuickCheck={
          walkAround
            ? () => void capture()
            : guided
              ? () => quickCheck.current()
              : () => void check()
        }
        quickCheckLabel={walkAround ? `拍一张 (${state.captures.length}/3)` : "检查当前画面"}
        quickCheckDisabled={pending !== undefined || gate !== undefined}
        stepHint={level.goal}
      />
    </section>
  );
}
