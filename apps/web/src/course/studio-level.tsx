import { useEffect, useMemo, useState } from "react";
import {
  archiveHomework,
  listHomework,
  requestLocal,
  submitOutcome,
  type HomeworkEntry,
} from "../blender-classroom-live";
import {
  blockingDiagnosis,
  receiptError,
  type ConnectionStatus,
  type Diagnosis,
} from "../connection-diagnosis";
import doc from "../studio-frame.levels.json";
import {
  applyFramePatch,
  resolveFrameLevel,
  scoreFrameLevel,
  type FrameLevel,
  type FrameSnapshot,
} from "../frame-scoring";
import { findSkill, type Unit } from "./course-data";
import { recordScoreEvidence } from "./knowledge";
import { ToolHint } from "./tool-tray";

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
  /** 本关作业（连接器按关卡读回）与最近一次存作业的结果说明。 */
  homework?: HomeworkEntry[] | undefined;
  homeworkNote?: string | undefined;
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
      });
      const receipt = await waitForReceipt(created.attemptId, commandId);
      if (receipt.state !== "succeeded") throw receiptError(receipt.error);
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

  async function checkComposition() {
    if (!level || !attempt) return;
    if (guard("read_scene")) return;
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
      // 构图判这一眼取景：用这次 read_scene 的回执作证据标识，重复检查不重复记录。
      recordScoreEvidence({
        lessonId: level.id,
        attemptId: attempt.attemptId,
        commandId,
        passed: result.passed,
        terms: result.terms,
      });
      setBlock(undefined);
      patch({
        snapshot,
        grade: result,
        error: "",
        notice: result.passed
          ? `过关：${feedbackFor(level, result.score)}`
          : feedbackFor(level, result.score),
      });
      // 构图的同次成绩即作业：归档后按关卡读回「我的作业」（P0-25）。
      await saveComposition(attempt.attemptId, commandId, result);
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
   * 构图同次检查存为作业：homeworkId 每次检查新建，连接器按 commandId 只归档一次。
   * 归档失败只说明状态，不抹掉分数；作业列表按关卡从连接器重读。
   */
  async function saveComposition(
    attemptId: string,
    commandId: string,
    result: ReturnType<typeof scoreFrameLevel>,
  ) {
    if (!level) return;
    const lessonId = level.id;
    let homeworkNote: string;
    try {
      const saved = await archiveHomework(attemptId, {
        homeworkId: crypto.randomUUID(),
        commandId,
        lessonId,
        score: result.score,
        stars: result.stars,
        passed: result.passed,
        terms: result.terms.map((term) => ({ id: term.id, hit: term.hit })),
      });
      homeworkNote =
        saved.imageState === "missing"
          ? "本次取景已存为作业；画面没取到，成绩仍然有效。"
          : "本次取景已存为作业，下方「我的作业」可查看。";
    } catch {
      homeworkNote = "分数已算出，这次作业未存下。请确认连接器在运行后再检查一次。";
    }
    const homework = await listHomework(lessonId).catch(() => []);
    patch({ homeworkNote, homework });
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
      // 画室按这一组观察位置判分：证据挂在本次采用的三张回执上。
      const captureKey = state.captures
        .map((item) => item.commandId)
        .sort()
        .join("+");
      if (captureKey && attempt) {
        recordScoreEvidence({
          lessonId: level.id,
          attemptId: attempt.attemptId,
          commandId: captureKey,
          passed: result.passed,
          terms: result.terms,
        });
      }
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
    return <p className="course-note">这个单元的练习还没配好。</p>;
  }

  // 画室按三次「拍一张」判分；构图判这一眼的相机取景，不要求拍摄次数。
  const walkAround = level.courseUnit === "studio";
  const toolSkill = findSkill(level.skills[0] ?? "");
  // 进来就先报：这一关的主要动作现在能不能做，以及该去哪里修。
  const gate = blockingDiagnosis(connection, walkAround ? CAPTURE_VIEW_COMMAND : "read_scene");
  /** §9 起开练也要求先选定窗口；掉线时不排队、不拉新进程。 */
  const openGate = blockingDiagnosis(connection, "open_exercise");
  const issue = block ?? gate;

  return (
    <section className="studio-level" aria-labelledby="studio-level-title">
      <nav className="studio-level-levels" aria-label="实练练习">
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
        {toolSkill && <ToolHint skill={toolSkill} />}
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
          onClick={() => setHintIndex((i) => Math.min(i + 1, level.hints.length - 1))}
        >
          翻看提示
        </button>
        {level.hints[hintIndex] && <p className="course-note">{level.hints[hintIndex].text}</p>}
      </div>

      <div className="studio-views">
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
              →
            </a>
          </div>
        )}
        {attemptReady ? (
          <>
            {walkAround ? (
              <>
                <p>
                  已拍下 {state.captures.length}/3 个观察位置
                  {state.captures.length === 0 && " · 先拍下第 1 张，才能检查画面"}
                </p>
                <button
                  type="button"
                  className="course-secondary"
                  disabled={
                    pending !== undefined ||
                    state.captures.length >= MAX_CAPTURES ||
                    gate !== undefined
                  }
                  title={
                    gate?.title ??
                    (state.captures.length >= MAX_CAPTURES
                      ? "三个位置都拍好了，可以直接检查画面"
                      : pending
                        ? "正在等 Blender 回执"
                        : undefined)
                  }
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
              disabled={
                pending !== undefined ||
                (walkAround && state.captures.length === 0) ||
                gate !== undefined
              }
              title={
                gate?.title ??
                (walkAround && state.captures.length === 0
                  ? "先在 Blender 里拍下第 1 张观察位置"
                  : undefined)
              }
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
              重新开始这个练习
            </button>
          </>
        ) : (
          <>
            <p>这个练习还没打开。打开后，同一组静物会出现在你的 Blender 里。</p>
            <button
              type="button"
              className="course-primary"
              disabled={pending !== undefined}
              title={openGate?.title}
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
      {state.homeworkNote && (
        <p className="course-note" role="status">
          {state.homeworkNote}
        </p>
      )}
      {state.homework && state.homework.length > 0 && (
        <div className="studio-homework">
          <h4>我的作业（本关）</h4>
          <ul>
            {state.homework.slice(0, 5).map((item) => (
              <li key={item.homeworkId}>
                {item.imageState === "ready" && item.image ? (
                  <a
                    href={item.image.url}
                    target="_blank"
                    rel="noopener"
                    aria-label={`打开 ${new Date(item.savedAt).toLocaleString("zh-CN")} 的作业大图`}
                  >
                    <img
                      src={item.image.url}
                      alt={`作业画面 · 命中度 ${Math.round(item.score * 100)}%`}
                      width={160}
                    />
                  </a>
                ) : (
                  <span>画面缺失，成绩仍然有效。</span>
                )}
                <div>
                  命中度 {Math.round(item.score * 100)}% · {item.passed ? "过关" : "未过关"} ·{" "}
                  {new Date(item.savedAt).toLocaleString("zh-CN", {
                    month: "numeric",
                    day: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </div>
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
    </section>
  );
}
