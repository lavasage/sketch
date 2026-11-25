import { useEffect, useState } from "react";
import { listHomework, requestLocal } from "../blender-classroom-live";
import { anyRendering } from "../homework-image";
import { useRenderWatch } from "../render-watch";
import {
  blockingDiagnosis,
  receiptError,
  type ConnectionStatus,
  type Diagnosis,
} from "../connection-diagnosis";
import type { FrameSnapshot } from "../frame-scoring";
import { recognizeSelection } from "../exercises/scene-names";
import {
  CAPTURE_VIEW_COMMAND,
  compositionLessons,
  emptyState,
  MAX_CAPTURES,
  savedCaptures,
  waitForReceipt,
  type LessonAttempt,
  type LevelConfig,
  type LevelState,
  type Receipt,
} from "./studio-level-helpers";

export function useStudioSession({
  unitId,
  level,
  onLessonChange,
  onLessonReset,
  setIdentifyFeedback,
}: {
  unitId: string;
  level: LevelConfig | undefined;
  onLessonChange?: ((lessonId: string) => void) | undefined;
  onLessonReset: (hasHomework: boolean) => void;
  setIdentifyFeedback: (feedback: string) => void;
}) {
  const [byLevel, setByLevel] = useState<Record<string, LevelState>>({});
  const [attempts, setAttempts] = useState<Record<string, LessonAttempt>>({});
  const [pending, setPending] = useState<"opening" | "capturing" | undefined>();
  const [structureNote, setStructureNote] = useState("");
  /** P0-38：/status 的连接增量（commands／target／legacy／conflict），用来在发指令前诊断。 */
  const [connection, setConnection] = useState<ConnectionStatus>();
  const [block, setBlock] = useState<Diagnosis>();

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

  useEffect(() => {
    setBlock(undefined);
    onLessonReset((state.homework ?? []).length > 0);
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
        // 构图三关共用一份副本；结构后一关从上一关的副本打开。目标窗口在线时才自动绑定，掉线时不发无效指令避免重复报错。
        const openIssue = blockingDiagnosis(status, "open_exercise");
        if (!openIssue && (compositionLessons.has(level.id) || structureLesson) && found.attemptId) {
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
    if (unitId !== "structure") return;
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
  }, [unitId]);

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

  async function openExercise(restart = false) {
    if (!level) return;
    setPending("opening");
    patch({ error: "", notice: "" });
    try {
      let status = await requestLocal<ConnectionStatus>(
        `/status?lessonId=${encodeURIComponent(level.id)}`,
      );
      setConnection(status);
      let issue = blockingDiagnosis(status, "open_exercise");
      if (issue && (issue.kind === "unpaired" || issue.kind === "target_offline")) {
        patch({ notice: "正在启动并连接 Blender 独立窗口……" });
        await requestLocal("/setup/blender-launch", {});
        for (let tries = 0; tries < 10; tries += 1) {
          await new Promise<void>((resolve) => window.setTimeout(resolve, 1200));
          status = await requestLocal<ConnectionStatus>(
            `/status?lessonId=${encodeURIComponent(level.id)}`,
          );
          setConnection(status);
          issue = blockingDiagnosis(status, "open_exercise");
          if (!issue) break;
        }
      }
      setBlock(issue);
      if (issue) {
        patch({
          notice:
            issue.kind === "unpaired" || issue.kind === "target_offline"
              ? "Blender 正在启动或等待接入，请稍候再点「打开这一练」或到准备工具页确认窗口。"
              : "",
        });
        return;
      }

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
            ? "练习已打开。请到 Blender 独立窗口点选静物认一认，再绕静物拍下 3 个观察角度。"
            : "练习已打开。请到 Blender 独立窗口按左侧步骤操作，每一步做完回来点检查。",
      });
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

  return {
    state,
    attempt,
    attemptReady,
    pending,
    setPending,
    structureNote,
    connection,
    block,
    setBlock,
    patch,
    openExercise,
    capture,
    readScene,
    checkStudioIdentify,
  };
}
