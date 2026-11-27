import { useCallback, useEffect, useState, type ReactNode } from "react";
import { recordAnswerEvidence } from "./knowledge";
import { UnitGain } from "./unit-gain";
import { isReferenceId, referenceCaption, referenceImage } from "./classroom-references";
import { imageForCourseImage, type Unit } from "./course-data";
import { CourseFooter } from "./course-footer";
import { UnifiedDoWorkspace } from "./unified-do-workspace";
import { readPredict, savePredictFirst } from "./journal";
import { loadProgress, type Progress } from "./progress";
import { Observation } from "./observation";
import { learnPages, predictOf, stepIds, type LearnPage, type StepId } from "./unit-sequence";
import { clearReconnect, practiceHash, resumeHash, writeResume } from "./resume-page";
import { UnitProgressBar } from "./unit-progress-bar";
import { CourseTopbarUnit } from "./topbar";

/**
 * 课件版式只有两种：单图「对开」（左图版、右文页）与多图「横卷」（上图版、下文条）。
 * 图版与文页尺寸由舞台固定，内容换页不换框。
 */
function Slide({
  images,
  children,
  label,
  layout,
}: {
  images: ReadonlyArray<{ src: string; alt: string; caption?: string | undefined }>;
  children: ReactNode;
  label: string;
  layout?: "spread" | "band";
}) {
  if (images.length === 0)
    return (
      <section className="slide-solo slide-sheet" aria-label={label}>
        {children}
      </section>
    );
  const band = (layout ?? (images.length > 1 ? "band" : "spread")) === "band";
  return (
    <section className={band ? "slide-band" : "slide-spread"} aria-label={label}>
      <div className="slide-plate">
        <div className="slide-well" data-count={images.length}>
          {images.map((image) => (
            <figure key={image.src}>
              <img src={image.src} alt={image.alt} />
              {image.caption && <figcaption>{image.caption}</figcaption>}
            </figure>
          ))}
        </div>
      </div>
      <div className="slide-sheet">{children}</div>
    </section>
  );
}

function ReadingSlide({ page }: { page: Extract<LearnPage, { kind: "reading" }> }) {
  const { item } = page;
  const references = page.references.filter(isReferenceId).map((id) => ({
    src: referenceImage(id),
    alt: item.title,
    caption: referenceCaption(id),
  }));
  const examples = ("examples" in item ? (item.examples ?? []) : []).flatMap((example) => {
    const src = imageForCourseImage(example.image);
    return src ? [{ src, alt: example.caption, caption: example.caption }] : [];
  });
  const src = imageForCourseImage(item.image);
  const caption = "caption" in item ? item.caption : undefined;
  const images = examples.length
    ? examples
    : references.length
      ? references
      : src
        ? [{ src, alt: item.title, caption }]
        : [];
  return (
    <Slide label="课件阅读" layout={examples.length > 1 ? "band" : "spread"} images={images}>
      <h1 className="slide-title">{item.title}</h1>
      <ul className="slide-points">
        {item.points.map((point) => (
          <li key={point}>{point}</li>
        ))}
      </ul>
    </Slide>
  );
}

/** 课件主观察题的作答留存：题目标识用 unit.id，切步骤／回首页／刷新后一致（P0-32 验收）。 */
type LookAnswer = { choice: number; checked: boolean };
const lookStorageKey = (unitId: string) => `sketch.look.${unitId}`;
function readLookAnswer(unitId: string): LookAnswer | undefined {
  try {
    const raw = window.localStorage.getItem(lookStorageKey(unitId));
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as Partial<LookAnswer>;
    if (typeof parsed.choice !== "number" || typeof parsed.checked !== "boolean") return undefined;
    return { choice: parsed.choice, checked: parsed.checked };
  } catch {
    return undefined;
  }
}
function writeLookAnswer(unitId: string, answer: LookAnswer) {
  try {
    window.localStorage.setItem(lookStorageKey(unitId), JSON.stringify(answer));
  } catch {
    // 隐私模式或存储被禁用时只丢持久化，不影响当次作答。
  }
}

function PredictStep({ unit }: { unit: Unit }) {
  const predict = predictOf(unit);
  const [saved, setSaved] = useState(() => readPredict(unit.id));
  if (!predict)
    return (
      <Slide label="预测" images={[]}>
        <p className="slide-lead">这一单元还没有预测。</p>
      </Slide>
    );
  const src = imageForCourseImage(predict.image);
  return (
    <Slide
      label={predict.title || "预测"}
      layout="spread"
      images={src ? [{ src, alt: predict.title }] : []}
    >
      {predict.title && <p className="slide-kicker">{predict.title}</p>}
      <h1 className="slide-title slide-question-title">{predict.prompt}</h1>
      {predict.lead && <p className="slide-lead">{predict.lead}</p>}
      <fieldset className="unit-choices">
        <legend>你的猜测</legend>
        {predict.options.map((option, index) => (
          <label key={option} data-selected={saved?.choice === index || undefined}>
            <input
              type="radio"
              name={`predict-${unit.id}`}
              checked={saved?.choice === index}
              disabled={saved !== undefined}
              onChange={() => {
                if (saved) return;
                setSaved(savePredictFirst(unit.id, index, option));
              }}
            />
            {option}
          </label>
        ))}
      </fieldset>
      <div className="slide-answer">
        <p className="unit-feedback" role="status" data-empty={!saved || undefined}>
          {saved ? `${predict.saved}${predict.transition ? ` ${predict.transition}` : ""}` : ""}
        </p>
      </div>
    </Slide>
  );
}

