import { useEffect, useRef, useState } from "react";
import { LiveShadowLevel } from "../blender-classroom";
import {
  findSkill,
  findUnit,
  imageForSlide,
  pptRoot,
  stageOrder,
  drawingStages,
  type Unit,
} from "./course-data";
import { loadProgress, type Progress } from "./progress";
import { StillLife } from "./still-life";
import { ToolCard } from "./tool-tray";

const steps = [
  { id: "read", label: "读" },
  { id: "look", label: "看" },
  { id: "do", label: "做" },
  { id: "compare", label: "比" },
  { id: "gain", label: "得" },
] as const;

type StepId = (typeof steps)[number]["id"];

function ReadStep({ unit }: { unit: Unit }) {
  const reading = unit.steps?.read ?? [];
  return (
    <section className="unit-step-panel" aria-labelledby="unit-read-title">
      <h2 id="unit-read-title">读 · 回到课件原页</h2>
      {reading.length === 0 ? (
        <p className="course-note">这一单元的课件页尚未接入。</p>
      ) : (
        <ol className="unit-reading-list">
          {reading.map((item) => (
            <li key={`${item.slide}-${item.title}`} className="unit-reading course-sheet">
              <div className="unit-reading-image">
                {imageForSlide(item.image) ? (
                  <img
                    src={imageForSlide(item.image)}
                    alt={`课件第 ${item.slide} 页 · ${item.title}`}
                  />
                ) : (
                  <p>第 {item.slide} 页原图见资料库</p>
                )}
                <span>课件第 {item.slide} 页</span>
              </div>
              <div>
                <h3>{item.title}</h3>
                <ul>
                  {item.points.map((point) => (
                    <li key={point}>{point}</li>
                  ))}
                </ul>
                {"review" in item && typeof item.review === "string" && (
                  <p className="course-note">{item.review}</p>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function LookStep({ unit }: { unit: Unit }) {
  const look = unit.steps?.look;
  const [choice, setChoice] = useState<number>();
  const [checked, setChecked] = useState(false);
  if (!look) return <p className="course-note">这一单元的观察问题尚未接入。</p>;

  const images = "images" in look ? (look.images ?? []) : look.image ? [look.image] : [];
  return (
    <section className="unit-step-panel" aria-labelledby="unit-look-title">
      <h2 id="unit-look-title">看 · 先预测，再验证</h2>
      <p className="unit-prompt">{look.prompt}</p>
      {images.length > 0 && (
        <div className="unit-look-images">
          {images.map((image) => (
            <img key={image} src={`${pptRoot}${image}`} alt={`观察用图 · ${image}`} />
          ))}
        </div>
      )}
      <fieldset className="unit-choices">
        <legend>你的判断</legend>
        {look.options.map((option, index) => (
          <label key={option}>
            <input
              type="radio"
              name={`look-${unit.id}`}
              checked={choice === index}
              onChange={() => {
                setChoice(index);
                setChecked(false);
              }}
            />
            {option}
          </label>
        ))}
      </fieldset>
      <button
        type="button"
        className="course-secondary"
        disabled={choice === undefined}
        onClick={() => setChecked(true)}
      >
        看解释
      </button>
      {checked && (
        <p className={`unit-feedback${choice === look.answer ? " is-right" : ""}`} role="status">
          {choice === look.answer ? "看对了。" : "再看一眼："} {look.explain}
        </p>
      )}
      {"assets" in look && typeof look.assets === "string" && (
        <p className="course-note">{look.assets}</p>
      )}
    </section>
  );
}

function CompareStep({ unit, progress }: { unit: Unit; progress: Progress }) {
  const compare = unit.steps?.compare;
  const frames = progress.frames;
  const [active, setActive] = useState(0);
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => {
    if (!zoomed) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setZoomed(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [zoomed]);

  if (!compare) return <p className="course-note">这一单元的对照素材尚未接入。</p>;

  const threeViews = compare.mine === "three-views";
  const mineLabel = threeViews ? "我的三张观察位置" : "我的取景画面";
  const emptyHint = threeViews
    ? "在真实 Blender 中绕静物拍下三个观察位置后，画面会回传到这里。"
    : "在真实 Blender 中完成一次「检查」后，画面会回传到这里。";
  const currentIndex = frames.length ? Math.min(active, frames.length - 1) : 0;
  const current = frames[currentIndex];

  return (
    <section className="unit-step-panel" aria-labelledby="unit-compare-title">
      <h2 id="unit-compare-title">比 · 把画摆在一起</h2>
      <p className="unit-prompt">{compare.prompt}</p>
      <div className="unit-compare-grid">
        <figure className="unit-frame course-sheet">
          {current ? (
            <>
              <button
                type="button"
                className="unit-frame-image"
                onClick={() => setZoomed(true)}
                aria-label={`放大第 ${currentIndex + 1} 次检查的画面`}
              >
                <img src={current.url} alt={mineLabel} />
                <span className="unit-frame-zoomhint">点图放大</span>
              </button>
              {frames.length > 1 && (
                <div className="unit-frame-strip" role="group" aria-label={`${mineLabel} · 前后切换`}>
                  {frames.map((frame, index) => (
                    <button
                      type="button"
                      key={frame.commandId}
                      className="unit-frame-thumb"
                      aria-pressed={index === currentIndex}
                      aria-label={`第 ${index + 1} 次检查的画面`}
                      onClick={() => setActive(index)}
                    >
                      <img src={frame.url} alt="" />
                      <span>{index + 1}</span>
                    </button>
                  ))}
                </div>
              )}
              <figcaption>
                {mineLabel} · 第 {currentIndex + 1} 次检查
              </figcaption>
            </>
          ) : (
            <>
              <div className="unit-frame-empty">
                <span>{mineLabel}</span>
                <p>{emptyHint}</p>
              </div>
              <figcaption>{mineLabel}</figcaption>
            </>
          )}
        </figure>
        {compare.references.map((reference) => (
          <figure className="unit-frame course-sheet" key={reference.image}>
            <img src={imageForSlide(reference.image)} alt={`名作 · 课件第 ${reference.slide} 页`} />
            <figcaption>名作 · 课件第 {reference.slide} 页</figcaption>
          </figure>
        ))}
        {compare.references.length === 0 && (
          <figure className="unit-frame course-sheet">
            <div className="unit-frame-empty">
              <span>名作</span>
              <p>本单元的名作对照将随课件页接入。</p>
            </div>
            <figcaption>名作</figcaption>
          </figure>
        )}
      </div>
      {zoomed && current && (
        <div
          className="frame-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={`放大的${mineLabel}`}
          onClick={() => setZoomed(false)}
        >
          <div className="frame-lightbox-paper course-sheet" onClick={(event) => event.stopPropagation()}>
            <header>
              <p>
                {mineLabel} · 第 {currentIndex + 1} 次检查
              </p>
              <button type="button" className="course-secondary" onClick={() => setZoomed(false)}>
                收起
              </button>
            </header>
            <img src={current.url} alt={`放大的${mineLabel}`} />
            {frames.length > 1 && (
              <div className="frame-lightbox-nav" role="group" aria-label="前后画面切换">
                <button
                  type="button"
                  className="course-secondary"
                  disabled={currentIndex === 0}
                  onClick={() => setActive(Math.max(0, currentIndex - 1))}
                >
                  前一张
                </button>
                <button
                  type="button"
                  className="course-secondary"
                  disabled={currentIndex === frames.length - 1}
                  onClick={() => setActive(Math.min(frames.length - 1, currentIndex + 1))}
                >
                  后一张
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

function GainStep({ unit, progress }: { unit: Unit; progress: Progress }) {
  const gain = unit.steps?.gain;
  const ids = [...(gain?.skills ?? []), ...(gain?.optionalSkills ?? [])];
  const learned = ids.flatMap((id) => {
    const skill = findSkill(id);
    return skill ? [skill] : [];
  });
  const stage = unit.advancesTo;
  const stageIndex = stageOrder(stage);
  return (
    <section className="unit-step-panel" aria-labelledby="unit-gain-title">
      <h2 id="unit-gain-title">得 · 画纸往前一步</h2>
      <div className="unit-gain-grid">
        <div>
          <p className="unit-gain-caption">这一单元你学会了：</p>
          <ul className="unit-gain-skills">
            {learned.map((skill) => (
              <li key={skill.id}>
                <strong>{skill.name}</strong>
                <span>{skill.keys}</span>
              </li>
            ))}
          </ul>
          {learned.length === 0 && <p className="course-note">本单元的 Blender 能力尚未接入。</p>}
        </div>
        <StillLife stageIndex={Math.max(progress.stageIndex, stageIndex)} compact />
      </div>
      {stage && (
        <p className="unit-gain-advance">
          画纸从上一阶段推进到「{drawingStages[stageIndex]?.title}」。
        </p>
      )}
    </section>
  );
}

export function UnitPage({
  unitId,
  initialStep = "read",
}: {
  unitId: string;
  initialStep?: StepId;
}) {
  const unit = findUnit(unitId);
  const [step, setStep] = useState<StepId>(initialStep);
  const [progress, setProgress] = useState<Progress | undefined>();
  const [toolSkillId, setToolSkillId] = useState<string>();
  const toolShown = useRef(false);

  useEffect(() => {
    let active = true;
    void loadProgress().then((value) => {
      if (active) setProgress(value);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    document.title = unit ? `${unit.title} · 素描场景` : "素描场景";
  }, [unit]);

  useEffect(() => {
    if (step !== "do" || toolShown.current || !unit?.steps?.gain?.skills?.length) return;
    toolShown.current = true;
    setToolSkillId(unit.steps.gain.skills[0]);
  }, [step, unit]);

  const toolSkill = toolSkillId ? findSkill(toolSkillId) : undefined;

  if (!unit) {
    return (
      <main className="blender-course unit-page">
        <p>没有找到这个单元。</p>
        <a href="#/">返回主页</a>
      </main>
    );
  }

  const hasLevels = Boolean(unit.steps?.do?.length);
  const liveLevel = unit.id === "light";

  return (
    <main className="blender-course unit-page">
      <header className="course-header">
        <a href="#/">← 素描场景</a>
        <nav aria-label="单元导航">
          <a href="/blender?view=library">资料库</a>
          <a href="#prepare">准备工具</a>
        </nav>
      </header>

      <header className="unit-heading">
        <p className="unit-kicker">
          单元 {String(unit.index + 1).padStart(2, "0")} · 约 {unit.minutes} 分钟
        </p>
        <h1>{unit.title}</h1>
        <p className="unit-question">{unit.question}</p>
      </header>

      <nav className="unit-steps" aria-label="单元五步">
        {steps.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-current={step === item.id ? "step" : undefined}
            onClick={() => setStep(item.id)}
          >
            <span>{item.label}</span>
          </button>
        ))}
      </nav>

      <div className="unit-body">
        {step === "read" && <ReadStep unit={unit} />}
        {step === "look" && <LookStep unit={unit} />}
        {step === "do" && (
          <section className="unit-step-panel" aria-labelledby="unit-do-title">
            <h2 id="unit-do-title">做 · 在 Blender 里回答画面问题</h2>
            {liveLevel ? (
              <LiveShadowLevel sound={false} onSaved={() => undefined} />
            ) : hasLevels ? (
              <p className="course-note">实练正在接入，请先用准备工具页完成连接。</p>
            ) : (
              <p className="course-note">这一单元的实练尚未接入，可先读课件、看名作。</p>
            )}
          </section>
        )}
        {step === "compare" && (
          <CompareStep
            unit={unit}
            progress={
              progress ?? {
                completedUnits: [],
                ledger: [],
                stageIndex: -1,
                stageId: null,
                frames: [],
                passedLessons: [],
              }
            }
          />
        )}
        {step === "gain" && (
          <GainStep
            unit={unit}
            progress={
              progress ?? {
                completedUnits: [],
                ledger: [],
                stageIndex: -1,
                stageId: null,
                frames: [],
                passedLessons: [],
              }
            }
          />
        )}
      </div>

      {toolSkill && <ToolCard skill={toolSkill} onClose={() => setToolSkillId(undefined)} />}
    </main>
  );
}
