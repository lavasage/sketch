import { useEffect, useState } from "react";
import {
  archiveHomework,
  listHomework,
  submitOutcome,
  type HomeworkEntry,
} from "../blender-classroom-live";
import { originalShotOf, savedNote } from "../homework-image";
import type { Diagnosis } from "../connection-diagnosis";
import {
  applyFramePatch,
  resolveFrameLevel,
  scoreFrameLevel,
  type FrameLevel,
  type FrameSnapshot,
} from "../frame-scoring";
import type { StepCheckInput } from "./practice-guide";
import {
  intentResultLine,
  readLevelIntent,
  scorePractice,
  type GuideLevel,
  type ScoreReport,
} from "./practice-score";
import { recordScoreEvidence } from "./knowledge";
import { rememberStepHomework } from "./step-progress";
import {
  feedbackFor,
  placeDoc,
  studioDoc,
  type LessonAttempt,
  type LevelConfig,
  type LevelState,
  type StepReceipt,
} from "./studio-level-helpers";

export function useStudioGrading({
  level,
  attempt,
  state,
  patch,
  readScene,
  setBlock,
  setPending,
}: {
  level: LevelConfig | undefined;
  attempt: LessonAttempt | undefined;
  state: LevelState;
  patch: (next: Partial<LevelState>) => void;
  readScene: (request?: {
    intentIds?: string[];
    ghostRoles?: string[];
  }) => Promise<{ snapshot: FrameSnapshot; commandId: string }>;
  setBlock: (issue: Diagnosis | undefined) => void;
  setPending: (next: "opening" | "capturing" | undefined) => void;
}) {
  /** 右栏「我的画面」用：这一次检查的实机原图与偏差，刷新后仍在作业条里。 */
  const [receipt, setReceipt] = useState<StepReceipt>();

  useEffect(() => {
    setReceipt(undefined);
  }, [level?.id]);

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

  return {
    receipt,
    setReceipt,
    keepScore,
    saveStepHomework,
    check,
  };
}
