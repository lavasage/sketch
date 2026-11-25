import { useMemo, useRef, useState } from "react";
import { localConnectorBase } from "../blender-classroom-live";
import { blockingDiagnosis } from "../connection-diagnosis";
import { originalShotOf, shotSourceLabel } from "../homework-image";
import { findSkill, type Unit } from "./course-data";
import {
  BlenderViewportStage,
  viewportStatusLine,
  type StageFeedback,
  type StageTab,
} from "./blender-viewport";
import { PracticeGuide } from "./practice-guide";
import { StudioActionSteps } from "./studio-action-steps";
import {
  CAPTURE_VIEW_COMMAND,
  feedbackFor,
  guideLevel,
  levelReveal,
  placeDoc,
  resolveUnitLevels,
  structureSourceLine,
  studioDoc,
  type ViewReport,
} from "./studio-level-helpers";
import { StudioMediaPanel } from "./studio-media-panel";
import { useStudioGrading } from "./use-studio-grading";
import { useStudioJudge } from "./use-studio-judge";
import { useStudioSession } from "./use-studio-session";

/**
 * 「走进画室」「构图」单元的实练框架。
 *
 * 连接与关卡契约：
 * - 按 `POST /attempts` 的可选 `lessonId` 开对应副本，`GET /status?lessonId=` 取那一槽的当前练习；
 * - 判分口径按回执里的 `unit`（studio／composition）分，不按 `templateId`（三份副本都是 light）；
 * - 一次观察 = 一张「拍一张」回执；按回执 ID 去重，0/3 到 3/3 都来自真实回执，不伪造。
 */
