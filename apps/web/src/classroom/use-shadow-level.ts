import { useEffect, useRef, useState } from "react";
import type { AttemptView } from "../../../../services/local-connector/src/protocol";
import {
  archiveHomework,
  classroomStatus,
  createShadowAttempt,
  gradeShadow,
  listHomework,
  loadShadowSubmission,
  runClassroomCommand,
  submitOutcome,
  type HomeworkEntry,
  type ShadowGrade,
} from "../blender-classroom-live";
import { setCheckAnchor } from "../course/check-anchor";
import {
  markShadowResultRevealed,
  readShadowPrediction,
  shadowResultRevealed,
} from "../course/shadow-prediction";
import { attachHomeworkToEvidence, recordScoreEvidence } from "../course/knowledge";
import { anyRendering, imageStateOf, savedNote } from "../homework-image";
import { useRenderWatch } from "../render-watch";
import { blockingDiagnosis } from "../connection-diagnosis";
import { levels, SHADOW_LESSON_ID, soundEffect } from "./classroom-helpers";

export function useShadowLevel({
  sound,
  onSaved,
}: {
  sound?: boolean | undefined;
  onSaved: (stars: number) => void;
}) {
  const level = levels[0]!;
  const [attempt, setAttempt] = useState<AttemptView>();
  const [grade, setGrade] = useState<ShadowGrade>();
  const [submissionId, setSubmissionId] = useState<string>();
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [hint, setHint] = useState(false);
  const [explanation, setExplanation] = useState("");
  const [prediction, setPrediction] = useState<"front" | "back" | undefined>(readShadowPrediction);
  const [shadowTold, setShadowTold] = useState(() => shadowResultRevealed());
  const [homework, setHomework] = useState<HomeworkEntry[]>([]);
  const [homeworkNote, setHomeworkNote] = useState("");
  /** 左栏两页翻：操作指引 / 这次检查。固定画布装不下两段，就按页翻，不内滚。 */
  const [panel, setPanel] = useState<"guide" | "check">("guide");
  const homeworkIds = useRef(new Map<string, string>());
  const coverage = grade?.terms.find(({ id }) => id === "cover");
  const tip = grade?.terms.find(({ id }) => id === "tip-band");
  const yellowLine = level.scene.overlays?.find(({ id }) => id === "limit-line")?.from?.[1];
  const connected = attempt?.state === "connected";
  const score = grade ? Math.round(grade.score * 100) : undefined;

  // 作业按 lessonId 跨多次练习汇总：换练习／重开也读同一关，重开后旧作业仍在。
  useEffect(() => {
    let active = true;
    void listHomework(SHADOW_LESSON_ID).then((list) => {
      if (active) setHomework(list);
    });
    return () => {
      active = false;
    };
  }, []);

  // P0-51：图异步渲染。列表里还有「正在渲染」就每隔两秒重取，渲完自动换成正式图或预览图。
  useRenderWatch(anyRendering(homework), () => {
    void listHomework(SHADOW_LESSON_ID).then(setHomework);
  });

  useEffect(() => {
    if (!prediction) return;
    if (grade?.passed || homework.some((entry) => entry.passed)) {
      markShadowResultRevealed();
      setShadowTold(true);
    }
  }, [prediction, grade?.passed, homework]);

  async function work(action: () => Promise<void>) {
    setError("");
    setNotice("");
    setHomeworkNote("");
    setPending(true);
    try {
      await action();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "连接中断，请重新检测。");
    } finally {
      setPending(false);
    }
  }

  async function open(restart = false) {
    await work(async () => {
      const state = await classroomStatus();
      const savedSubmission = !restart && state.attempt?.submissionId;
      if (!savedSubmission) {
        const issue = blockingDiagnosis(state, "open_exercise");
        if (issue) throw new Error(issue.detail || issue.title);
      }
      const current =
        restart && attempt
          ? await createShadowAttempt(attempt.attemptId)
          : (state.attempt ?? (await createShadowAttempt()));
      setAttempt(current);
      if (current.submissionId) {
        const saved = await loadShadowSubmission(current.submissionId);
        setGrade(saved.grade);
        setSubmissionId(saved.submissionId);
        onSaved(saved.grade.stars);
      } else {
        setSubmissionId(undefined);
        setGrade(undefined);
        if (restart) setExplanation("");
      }
      const result = await runClassroomCommand(current.attemptId, "open_exercise");
      if (!result?.snapshot) throw new Error("Blender 未返回练习状态。请重新打开练习。");
      setAttempt({
        ...current,
        initialSnapshot: current.initialSnapshot ?? result.snapshot,
        state: "connected",
      });
      setNotice(
        current.submissionId
          ? "已恢复上次保存的课堂练习，Blender 窗口已切到前面。"
          : "个人练习已打开，Blender 窗口已切到前面。点击「定位主光」继续。",
      );
    });
  }

  async function act(command: "select_key_light" | "read_scene") {
    if (!attempt) return;
    await work(async () => {
      setGrade(undefined);
      const result = await runClassroomCommand(attempt.attemptId, command);
      if (command === "select_key_light") {
        setNotice("已选中主光。切回 Blender，使用 3D 视口里的原生移动工具，沿绿色 Y 轴拖动主光。");
        return;
      }
      const next = gradeShadow(attempt.initialSnapshot, result?.snapshot);
      setGrade(next);
      // 检查完把左栏翻到「这次检查」：分数、覆盖与作业图都在那一页，不用自己找。
      setPanel("check");
      // 判分项即知识证据：同一次检查（attempt + command）重复保存不增加记录。
      recordScoreEvidence({
        lessonId: SHADOW_LESSON_ID,
        attemptId: attempt.attemptId,
        commandId: result.commandId,
        passed: next.passed,
        terms: next.terms,
      });
      if (sound && next.passed) soundEffect("stamp");
      // 记下同次锚点，供「比」页按 commandId 定位这次检查的画面。
      setCheckAnchor({
        attemptId: attempt.attemptId,
        commandId: result.commandId,
        passed: next.passed,
      });
      // 评分即存档：同一次检查只归档一条；重试沿用同一 homeworkId，连接器按 commandId 去重。
      const homeworkId = homeworkIds.current.get(result.commandId) ?? crypto.randomUUID();
      homeworkIds.current.set(result.commandId, homeworkId);
      try {
        const saved = await archiveHomework(attempt.attemptId, {
          homeworkId,
          commandId: result.commandId,
          lessonId: SHADOW_LESSON_ID,
          score: next.score,
          stars: next.stars,
          passed: next.passed,
          // 判分项明细随作业存到连接器，知识证据由它推出（P0-25）。
          terms: next.terms.map((term) => ({ id: term.id, hit: term.hit })),
        });
        attachHomeworkToEvidence(attempt.attemptId, result.commandId, homeworkId);
        setHomework(await listHomework(SHADOW_LESSON_ID));
        // 渲染中／预览／缺图各说各的：别把「稍后出现」说成「已可查看」。
        setHomeworkNote(savedNote(imageStateOf(saved)));
      } catch {
        // 出图或保存失败不影响分数显示，只说明这次作业的保存状态。
        setHomeworkNote("分数已算出，这次作业未存下。可更新课堂插件后再检查一次。");
      }
      // 把本次评分回填到连接器，v0.2 账本据此把用过的操作记为「掌握」。
      // 回填失败不抹掉分数，只提示——账本晚一次同步不影响这一次的判分显示。
      try {
        await submitOutcome(attempt.attemptId, {
          achieved: next.passed,
          ...(next.stars > 0 ? { score: next.stars } : {}),
        });
      } catch {
        setNotice("分数已算出，能力记录暂未同步。可重新检查一次再刷新页面。");
      }
    });
  }

  async function save() {
    if (!attempt || !grade?.passed || !explanation.trim()) return;
    await work(async () => {
      const result = await runClassroomCommand(attempt.attemptId, { explanation });
      if (!result?.submissionId) throw new Error("练习还未确认保存。请打开练习查看。");
      const finalGrade = gradeShadow(attempt.initialSnapshot, result.snapshot);
      setGrade(finalGrade);
      setAttempt({ ...attempt, state: "submitted" });
      setSubmissionId(result.submissionId);
      // 以保存时的最终评分再回填一次，确保账本记的是已确认的那一次。
      try {
        await submitOutcome(attempt.attemptId, {
          achieved: finalGrade.passed,
          ...(finalGrade.stars > 0 ? { score: finalGrade.stars } : {}),
        });
      } catch {
        // 保存本身已成功；账本同步失败只影响能力视图，不回滚保存。
      }
      onSaved(finalGrade.stars);
      setNotice(
        finalGrade.passed ? "练习和复盘已保存到这台电脑。" : "已保存，最终场景未达到过关条件。",
      );
    });
  }

  return {
    level,
    grade,
    submissionId,
    pending,
    notice,
    error,
    hint,
    setHint,
    explanation,
    setExplanation,
    prediction,
    setPrediction,
    shadowTold,
    homework,
    homeworkNote,
    panel,
    setPanel,
    coverage,
    tip,
    yellowLine,
    connected,
    score,
    open,
    act,
    save,
  };
}
