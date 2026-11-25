import { useState } from "react";
import { BlenderViewportStage, type StageTab } from "../course/blender-viewport";
import { imageUrlOf } from "../homework-image";
import { feedbackFor, imageFor } from "./classroom-helpers";
import { ShadowCheckPanel } from "./shadow-check-panel";
import { ShadowGuidePanel } from "./shadow-guide-panel";
import { useShadowLevel } from "./use-shadow-level";

export function LiveShadowLevel({
  sound,
  onSaved,
}: {
  sound?: boolean;
  onSaved: (stars: number) => void;
}) {
  const [stageTab, setStageTab] = useState<StageTab>("media");
  const {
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
  } = useShadowLevel({ sound, onSaved });

  return (
    <>
      <nav className="game-breadcrumb" aria-label="当前位置">
        <a href="#map">光影</a> / 1 · {level.title}
      </nav>
      <div className="practice-unified-spread">
        <div className="practice-guide-column">
          <span className="practice-kicker">光影 · {level.title}</span>
          <header>
            <h1 className="slide-title">{level.title}</h1>
            <p>{level.goal}</p>
          </header>
          <div className="practice-progress-track" aria-hidden="true">
            <div
              className="practice-progress-fill"
              style={{
                width: `${score !== undefined ? Math.max(15, score) : connected ? 35 : 10}%`,
              }}
            />
          </div>
          <div className="shadow-page-flip" role="tablist" aria-label="左栏翻页">
            <button
              type="button"
              role="tab"
              aria-selected={panel === "guide"}
              onClick={() => setPanel("guide")}
            >
              操作指引
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={panel === "check"}
              onClick={() => setPanel("check")}
            >
              这次检查{score === undefined ? "" : ` · 命中度 ${score}%`}
            </button>
          </div>
          {panel === "guide" && (
            <ShadowGuidePanel
              level={level}
              stageTab={stageTab}
              prediction={prediction}
              onPredict={setPrediction}
              shadowRevealed={Boolean(grade?.passed || shadowTold)}
              pending={pending}
              connected={connected}
              submissionId={submissionId}
              hint={hint}
              onToggleHint={() => setHint(!hint)}
              notice={notice}
              error={error}
              onOpen={(restart) => void open(restart)}
              onAct={(command) => void act(command)}
            />
          )}
          {panel === "check" && (
            <ShadowCheckPanel
              level={level}
              score={score}
              grade={grade}
              coverage={coverage}
              tip={tip}
              yellowLine={yellowLine}
              submissionId={submissionId}
              explanation={explanation}
              onExplanationChange={setExplanation}
              pending={pending}
              onSave={() => void save()}
              homeworkNote={homeworkNote}
              homework={homework}
            />
          )}
        </div>
        <BlenderViewportStage
          lessonTitle={`光影 · ${level.title}`}
          connected={connected}
          activeTab={stageTab}
          onTabChange={setStageTab}
          mediaContent={
            <figure className="game-task-figure">
              <div className="game-task-image">
                <img src={imageFor(level, "start")} alt="立方体和球体放在地面上的起始场景" />
              </div>
              <figcaption>起始构图 · 移动主光让立方体投影落进红格并停在黄线前</figcaption>
            </figure>
          }
          onOpenExercise={() => void open()}
          openDisabled={pending}
          onQuickCheck={connected && !submissionId ? () => void act("read_scene") : undefined}
          quickCheckLabel="检查影子"
          quickCheckDisabled={pending}
          stepHint={level.goal}
          feedbackStrip={{
            imageUrl: homework[0] ? imageUrlOf(homework[0]) : undefined,
            imageAlt: "最近一次影子检查实机画面",
            capturedAt: homework[0]?.savedAt
              ? new Date(homework[0].savedAt).toLocaleTimeString("zh-CN", {
                  hour: "2-digit",
                  minute: "2-digit",
                })
              : undefined,
            verdict: grade
              ? `命中度 ${Math.round(grade.score * 100)}% · ${feedbackFor(level, grade.score)}`
              : undefined,
            passed: grade?.passed,
            shotStatus: homework[0] ? "实机原图已存档" : undefined,
            onRetryShot: () => void act("read_scene"),
            retryDisabled: pending || !connected || Boolean(submissionId),
            retryReason: !connected
              ? "先连上 Blender"
              : submissionId
                ? "本练已保存"
                : undefined,
          }}
        />
      </div>
    </>
  );
}
