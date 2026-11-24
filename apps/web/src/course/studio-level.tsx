import { useEffect, useMemo, useRef, useState } from "react";
import {
  archiveHomework,
  listHomework,
  localConnectorBase,
  requestLocal,
  submitOutcome,
  type HomeworkEntry,
} from "../blender-classroom-live";
import { anyRendering, imageStateOf, imageUrlOf, savedNote } from "../homework-image";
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
import { BlenderViewportStage, type StageTab } from "./blender-viewport";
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
import { rememberStepHomework, stepHomeworkTitles } from "./step-progress";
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
  const [hintIndex, setHintIndex] = useState(0);
  const [structureNote, setStructureNote] = useState("");
  const [stageTab, setStageTab] = useState<StageTab>("live");
  const [identifyFeedback, setIdentifyFeedback] = useState("");
  const [pickedPhoto, setPickedPhoto] = useState<number>();
  const [pickedFront, setPickedFront] = useState<string>();
  const [pickedCue, setPickedCue] = useState<string>();
  const [optionalNote, setOptionalNote] = useState("");
  /** P0-38：/status 的连接增量（commands／target／legacy／conflict），用来在发指令前诊断。 */
  const [connection, setConnection] = useState<ConnectionStatus>();
  const [block, setBlock] = useState<Diagnosis>();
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
    setHintIndex(0);
    setBlock(undefined);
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
        notice:
          level.courseUnit === "studio"
            ? "练习已嵌入右侧视窗。先点选台上静物认一认，再绕静物拍下 3 个观察角度。"
            : "练习已嵌入右侧视窗。直接按左侧步骤在右侧 Blender 中操作，完成后点检查。",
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
    const homeworkNote = !saved ? failure : savedNote(imageStateOf(saved));
    patch({ homeworkNote, homework });
  }

  /**
   * 步骤卡每查一步就归档一份作业：回执 ID 同时做作业 ID，同一步重查覆盖同一份。
   * 带判分项的步骤顺带记知识证据；只核对摆放的步骤不带 terms，不污染知识点。
   */
  async function saveStepHomework(input: StepCheckInput) {
    if (!level || !attempt) return;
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
        ...((() => {
          const steps = (level.steps ?? []) as Array<{ id: string; imageCheck?: boolean }>;
          const lastId = steps.filter((item) => !item.imageCheck).at(-1)?.id;
          const whole =
            level.id === "composition-00-place" &&
            input.levelPassed === true &&
            input.passed &&
            input.stepId === lastId;
          return whole ? {} : { stepId: input.stepId };
        })()),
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
  /** 步骤检查归档的作业在本机有「回执 → 步骤」说明；没有的（整组检查）不显示。 */
  const stepTitles = stepHomeworkTitles(level.id);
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

  const mediaContent = (
    <div className="studio-media-stage">
      {walkAround && state.captures.length > 0 ? (
        <div className="visual-judge-box">
          <p className="visual-judge-title">
            对着刚拍的 {state.captures.length} 张图直接判断（点选即可，无需手抄）
          </p>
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
            {["前面形体的完整轮廓截断了后面的边线", "换了视角后被挡住的轮廓露出来了", "阴影和底面位置分出了前后"].map(
              (cue) => (
                <button
                  key={cue}
                  type="button"
                  className="visual-chip"
                  data-selected={pickedCue === cue || undefined}
                  onClick={() => setPickedCue(cue)}
                >
                  {cue}
                </button>
              ),
            )}
          </div>
          {pickedPhoto !== undefined && pickedFront && pickedCue && (
            <p className="course-note" role="status">
              已记下你的观察判断：第 {pickedPhoto + 1} 张最清楚 · {pickedFront} · {pickedCue}。
            </p>
          )}
          <details className="optional-note-details">
            <summary>记一句自己的观察笔记（选填，不填也可过关）</summary>
            <textarea
              value={optionalNote}
              placeholder="想补充记录可写在这里……"
              onChange={(event) => setOptionalNote(event.currentTarget.value)}
            />
          </details>
        </div>
      ) : (
        <figure className="studio-task-example">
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
              ? "体块结构与中轴示范"
              : walkAround
                ? "从斜侧面观察静物台示范"
                : "静物取景示范"}
          </figcaption>
        </figure>
      )}
      {reward && (
        <section className="studio-reward" aria-label="过关名画">
          <h3>过关 · {reward.work}</h3>
          <img src={`/blender-lessons/${reward.image}`} alt={reward.work} />
          {reward.caption && <p>{reward.caption}</p>}
        </section>
      )}
    </div>
  );

  return (
    <section
      className="practice-unified-spread"
      aria-labelledby="studio-level-title"
    >
      <div className="practice-guide-column">
        <span className="practice-kicker">
          {unit.title} · {level.title}
        </span>
        {levels.length > 1 && (
          <nav className="studio-level-levels" aria-label="选择练习">
            {levels.map((item, index) => (
              <button
                key={item.id}
                type="button"
                aria-current={index === levelIndex ? "step" : undefined}
                onClick={() => setLevelIndex(index)}
              >
                {index + 1}. {item.title}
              </button>
            ))}
          </nav>
        )}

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
              {walkAround ? (
                <>
                  <div className="visual-judge-box">
                    <p className="visual-judge-title">第 1 步 · 认一认静物与正／侧／顶视角</p>
                    <p className="course-note">
                      在右侧 Blender 里点选一件静物（或按小键盘 1／3／7 换视角），再点下面核对。
                    </p>
                    <div className="visual-chip-row">
                      <button
                        type="button"
                        className="course-secondary"
                        disabled={pending !== undefined || gate !== undefined}
                        onClick={() => void checkStudioIdentify()}
                      >
                        认一认当前选中物体
                      </button>
                    </div>
                    {identifyFeedback && (
                      <p className="course-note" role="status">
                        {identifyFeedback}
                      </p>
                    )}
                  </div>
                  <p>
                    第 2 步 · 绕静物拍三张：已拍下 {state.captures.length}/3 个观察位置
                    {state.captures.length === 0 && " · 鼠标中键拖动环绕后点「拍一张」"}
                  </p>
                  <div className="visual-chip-row">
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
                      {state.captures.length >= MAX_CAPTURES ? "已拍满三个位置" : "拍一张"}
                    </button>
                    <button
                      type="button"
                      className="course-primary"
                      disabled={
                        pending !== undefined ||
                        state.captures.length === 0 ||
                        gate !== undefined
                      }
                      onClick={() => {
                        void check().then(() => setStageTab("media"));
                      }}
                    >
                      检查画面并对比三张图
                    </button>
                    {state.captures.length > 0 && (
                      <button
                        type="button"
                        className="course-secondary"
                        onClick={() => setStageTab(stageTab === "media" ? "live" : "media")}
                      >
                        {stageTab === "media" ? "回到实时视窗" : "对着三张图判断"}
                      </button>
                    )}
                  </div>
                </>
              ) : guided ? null : (
                <div className="visual-chip-row">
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
              <button
                type="button"
                className="course-secondary"
                disabled={pending !== undefined}
                onClick={() => void openExercise(true)}
              >
                重新开始这个练习
              </button>
            </>
          ) : (
            <div className="visual-judge-box">
              {walkAround && (
                <>
                  <p className="visual-judge-title">本关三步合在一页完成（无需来回切页、无需手打）</p>
                  <p className="course-note">
                    第 1 步：点选静物认出名称并看正／侧／顶视角 · 第 2 步：绕静物拍下 3 个角度 · 第 3 步：右侧并排 3 张实拍图直接点选判断。
                  </p>
                </>
              )}
              <div className="visual-chip-row">
                <button
                  type="button"
                  className="course-primary"
                  disabled={pending !== undefined}
                  title={openGate?.title}
                  onClick={() => void openExercise()}
                >
                  {pending === "opening" ? "正在打开……" : "打开练习并嵌入 Blender"}
                </button>
              </div>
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
            homework={state.homework ?? []}
            onRead={readScene}
            onScored={keepScore}
            onStepChecked={saveStepHomework}
            onBindQuickCheck={(fn) => {
              quickCheck.current = fn;
            }}
          />
        )}

        {unit.id === "structure" && guided?.imageNotes && guided.imageNotes.length > 0 && (
          <div className="studio-structure-notes">
            <strong>看图核对要点</strong>
            <ul>
              {guided.imageNotes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          </div>
        )}

        {hasToolSkill && !guided && <ToolHintList skills={level.skills ?? []} />}

        {(level.hints ?? []).length > 0 && (
          <details
            className="optional-note-details"
            open={hintIndex > 0}
            onToggle={(e) => setHintIndex(e.currentTarget.open ? 1 : 0)}
          >
            <summary>翻看操作提示（共 {(level.hints ?? []).length} 条）</summary>
            <ol className="studio-hint-list">
              {(level.hints ?? []).map((hint, index) => (
                <li key={hint.text}>
                  <span className="studio-hint-step">第 {index + 1} 步</span>
                  {hint.text}
                </li>
              ))}
            </ol>
          </details>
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

        {state.homework && state.homework.length > 0 && (
          <details className="optional-note-details">
            <summary>本关作业记录（共 {state.homework.length} 份）</summary>
            <div className="studio-homework">
              <ul>
                {state.homework.slice(0, 3).map((item) => (
                  <li key={item.homeworkId}>
                    {stepTitles[item.commandId] && (
                      <span className="studio-homework-step">{stepTitles[item.commandId]}</span>
                    )}
                    命中度 {Math.round(item.score * 100)}% ·{" "}
                    {stepTitles[item.commandId] && !item.passed && item.score >= 1
                      ? "这一步到位"
                      : item.passed
                        ? "过关"
                        : "未过关"}{" "}
                    ·{" "}
                    {imageUrlOf(item) ? (
                      <a href={imageUrlOf(item)} target="_blank" rel="noopener">
                        {imageStateOf(item) === "preview" ? "查看预览图" : "查看作业图"}
                      </a>
                    ) : imageStateOf(item) === "rendering" ? (
                      "正在渲染"
                    ) : (
                      "成绩已存"
                    )}
                  </li>
                ))}
              </ul>
            </div>
          </details>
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
        activeTab={stageTab}
        onTabChange={setStageTab}
        mediaContent={mediaContent}
        onOpenExercise={() => void openExercise()}
        openDisabled={pending !== undefined}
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
