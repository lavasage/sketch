import { useEffect, useMemo, useState } from "react";
import { requestLocal, submitOutcome } from "../blender-classroom-live";
import doc from "../studio-frame.levels.json";
import {
  applyFramePatch,
  resolveFrameLevel,
  scoreFrameLevel,
  type FrameLevel,
  type FrameSnapshot,
} from "../frame-scoring";
import { findSkill, type Unit } from "./course-data";
import { ToolCard } from "./tool-tray";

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
  views?: View[];
  initialSnapshot?: FrameSnapshot | null;
};

type Capture = { commandId: string; view: View };

type LevelState = {
  captures: Capture[];
  snapshot?: FrameSnapshot | undefined;
  grade?: ReturnType<typeof scoreFrameLevel> | undefined;
  notice: string;
  error: string;
};

const emptyState: LevelState = { captures: [], notice: "", error: "" };

const studioDoc = doc as unknown as {
  template: { objects: Record<string, unknown> };
  levels: LevelConfig[];
};

function feedbackFor(level: LevelConfig, score: number): string {
  const tiers = [...level.feedback].sort((a, b) => b.minScore - a.minScore);
  return tiers.find((tier) => score >= tier.minScore)?.text ?? tiers.at(-1)?.text ?? "";
}

/** 连接器回执里的错误码 → 学生下一步该做什么；没有对应项的才显示原始 message。 */
const recovery: Record<string, string> = {
  attempt_not_connected: "这份练习还没在 Blender 里连上。先点「打开练习」。",
  different_project: "Blender 当前打开的是别的工程。请切回这份课堂练习。",
  edit_in_progress: "请先在 Blender 里按 Enter 完成移动，或按 Esc 取消，再回来检查。",
  unsupported_command: "当前课堂插件还不支持这一步。请等插件更新后再做。",
  viewport_missing: "把 Blender 的 3D 视图切到前面，让视口可见，再拍一张。",
  blender_unavailable: "没找到可用的 Blender。请到准备工具页检查安装路径。",
  extension_unpaired: "课堂插件还没和网页配对。请到准备工具页生成配对码。",
  object_missing: "练习里的参考形体不见了。请重新打开练习。",
  duplicate_role: "练习里有重复的角色标记。请重新打开练习。",
  unsaved_changes: "Blender 里有未保存的改动。请先处理，再打开课堂练习。",
};