function QuestionSlide({ unit }: { unit: Unit }) {
  const question = unit.steps.learn.question;
  const [saved, setSaved] = useState<LookAnswer | undefined>(() => readLookAnswer(unit.id));
  const choice = saved?.choice;
  const checked = saved?.checked ?? false;
  const update = (answer: LookAnswer) => {
    setSaved(answer);
    writeLookAnswer(unit.id, answer);
  };
  const images =
    "images" in question ? (question.images ?? []) : question.image ? [question.image] : [];
  return (
    <Slide
      label="观察与预测"
      images={images.flatMap((image) => {
        const src = imageForCourseImage(image);
        return src ? [{ src, alt: `观察用图 · ${image}` }] : [];
      })}
    >
      <h1 className="slide-title slide-question-title">{question.prompt}</h1>
      <fieldset className="unit-choices">
        <legend>你的判断</legend>
        {question.options.map((option, index) => (
          <label
            key={option}
            data-selected={choice === index || undefined}
            data-answer={checked && index === question.answer ? true : undefined}
          >
            <input
              type="radio"
              name={`look-${unit.id}`}
              checked={choice === index}
              disabled={checked}
              onChange={() => {
                // 揭晓后锁定选项：刷新后仍锁定，证据只记首答。
                if (!checked) update({ choice: index, checked: false });
              }}
            />
            {option}
          </label>
        ))}
      </fieldset>
      <div className="slide-answer">
        <button
          type="button"
          className="course-primary"
          disabled={choice === undefined || checked}
          onClick={() => {
            if (choice === undefined || checked) return;
            update({ choice, checked: true });
            // 作答即取证：先写连接器（正式来源），本地只做缓存；揭晓后不再重答。
            void recordAnswerEvidence({ unitId: unit.id, choice, answer: question.answer });
          }}
        >
          {choice === undefined ? "先选一个答案" : checked ? "已揭晓" : "看解释"}
        </button>
        <p
          className={`unit-feedback${checked && choice === question.answer ? " is-right" : ""}`}
          role="status"
          data-empty={!checked || undefined}
        >
          {checked
            ? `${choice === question.answer ? "看对了。" : "再看一眼："}${question.explain}`
            : ""}
        </p>
      </div>
    </Slide>
  );
}

function LearnSlide({ unit, page }: { unit: Unit; page: LearnPage }) {
  switch (page.kind) {
    case "reading":
      return <ReadingSlide page={page} />;
    case "question":
      return <QuestionSlide unit={unit} />;
    case "observation":
      return <Observation lessonId={page.id} />;
    case "predict":
      return <PredictStep unit={unit} />;
    case "reference":
      return (
        <Slide
          label={page.title}
          images={page.ids.filter(isReferenceId).map((id) => ({
            src: referenceImage(id),
            alt: referenceCaption(id),
            caption: referenceCaption(id),
          }))}
        >
          <h1 className="slide-title">{page.title}</h1>
        </Slide>
      );
  }
}

export function UnitPage({ unit, step, page, practiceStep }: { unit: Unit; step: StepId; page: number; practiceStep?: number | undefined }) {
  const [progress, setProgress] = useState<Progress>();
  const [revision, setRevision] = useState(0);
  const refreshProgress = useCallback(() => setRevision((current) => current + 1), []);
  useEffect(() => {
    let active = true;
    void loadProgress().then((value) => {
      if (active) setProgress(value);
    });
    return () => {
      active = false;
    };
  }, [unit.id, step, revision]);

  useEffect(() => {
    document.title = `${unit.title} · 素描场景`;
  }, [unit]);

  useEffect(() => {
    const place = { unitId: unit.id, step, page, practiceStep };
    if (window.location.hash !== resumeHash(place)) return;
    writeResume(place);
    clearReconnect();
  }, [unit, step, page, practiceStep]);

  const learning = step === "learn" ? learnPages(unit)[page] : undefined;
  return (
    <main className="blender-course unit-page unit-slides">
      <CourseTopbarUnit
        center={
          <UnitProgressBar unit={unit} progress={progress} />
        }
      />
      <div className="unit-body" data-slide-step={step}>
        <nav className="slide-eyebrow" aria-label="课程环节">
          <span className="slide-unit-title">{unit.title}</span>
          {stepIds.map((id) => (
            <a
              key={id}
              href={
                id === "practice"
                  ? practiceHash(unit.id, 0)
                  : resumeHash({ unitId: unit.id, step: id, page: 0 })
              }
              data-stage={id}
              aria-current={id === step ? "step" : undefined}
            >
              {{ learn: "学", practice: "练", gain: "得" }[id]}
              {id === "practice" && progress?.completedUnits.includes(unit.id) && (
                <span className="slide-stage-check" role="img" aria-label="已完成">
                  ✓
                </span>
              )}
            </a>
          ))}
        </nav>
        <div className="slide-content" key={`${step}-${page}`}>
          {learning && <LearnSlide unit={unit} page={learning} />}
          {step === "practice" && <UnifiedDoWorkspace unit={unit} practiceStep={practiceStep} onArchived={refreshProgress} />}
          {step === "gain" && <UnitGain unit={unit} progress={progress} />}
        </div>
      </div>
      <CourseFooter unit={unit} step={step} page={page} />
    </main>
  );
}
