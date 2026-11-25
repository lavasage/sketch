import { useEffect, useMemo, useState, type MouseEvent } from "react";
import type {
  AttemptRef,
  CheckResult,
  ExerciseBackend,
  ExerciseImage,
  ExerciseKind,
  ImageMark,
} from "./contracts";
import type { ExercisePlan } from "./plan";
import { capabilityLabels, missingCapabilities } from "./backend";
import { practiceSourceLabel } from "./practice-source";
import { BlenderViewportStage, type StageTab } from "../course/blender-viewport";
import "./exercise-page.css";

export const kindLabels: Record<ExerciseKind, string> = {
  "view-capture": "换视角拍摄",
  "setup-adjust": "摆放与微调",
  "modeling-steps": "建模步骤卡",
  perspective: "透视与消失线",
  annotate: "图上标注",
  "param-compare": "单参数对照",
  "preset-match": "真实光源",
  reflect: "一句话说明",
};

const groupColors = ["var(--blue-pencil)", "var(--vermilion)", "var(--pencil-8b)"];

/** 图版：学生画面、渲染状态、透视线和图上标记。 */
function Plate({
  image,
  caption,
  marks,
  onMark,
}: {
  image: ExerciseImage | undefined;
  caption: string;
  marks?: ImageMark[];
  onMark?: (at: [number, number]) => void;
}) {
  const groups = useMemo(
    () => [...new Set((image?.overlay ?? []).map((line) => line.group))],
    [image?.overlay],
  );
  if (!image || image.state === "missing")
    return (
      <figure className="ex-plate ex-plate-empty">
        <p>打开练习并检查一次后，这里显示你的画面。</p>
      </figure>
    );
  if (image.state === "rendering")
    return (
      <figure className="ex-plate ex-plate-empty">
        <p>正在渲染素描效果……分数已经出来，画面稍后自动出现。</p>
      </figure>
    );
  const click = (event: MouseEvent<HTMLDivElement>) => {
    if (!onMark) return;
    const box = event.currentTarget.getBoundingClientRect();
    onMark([(event.clientX - box.left) / box.width, (event.clientY - box.top) / box.height]);
  };
  return (
    <figure className="ex-plate">
      <div className="ex-plate-canvas" data-markable={Boolean(onMark) || undefined} onClick={click}>
        <img src={image.url} alt={caption} />
        {image.state === "preview" && <span className="ex-badge">预览图（未渲染）</span>}
        {image.overlay && (
          <svg viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true">
            {image.overlay.map((line, index) => (
              <line
                key={index}
                x1={line.from[0]}
                y1={line.from[1]}
                x2={line.to[0]}
                y2={line.to[1]}
                stroke={groupColors[groups.indexOf(line.group) % groupColors.length]}
                strokeWidth={0.004}
                strokeDasharray="0.012 0.008"
              />
            ))}
          </svg>
        )}
        {marks?.map((mark) => (
          <span
            key={mark.label}
            className="ex-mark"
            data-kind={mark.kind}
            style={{
              left: `${mark.at[0] * 100}%`,
              top: `${mark.at[1] * 100}%`,
              ...(mark.size
                ? { width: `${mark.size[0] * 100}%`, height: `${mark.size[1] * 100}%` }
                : {}),
            }}
          >
            {mark.label}
          </span>
        ))}
      </div>
      <figcaption>
        {caption}
        {groups.length > 0 && (
          <span className="ex-legend">
            {groups.map((group, index) => (
              <span key={group} style={{ color: groupColors[index % groupColors.length] }}>
                — {group}
              </span>
            ))}
          </span>
        )}
      </figcaption>
    </figure>
  );
}