function receiptError(error?: { code?: string; message?: string }) {
  return new Error(
    (error?.code && recovery[error.code]) || error?.message || "没有读到 Blender 的回执，请重试。",
  );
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
  const levels = useMemo(
    () => studioDoc.levels.filter((level) => level.courseUnit === unit.id),
    [unit.id],
  );
  const [levelIndex, setLevelIndex] = useState(0);
  const level = levels[levelIndex];
  const [byLevel, setByLevel] = useState<Record<string, LevelState>>({});
  const [attempts, setAttempts] = useState<Record<string, LessonAttempt>>({});
  const [pending, setPending] = useState<"opening" | "capturing" | undefined>();
  const [hintIndex, setHintIndex] = useState(0);
  const [toolSkillId, setToolSkillId] = useState<string>();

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

  useEffect(() => {
    setHintIndex(0);
    if (!level) return;
    onLessonChange?.(level.id);
    // 已有这一关的练习就不再查；换关或首进时按 lessonId 取该槽的当前练习。
    if (attempts[level.id]) return;
    let active = true;
    void (async () => {
      try {
        const status = await requestLocal<{ attempt: LessonAttempt | null }>(
          `/status?lessonId=${encodeURIComponent(level.id)}`,
        );
        if (!active || !status.attempt) return;
        const found = status.attempt;
        // 老连接器忽略 lessonId 会回默认槽；不把别的单元当成这一关。
        if (found.lessonId && found.lessonId !== level.id) return;
        setAttempts((previous) => ({ ...previous, [level.id]: found }));
        // 连接器留了 views：刷新或重进后直接恢复「已拍 n/3」，不用重拍。
        const restored = (found.views ?? []).flatMap((view) =>
          view.commandId ? [{ commandId: view.commandId, view }] : [],
        );
        patch({
          ...(restored.length ? { captures: restored.slice(-MAX_CAPTURES) } : {}),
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

  async function openExercise(restart = false) {
    if (!level) return;
    setPending("opening");
    patch({ error: "", notice: "" });
    try {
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
      });
      const receipt = await waitForReceipt(created.attemptId, commandId);
      if (receipt.state !== "succeeded") throw receiptError(receipt.error);
      // 回执成功即这一关已连上；后续拍摄按它取视口与快照。
      setAttempts((previous) => ({
        ...previous,
        [level.id]: { ...created, state: "connected" },
      }));
      patch({
        captures: [],
        grade: undefined,
        snapshot: undefined,
        notice: "练习已打开。在 Blender 里绕静物走动，找到三个不同的观察位置。",
      });
    } catch (cause) {
      patch({ error: cause instanceof Error ? cause.message : "打开练习失败，请重试。" });
    } finally {
      setPending(undefined);
    }
  }

  async function capture() {
    if (!level || !attempt) return;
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
    } catch (cause) {
      patch({ error: cause instanceof Error ? cause.message : "读取视口失败，请重新检测连接。" });
    } finally {
      setPending(undefined);
    }
  }

  async function checkComposition() {
    if (!level || !attempt) return;
    setPending("capturing");
    patch({ error: "", notice: "" });
    try {
      const commandId = crypto.randomUUID();
      await requestLocal(`/attempts/${encodeURIComponent(attempt.attemptId)}/commands`, {
        type: "read_scene",
        commandId,
      });
      const receipt = await waitForReceipt(attempt.attemptId, commandId);
      if (receipt.state !== "succeeded") throw receiptError(receipt.error);
      const snapshot = receipt.result?.snapshot;
      if (!snapshot) throw new Error("回执里没有相机快照。请更新课堂插件后再检查。");
      const configured = resolveFrameLevel(studioDoc as never, level as unknown as FrameLevel);
      const result = scoreFrameLevel(configured, snapshot);
      patch({
        snapshot,
        grade: result,
        error: "",
        notice: result.passed
          ? `过关：${feedbackFor(level, result.score)}`
          : feedbackFor(level, result.score),
      });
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
    if (state.captures.length === 0) {
      patch({ error: "还没有拍下观察位置。请先「拍一张」，并确认插件已更新。" });
      return;
    }
    // 判分按协议 6.4：起始快照的 objects／cameras + 这一关的 views。
    const base = attempt?.initialSnapshot ?? state.snapshot;
    if (!base) {
      patch({ error: "没有读到这次练习的起始快照，无法按参考规则判分。请重新打开练习。" });
      return;
    }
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
        // 评分即回填本次尝试的过关结果；回填失败只提示，不抹掉分数。
        void submitOutcome(attempt.attemptId, {
          achieved: result.passed,
          score: result.stars,
        }).catch(() => undefined);
      }
    } catch (cause) {
      patch({ error: cause instanceof Error ? cause.message : "判分失败，请重新检查。" });
    }
  }

  if (!level) {
    return <p className="course-note">这个单元的实练关卡尚未配置。</p>;
  }

  // 画室按三次「拍一张」判分；构图判这一眼的相机取景，不要求拍摄次数。
  const walkAround = level.courseUnit === "studio";
  const toolSkill = toolSkillId ? findSkill(toolSkillId) : undefined;

  return (
    <section className="studio-level" aria-labelledby="studio-level-title">
      <nav className="studio-level-levels" aria-label="实练关卡">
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

      <article className="studio-task game-sheet">
        <h3 id="studio-level-title">{level.title}</h3>
        <p className="studio-goal">{level.goal}</p>
        <p className="studio-limit">
          约 {Math.floor(level.durationSec / 60)} 分钟 · 只动允许的视角或相机
        </p>
        <ol className="studio-skill-list">
          {level.skills.flatMap((id) => {
            const skill = findSkill(id);
            return skill ? (
              <li key={id}>
                {skill.name}（{skill.keys}）
              </li>
            ) : (
              []
            );
          })}
        </ol>
      </article>

      <div className="studio-actions">
        <button
          type="button"
          className="course-secondary"
          onClick={() => setToolSkillId(level.skills[0])}
        >
          看工具卡
        </button>
        <button
          type="button"
          className="course-secondary"
          onClick={() => setHintIndex((i) => Math.min(i + 1, level.hints.length - 1))}
        >
          翻看提示
        </button>
        {level.hints[hintIndex] && <p className="course-note">{level.hints[hintIndex].text}</p>}
      </div>

      <div className="studio-views">
        {attemptReady ? (
          <>
            {walkAround ? (
              <>
                <p>已拍下 {state.captures.length}/3 个观察位置</p>
                <button
                  type="button"
                  className="course-secondary"
                  disabled={pending !== undefined || state.captures.length >= MAX_CAPTURES}
                  onClick={() => void capture()}
                >
                  {state.captures.length >= MAX_CAPTURES ? "已拍满三个位置" : "拍一张"}
                </button>
              </>
            ) : (
              <p>取好景后点「检查取景」：判分读这一眼的机位、朝向与焦距，不做渲染比对。</p>
            )}
            <button
              type="button"
              className="course-primary"
              disabled={pending !== undefined || (walkAround && state.captures.length === 0)}
              onClick={() => void check()}
            >
              {walkAround ? "检查画面" : "检查取景"}
            </button>
            <button
              type="button"
              className="course-secondary"
              disabled={pending !== undefined}
              onClick={() => void openExercise(true)}
            >
              重新开始这一关
            </button>
          </>
        ) : (
          <>
            <p>这一关还没打开。网页按关卡 ID 打开对应副本，不会顶掉别的单元。</p>
            <button
              type="button"
              className="course-primary"
              disabled={pending !== undefined}
              onClick={() => void openExercise()}
            >
              {pending === "opening" ? "正在打开……" : "打开练习"}
            </button>
          </>
        )}
      </div>

      {state.grade && (
        <div className="studio-grade" role="status">
          <p className="studio-grade-score">命中度 {Math.round(state.grade.score * 100)}%</p>
          <p>{feedbackFor(level, state.grade.score)}</p>
          <ul>
            {state.grade.terms.map((term) => (
              <li key={term.id}>
                {term.hit >= 1 ? "已到位" : "待调整"} · 命中度 {Math.round(term.hit * 100)}%
              </li>
            ))}
          </ul>
        </div>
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

      {toolSkill && <ToolCard skill={toolSkill} onClose={() => setToolSkillId(undefined)} />}
    </section>
  );
}