export function StudioLevel({
  unit,
  onLessonChange,
}: {
  unit: Unit;
  sound?: boolean;
  onLessonChange?: (lessonId: string) => void;
}) {
  const levels = useMemo(() => resolveUnitLevels(unit.id), [unit.id]);
  const [levelIndex, setLevelIndex] = useState(0);
  const level = levels[levelIndex];
  // 独立窗口主架构：右侧默认停在「示范与回图」，学生自己的画面优先。
  const [stageTab, setStageTab] = useState<StageTab>("media");
  /** 右栏面板：对照示范 / 我的画面。 */
  const [mediaPanel, setMediaPanel] = useState<"demo" | "mine">("demo");
  /** 视窗回执：左栏状态句与右栏顶栏读同一份。 */
  const [viewReport, setViewReport] = useState<ViewReport>({ detached: false, docked: false });
  const quickCheck = useRef<() => void>(() => undefined);

  const judge = useStudioJudge();
  const session = useStudioSession({
    unitId: unit.id,
    level,
    onLessonChange,
    onLessonReset: (hasHomework) => {
      // 右栏默认停在「我的画面」：这一课的主线是学生的实机画面，没有记录时才退回示范。
      setMediaPanel(hasHomework ? "mine" : "demo");
    },
    onExerciseOpened: () => setStageTab("live"),
    setIdentifyFeedback: judge.setIdentifyFeedback,
  });

  const grading = useStudioGrading({
    level,
    attempt: session.attempt,
    state: session.state,
    patch: session.patch,
    readScene: session.readScene,
    setBlock: session.setBlock,
    setPending: session.setPending,
  });

  if (!level) {
    return <p className="course-note">这个单元的练习还没配好。</p>;
  }

  // 画室按三次「拍一张」判分；构图判这一眼的相机取景，不要求拍摄次数。
  const walkAround = level.courseUnit === "studio";
  const guided = guideLevel(level);
  const hasToolSkill = (level.skills ?? []).some((id) => findSkill(id) !== undefined);
  // 进来就先报：这一关的主要动作现在能不能做，以及该去哪里修。
  const gate = blockingDiagnosis(session.connection, walkAround ? CAPTURE_VIEW_COMMAND : "read_scene");
  /** §9 起开练也要求先选定窗口；掉线时不排队、不拉新进程。 */
  const openGate = blockingDiagnosis(session.connection, "open_exercise");
  const issue = session.block ?? gate;
  const reward =
    (unit.id === "studio" || unit.id === "composition") &&
    (session.state.grade?.passed ||
      session.state.homework?.some((item) => item.passed && !item.stepId))
      ? levelReveal(level)
      : undefined;

  const stageProgress = walkAround
    ? Math.min(100, Math.round(((session.state.captures.length + (judge.pickedCue ? 1 : 0)) / 4) * 100))
    : levels.length > 0
      ? Math.round(((levelIndex + 1) / levels.length) * 100)
      : 100;

  const viewLine = viewportStatusLine({
    connected: session.attemptReady && gate === undefined,
    detached: viewReport.detached,
    fullscreen: false,
    status: viewReport.status,
  });

  const mediaContent = (
    <StudioMediaPanel
      unitId={unit.id}
      level={level}
      walkAround={walkAround}
      attemptId={session.attempt?.attemptId}
      captures={session.state.captures}
      homework={session.state.homework}
      hasToolSkill={hasToolSkill}
      reward={reward}
      mediaPanel={mediaPanel}
      onMediaPanelChange={setMediaPanel}
      onBackToLive={() => setStageTab("live")}
      receipt={grading.receipt}
      pickedPhoto={judge.pickedPhoto}
      onPickPhoto={judge.setPickedPhoto}
      pickedFront={judge.pickedFront}
      onPickFront={judge.setPickedFront}
      pickedCue={judge.pickedCue}
      onPickCue={judge.setPickedCue}
    />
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
          {structureSourceLine(session.attempt?.practiceSource) ? (
            <p className="course-note">{structureSourceLine(session.attempt?.practiceSource)}</p>
          ) : (
            session.structureNote && <p className="course-note">{session.structureNote}</p>
          )}
        </header>

        <div className="practice-progress-track" aria-hidden="true">
          <div className="practice-progress-fill" style={{ width: `${stageProgress}%` }} />
        </div>

        {/* 视窗状态只报回执里的事实：贴没贴上、在独立窗口还是视窗里。 */}
        {session.attemptReady && (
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

        <StudioActionSteps
          levelId={level.id}
          attemptReady={session.attemptReady}
          walkAround={walkAround}
          guided={Boolean(guided)}
          stageTab={stageTab}
          pending={session.pending}
          gate={gate}
          openGate={openGate}
          captureCount={session.state.captures.length}
          identifyFeedback={judge.identifyFeedback}
          onIdentify={() => void session.checkStudioIdentify()}
          onCapture={() => void session.capture()}
          onCheckAndCompare={() => void grading.check().then(() => setStageTab("media"))}
          onCheck={() => void grading.check()}
          onOpenExercise={(restart) => void session.openExercise(restart)}
          onShowMine={() => {
            setMediaPanel("mine");
            setStageTab("media");
          }}
        />

        {guided && (
          <PracticeGuide
            key={level.id}
            unitId={unit.id}
            level={guided}
            busy={session.pending !== undefined}
            ready={session.attemptReady && gate === undefined}
            initialSnapshot={session.attempt?.initialSnapshot ?? undefined}
            catalog={
              unit.id === "structure"
                ? undefined
                : level.id === "composition-00-place"
                  ? placeDoc
                  : studioDoc
            }
            onRead={session.readScene}
            onScored={grading.keepScore}
            onStepChecked={grading.saveStepHomework}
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

        {session.state.grade && !guided && (
          <div className="studio-grade" role="status">
            <p className="studio-grade-score">
              命中度 {Math.round(session.state.grade.score * 100)}%
            </p>
            <p>{feedbackFor(level, session.state.grade.score)}</p>
          </div>
        )}

        {session.state.homeworkNote && (
          <p className="course-note" role="status">
            {session.state.homeworkNote}
          </p>
        )}

        {session.state.notice && (
          <p className="course-note" role="status">
            {session.state.notice}
          </p>
        )}
        {session.state.error && (
          <p className="unit-feedback" role="alert">
            {session.state.error}
          </p>
        )}
      </div>

      <BlenderViewportStage
        lessonTitle={`${unit.title} · ${level.title}`}
        connected={session.attemptReady && gate === undefined}
        defaultTab="media"
        openLabel={gate === undefined ? "打开这一练" : "启动并连接 Blender"}
        activeTab={stageTab}
        onTabChange={setStageTab}
        mediaContent={mediaContent}
        onOpenExercise={() => void session.openExercise()}
        openDisabled={session.pending !== undefined}
        onStatusChange={setViewReport}
        onQuickCheck={
          walkAround
            ? () => void session.capture()
            : guided
              ? () => quickCheck.current()
              : () => void grading.check()
        }
        quickCheckLabel={
          walkAround ? `拍一张 (${session.state.captures.length}/3)` : "检查当前画面"
        }
        quickCheckDisabled={session.pending !== undefined || gate !== undefined}
        stepHint={level.goal}
        feedbackStrip={(() => {
          const latestHw = session.state.homework?.[0];
          const receipt = grading.receipt;
          const matchedHw = receipt
            ? (session.state.homework ?? []).find((h) => h.commandId === receipt.commandId)
            : latestHw;
          const shot = matchedHw ? originalShotOf(matchedHw) : undefined;
          const fallbackUrl =
            receipt && session.attempt?.attemptId
              ? `${localConnectorBase()}/attempts/${encodeURIComponent(session.attempt.attemptId)}/frames/${encodeURIComponent(receipt.commandId)}.png`
              : undefined;
          const imageUrl = shot?.url ?? fallbackUrl;
          const verdict = receipt
            ? receipt.passed
              ? receipt.levelPassed
                ? "这一步到位，本练已通过。"
                : "这一步到位了。"
              : `还差 ${receipt.gaps.length} 处：${receipt.gaps[0] ?? "请按提示微调"}`
            : session.state.grade
              ? `命中度 ${Math.round(session.state.grade.score * 100)}% · ${feedbackFor(level, session.state.grade.score)}`
              : undefined;
          const shotStatus = matchedHw
            ? `${shot?.state === "ready" ? "实机原图已存档" : shot?.reason ?? "等待实机原图"}${shotSourceLabel(matchedHw.source) ? ` · ${shotSourceLabel(matchedHw.source)}` : ""}`
            : undefined;
          const strip: StageFeedback = {
            imageUrl,
            imageAlt: `${level.title} 最近一次实机画面`,
            capturedAt: matchedHw?.savedAt
              ? new Date(matchedHw.savedAt).toLocaleTimeString("zh-CN", {
                  hour: "2-digit",
                  minute: "2-digit",
                })
              : undefined,
            verdict,
            passed: receipt ? receipt.passed : session.state.grade?.passed,
            shotStatus,
            onRetryShot: () => {
              if (walkAround) void session.capture();
              else if (guided) quickCheck.current();
              else void grading.check();
            },
            retryDisabled: !session.attemptReady || session.pending !== undefined || gate !== undefined,
            retryReason: !session.attemptReady
              ? "先打开这一练"
              : gate !== undefined
                ? "先连上 Blender"
                : undefined,
          };
          return strip;
        })()}
      />
    </section>
  );
}