const TERM_LABELS: Record<string, string> = {
  front: "正前视图",
  side: "右侧视图",
  top: "顶视图",
  names: "点选静物名称",
  face: "正面正对相机",
  corner: "看到相邻两个侧面",
  pitch: "相机上下俯仰角",
  ortho: "切换至正交视图",
  size: "方盒尺寸",
  sideLight: "主光在侧面",
  type: "灯光种类",
  direction: "来光高度",
  energy: "灯光强度",
  warmth: "灯光冷暖",
  ratio: "主辅光强度比",
  value: "基础色深浅",
  roughness: "表面粗糙度",
  metallic: "金属度",
  transmission: "玻璃透射",
  assigned: "三件静物配材质",
  order: "前中后由近到远",
  overlap: "前景与中景遮挡关系",
  focus: "景深对焦在中景",
  enabled: "相机景深已开启",
  aperture: "光圈在范围内",
  aspect: "横竖画幅比例",
  align: "相机对齐当前视角",
};

const QUICK_JUDGMENTS: Record<string, Array<{ group: string; options: string[] }>> = {
  "perspective-04-ortho": [
    { group: "透视视图里，退深的那组平行边：", options: ["朝消失点收拢", "保持互相平行"] },
    { group: "正交视图里，同一组边：", options: ["保持互相平行", "朝消失点收拢"] },
  ],
  "light-04-kinds": [
    {
      group: "对比两种灯的投影边缘：",
      options: ["点光更硬、面光更软", "面光更硬、点光更软", "两者差不多"],
    },
  ],
  "material-05-assign": [
    {
      group: "你主要靠哪条明暗线索认出质感？",
      options: ["高光大小与边缘软硬", "暗部里的环境倒影", "轮廓内透出的背景线"],
    },
  ],
  "space-04-mark-layers": [
    {
      group: "图上哪条线索最能证明前后层次？",
      options: ["前面轮廓截断了后面的边线", "前景清晰、远景虚化", "两者共同交代了前后"],
    },
  ],
};

function TermResults({ result, plan }: { result: CheckResult | undefined; plan: ExercisePlan }) {
  if (!result?.score && !result?.imageOnly) return null;
  const labelOf = (term: { id: string; label?: string }) =>
    term.label ??
    plan.terms?.find((item) => item.id === term.id)?.label ??
    TERM_LABELS[term.id] ??
    term.id;
  return (
    <section className="ex-results" aria-label="检查结果">
      {result.score && (
        <p className="ex-score" data-passed={result.score.passed}>
          {result.score.passed ? "达到要求" : "还没达到要求"} · 命中度{" "}
          {Math.round(result.score.score * 100)}%
        </p>
      )}
      <ul>
        {result.score?.terms.map((term) => (
          <li key={term.id} data-hit={term.hit >= 1}>
            <strong>{labelOf(term)}</strong>
            <span>{term.hit >= 1 ? "已到位" : `待调整 · ${Math.round(term.hit * 100)}%`}</span>
            {term.advice && <small>{term.advice}</small>}
          </li>
        ))}
        {result.imageOnly?.map((item) => (
          <li key={item.id} data-hit="pending">
            <strong>{item.label}</strong>
            <span>待看图确认</span>
            <small>机器读不出这一项，请看{item.view ?? "指定视角"}的图核对。</small>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** 一张练习页。页面只依赖 `ExercisePlan` 与 `ExerciseBackend`。 */
export function ExercisePage({ plan, backend }: { plan: ExercisePlan; backend: ExerciseBackend }) {
  const [attempt, setAttempt] = useState<AttemptRef>();
  const [pending, setPending] = useState<string>();
  const [error, setError] = useState("");
  const [result, setResult] = useState<CheckResult & { side?: "before" | "after" }>();
  const [image, setImage] = useState<ExerciseImage>();
  const [pair, setPair] = useState<{ before?: ExerciseImage; after?: ExerciseImage }>({});
  const [intents, setIntents] = useState<Record<string, string>>({});
  const [stepIndex, setStepIndex] = useState(0);
  const [preset, setPreset] = useState<string>();
  const [prediction, setPrediction] = useState<number>();
  const [marks, setMarks] = useState<ImageMark[]>([]);
  const [reflectText, setReflectText] = useState("");
  const [quickPicks, setQuickPicks] = useState<Record<string, string>>({});
  // 独立窗口主架构：右侧默认停在「示范与回图」。
  const [stageTab, setStageTab] = useState<StageTab>("media");
  const [captures, setCaptures] = useState(0);
  const [saved, setSaved] = useState("");
  const [beforeReadings, setBeforeReadings] = useState<
    Record<string, string | number | boolean | null> | undefined
  >();
  const [compareNote, setCompareNote] = useState("");

  // 切关重置并从连接器恢复已有练习和作业，刷新页面不丢成绩与画面。
  useEffect(() => {
    let active = true;
    setAttempt(undefined);
    setResult(undefined);
    setImage(undefined);
    setPair({});
    setError("");
    setSaved("");
    setStepIndex(0);
    setQuickPicks({});
    setStageTab("media");
    if (!backend.restore) return;
    void backend.restore(plan.lessonId).then((restored) => {
      if (!active || !restored) return;
      if (restored.attempt) setAttempt(restored.attempt);
      if (restored.result) {
        setResult(restored.result);
        setImage(restored.result.image);
      }
      if (restored.pair) setPair(restored.pair);
    });
    return () => {
      active = false;
    };
  }, [backend, plan.lessonId]);

  // 作业图异步：渲染中持续轮询，直到出正式图或预览图（最多 30 秒）。
  useEffect(() => {
    if (!result || result.image.state !== "rendering") return;
    let active = true;
    let timer: number | undefined;
    let tries = 0;
    const side = result.side;
    const poll = () => {
      void backend.refreshImage(result.homeworkId).then((next) => {
        if (!active) return;
        if (side) setPair((current) => ({ ...current, [side]: next }));
        setImage(next);
        tries += 1;
        if (next.state === "rendering" && tries < 25) {
          timer = window.setTimeout(poll, 1200);
        }
      });
    };
    poll();
    return () => {
      active = false;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [backend, result]);

  const intentGroups = plan.intents ?? [];
  const intentsReady = intentGroups.every((group) => intents[group.group]);
  const step = plan.steps?.[stepIndex];
  const scoredSteps = plan.steps?.some((item) => item.scored) ?? false;
  const nextMark = plan.marks?.[marks.length];
  const missing = missingCapabilities(plan);

  useEffect(() => {
    if (plan.kind !== "annotate") return;
    if (!attempt) {
      setMarks([]);
      return;
    }
    try {
      const raw = window.localStorage.getItem(
        `sketch.marks.${plan.unit}:${plan.lessonId}:${attempt.attemptId}:marks`,
      );
      if (!raw) {
        setMarks([]);
        return;
      }
      const saved = JSON.parse(raw) as { marks?: ImageMark[] };
      setMarks(Array.isArray(saved.marks) ? saved.marks : []);
    } catch {
      setMarks([]);
    }
  }, [plan.kind, plan.lessonId, plan.unit, attempt]);

  async function run(label: string, task: () => Promise<void>) {
    setPending(label);
    setError("");
    try {
      await task();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setPending(undefined);
    }
  }

  const open = () =>
    run("opening", async () => {
      setAttempt(await backend.open(plan.lessonId));
    });

  const check = (side?: "before" | "after") =>
    run("checking", async () => {
      if (!attempt) return;
      const chosen = intentGroups.map((group) => intents[group.group] ?? "");
      const intentId = matching && preset ? preset : chosen;
      const next = await backend.check({
        attemptId: attempt.attemptId,
        lessonId: plan.lessonId,
        ...(matching && preset ? { intentId: preset } : {}),
        ...(!matching && intentGroups.length === 1 ? { intentId: intentId[0] } : {}),
        ...(!matching && intentGroups.length > 1 ? { intentId } : {}),
        ...(step?.scored ? { stepId: step.id } : {}),
        ...(side ? { side } : {}),
        ...(plan.lessonId === "space-04-mark-layers"
          ? { marksReady: marks.length >= (plan.marks?.length ?? 0) }
          : {}),
      });
      setResult(side ? { ...next, side } : next);
      setImage(next.image);
      if (side === "before") {
        setBeforeReadings(next.readings);
        setCompareNote("");
      }
      if (side === "after") {
        const unchanged =
          beforeReadings !== undefined &&
          next.readings !== undefined &&
          JSON.stringify(beforeReadings) === JSON.stringify(next.readings);
        setCompareNote(unchanged ? "前后参数没有变化。先改对焦或这一项的数值，再拍对照后。" : "");
      }
      if (side) setPair((current) => ({ ...current, [side]: next.image }));
      if (step?.scored && next.score?.passed && plan.steps && stepIndex < plan.steps.length - 1)
        setStepIndex(stepIndex + 1);
    });

  const capture = () =>
    run("capturing", async () => {
      if (!attempt || !backend.capture) return;
      const next = await backend.capture(attempt.attemptId);
      setCaptures((count) => count + next.captured);
      setImage(next.image);
    });

  const applyPreset = (id: string) =>
    run("preset", async () => {
      setPreset(id);
      if (attempt && backend.applyLightPreset)
        await backend.applyLightPreset(attempt.attemptId, id);
    });

  const saveMarks = () =>
    run("saving", async () => {
      if (!result) return;
      if (!attempt) return;
      await backend.saveAnswer(`${plan.unit}:${plan.lessonId}:${attempt.attemptId}:marks`, {
        kind: "marks",
        homeworkId: result.homeworkId,
        marks,
      });
      setSaved("标记已保存。");
    });

  const saveReflect = (picksOverride?: Record<string, string>) =>
    run("saving", async () => {
      const picks = picksOverride ?? quickPicks;
      const summary = Object.entries(picks)
        .map(([k, v]) => `${k}${v}`)
        .join("；");
      const text = [summary, reflectText.trim()].filter(Boolean).join("｜");
      await backend.saveAnswer(`${plan.unit}:${plan.lessonId}:reflect`, {
        kind: "reflect",
        text: text || "已完成画面对照判断",
        selfCheck: [],
      });
      setSaved("已记下你的判断。");
    });

  const savePredict = (choice: number) =>
    run("saving", async () => {
      setPrediction(choice);
      await backend.saveAnswer(`${plan.unit}:${plan.lessonId}:predict`, {
        kind: "predict",
        choice,
      });
    });

  const placeMark = (at: [number, number]) => {
    if (!nextMark) return;
    setMarks((current) => [
      ...current,
      nextMark.kind === "rect"
        ? {
            label: nextMark.label,
            kind: "rect",
            at: [at[0] - 0.08, at[1] - 0.05],
            size: [0.16, 0.1],
          }
        : { label: nextMark.label, kind: "point", at },
    ]);
  };

  const comparing = plan.kind === "param-compare" && plan.compare;
  const matching = plan.kind === "preset-match";
  const quickGroups = QUICK_JUDGMENTS[plan.lessonId] ?? [];
  const stepPct = plan.steps?.length
    ? Math.round(((stepIndex + 1) / plan.steps.length) * 100)
    : result?.score?.passed
      ? 100
      : attempt
        ? 50
        : 15;

  const mediaContent = (
    <div className="ex-plate-area">
      {comparing ? (
        <div className="ex-pair">
          <Plate
            image={pair.before}
            caption={`对照前 · ${plan.compare?.param}：${plan.compare?.before}`}
          />
          <Plate
            image={pair.after}
            caption={`对照后 · ${plan.compare?.param}：${plan.compare?.after}`}
          />
        </div>
      ) : matching ? (
        <div className="ex-pair">
          <figure className="ex-plate">
            <div className="ex-plate-canvas">
              <img src={plan.sample} alt="参考照片" />
            </div>
            <figcaption>
              参考 · {plan.presets?.find((item) => item.id === preset)?.label ?? "先选一种光源"}
            </figcaption>
          </figure>
          <Plate image={image} caption="你的画面" />
        </div>
      ) : (
        <Plate
          image={image ?? (plan.sample ? { state: "ready", url: plan.sample } : undefined)}
          caption={
            image
              ? plan.kind === "annotate"
                ? "在画面上点击，依次标出要求的位置"
                : "你的画面"
              : "参考示范图"
          }
          marks={marks}
          {...(plan.kind === "annotate" && image?.state === "ready" ? { onMark: placeMark } : {})}
        />
      )}
    </div>
  );

  return (
    <section className="practice-unified-spread" aria-label={plan.title}>
      <div className="practice-guide-column">
        <span className="practice-kicker">
          {kindLabels[plan.kind]} · {plan.title}
        </span>
        <h1 className="slide-title">{plan.title}</h1>
        <p className="ex-goal">{plan.goal}</p>
        <div className="practice-progress-track" aria-hidden="true">
          <div className="practice-progress-fill" style={{ width: `${stepPct}%` }} />
        </div>
        {attempt?.practiceSource && (
          <p className="ex-note" data-source={attempt.practiceSource}>
            {practiceSourceLabel(attempt.practiceSource)}
          </p>
        )}

        {plan.predict && (
          <fieldset className="ex-block">
            <legend>先猜一猜（不评对错）</legend>
            <p>{plan.predict.prompt}</p>
            <div className="ex-options">
              {plan.predict.options.map((option, index) => (
                <button
                  key={option}
                  type="button"
                  data-selected={prediction === index}
                  disabled={prediction !== undefined}
                  onClick={() => void savePredict(index)}
                >
                  {option}
                </button>
              ))}
            </div>
          </fieldset>
        )}

        {intentGroups.map((group) => (
          <fieldset className="ex-block" key={group.group}>
            <legend>{group.prompt}</legend>
            <div className="ex-options">
              {group.options.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  data-selected={intents[group.group] === option.id}
                  title={option.description}
                  onClick={() =>
                    setIntents((current) => ({ ...current, [group.group]: option.id }))
                  }
                >
                  {option.label}
                </button>
              ))}
            </div>
          </fieldset>
        ))}

        {plan.presets && (
          <fieldset className="ex-block">
            <legend>选一种真实光源</legend>
            <div className="ex-presets">
              {plan.presets.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  data-selected={preset === item.id}
                  onClick={() => void applyPreset(item.id)}
                >
                  <strong>{item.label}</strong>
                  <small>{item.description}</small>
                </button>
              ))}
            </div>
          </fieldset>
        )}

        {plan.steps && (
          <ol className="ex-steps">
            {plan.steps.map((item, index) => (
              <li
                key={item.id}
                data-state={
                  scoredSteps
                    ? index < stepIndex
                      ? "done"
                      : index === stepIndex
                        ? "current"
                        : "locked"
                    : "current"
                }
              >
                <strong>{item.title}</strong>
                {(!scoredSteps || index === stepIndex) && (
                  <>
                    <span>{item.goal}</span>
                    <small>{item.keys}</small>
                  </>
                )}
              </li>
            ))}
          </ol>
        )}

        {plan.marks && (
          <p className="ex-note">
            {nextMark
              ? `下一处：${nextMark.label}（切到右侧「示范与回图」后直接点击画面）`
              : "都标好了。"}
          </p>
        )}

        <div className="ex-actions">
          {!attempt ? (
            <button
              type="button"
              className={stageTab === "live" ? "course-secondary" : "course-primary"}
              disabled={Boolean(pending)}
              onClick={() => {
                void open().then(() => setStageTab("live"));
              }}
            >
              {pending === "opening" ? "正在打开……" : "启动并连接 Blender"}
            </button>
          ) : (
            <>
              {plan.kind === "view-capture" && (
                <button
                  type="button"
                  className="course-secondary"
                  disabled={Boolean(pending)}
                  onClick={() => void capture()}
                >
                  拍一张（已拍 {captures}）
                </button>
              )}
              {comparing ? (
                <>
                  <button
                    type="button"
                    className="course-secondary"
                    disabled={Boolean(pending)}
                    onClick={() => void check("before")}
                  >
                    拍对照前
                  </button>
                  <button
                    type="button"
                    className="course-primary"
                    disabled={Boolean(pending) || !pair.before}
                    onClick={() => {
                      void check("after").then(() => setStageTab("media"));
                    }}
                  >
                    拍对照后并对比
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="course-primary"
                  disabled={Boolean(pending) || !intentsReady || (matching && !preset)}
                  title={!intentsReady ? "先选一个意图" : undefined}
                  onClick={() => {
                    void check().then(() => {
                      if (plan.kind === "annotate" || plan.kind === "perspective") {
                        setStageTab("media");
                      }
                    });
                  }}
                >
                  {pending === "checking" ? "正在检查……" : step?.scored ? "检查这一步" : "检查"}
                </button>
              )}
              {plan.marks && marks.length === plan.marks.length && (
                <button
                  type="button"
                  className="course-secondary"
                  disabled={Boolean(pending)}
                  onClick={() => void saveMarks()}
                >
                  保存标记
                </button>
              )}
            </>
          )}
        </div>

        {result?.recognition && (
          <p className="ex-note" data-selected={result.recognition.selected ? "yes" : "no"}>
            {result.recognition.message}
          </p>
        )}

        {plan.lessonId === "space-04-mark-layers" && marks.length < (plan.marks?.length ?? 0) && (
          <p className="ex-note">先在画面上标出前、中、后三处，这一关才记通过。</p>
        )}
        {compareNote && (
          <p className="ex-note" role="status">
            {compareNote}
          </p>
        )}

        <TermResults result={result} plan={plan} />

        {missing.length > 0 && (
          <p className="ex-note">待接入：{missing.map((id) => capabilityLabels[id]).join("、")}</p>
        )}

        {(plan.reflect || quickGroups.length > 0) && (
          <div className="visual-judge-box">
            <p className="visual-judge-title">
              {plan.reflect?.prompt ?? "对照画面，直接点选你的判断"}
            </p>
            {quickGroups.map((group) => (
              <div key={group.group}>
                <p className="ex-note">{group.group}</p>
                <div className="visual-chip-row">
                  {group.options.map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      className="visual-chip"
                      data-selected={quickPicks[group.group] === opt || undefined}
                      onClick={() => {
                        const next = { ...quickPicks, [group.group]: opt };
                        setQuickPicks(next);
                        void saveReflect(next);
                      }}
                    >
                      {opt}
                    </button>
                  ))}
                </div>
              </div>
            ))}
            <details className="optional-note-details">
              <summary>补充一句个人观察笔记（选填，不填也可过关）</summary>
              <textarea
                value={reflectText}
                placeholder={plan.reflect?.template || "想补充记录可写在这里……"}
                rows={2}
                onChange={(event) => setReflectText(event.currentTarget.value)}
              />
              {reflectText.trim() && (
                <button
                  type="button"
                  className="course-secondary"
                  disabled={Boolean(pending)}
                  onClick={() => void saveReflect()}
                >
                  保存补充笔记
                </button>
              )}
            </details>
          </div>
        )}

        <p className="ex-status" role="status">
          {error || saved}
        </p>
      </div>

      <BlenderViewportStage
        lessonTitle={plan.title}
        connected={Boolean(attempt)}
        activeTab={stageTab}
        onTabChange={setStageTab}
        mediaContent={mediaContent}
        onOpenExercise={() => void open()}
        openDisabled={Boolean(pending)}
        onQuickCheck={
          attempt && !comparing && intentsReady && (!matching || Boolean(preset))
            ? () => void check()
            : undefined
        }
        quickCheckLabel={step?.scored ? "检查这一步" : "检查当前画面"}
        quickCheckDisabled={Boolean(pending)}
        stepHint={step?.goal ?? plan.goal}
        feedbackStrip={{
          imageUrl: image?.state === "ready" || image?.state === "preview" ? image.url : undefined,
          imageAlt: `${plan.title} 最近一次实机画面`,
          verdict: result?.score
            ? `${result.score.passed ? "达到要求" : "还没达到要求"} · 命中度 ${Math.round(result.score.score * 100)}%`
            : undefined,
          passed: result?.score?.passed,
          shotStatus:
            image?.state === "rendering"
              ? "正在生成实机画面…"
              : image?.state === "ready"
                ? "实机原图已存档"
                : undefined,
          onRetryShot: !comparing ? () => void check() : () => void check("after"),
          retryDisabled: Boolean(pending) || !attempt || !intentsReady || (matching && !preset),
          retryReason: !attempt
            ? "先连上 Blender"
            : !intentsReady
              ? "先选一个意图"
              : matching && !preset
                ? "先选一种光源"
                : undefined,
        }}
      />
    </section>
  );
}
