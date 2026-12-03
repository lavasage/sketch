import { useCallback, useEffect, useState, type ReactNode } from "react";
import { ChoiceResult } from "./choice-result";
import { ArtworkZoom } from "./artwork-dialog";
import { recordAnswerEvidence } from "./knowledge";
import { UnitGain } from "./unit-gain";
import { isReferenceId, referenceCaption, referenceImage } from "./classroom-references";
import { courseTitle, imageForCourseImage, type Unit } from "./course-data";
import { CourseFooter } from "./course-footer";
import { UnifiedDoWorkspace } from "./unified-do-workspace";
import { readPredict, savePredictFirst } from "./journal";
import { loadProgress, type Progress } from "./progress";
import { Observation } from "./observation";
import { learnPages, predictOf, stepIds, type LearnPage, type StepId } from "./unit-sequence";
import { clearReconnect, practiceHash, resumeHash, writeResume } from "./resume-page";
import { UnitProgressBar } from "./unit-progress-bar";
import { CourseTopbarUnit } from "./topbar";

type Plate = {
  src: string;
  alt: string;
  caption?: string | undefined;
  credit?: string | undefined;
};

function Slide({
  images,
  label,
  children,
}: {
  images: readonly Plate[];
  label: string;
  children: ReactNode;
}) {
  return (
    <section className={images.length > 1 ? "slide-band" : "slide-spread"} aria-label={label}>
      <div className="slide-plate">
        {images.map((image) => (
          <figure key={image.src}>
            <div className="plate-mat">
              <ArtworkZoom src={image.src} caption={image.alt} credit={image.credit}>
                <img
                  src={image.src}
                  alt={image.alt}
                  onLoad={({ currentTarget }) => {
                    const ratio = currentTarget.naturalWidth / currentTarget.naturalHeight;
                    const figure = currentTarget.closest("figure");
                    figure?.style.setProperty("--plate-ratio", String(ratio));
                    if (figure)
                      figure.dataset.orientation =
                        ratio < 1 ? "portrait" : ratio >= 1.8 ? "wide" : "landscape";
                  }}
                />
              </ArtworkZoom>
            </div>
            {image.caption && <figcaption>{image.caption}</figcaption>}
          </figure>
        ))}
      </div>
      <div className="slide-sheet">{children}</div>
    </section>
  );
}

function ReadingSlide({ page }: { page: Extract<LearnPage, { kind: "reading" }> }) {
  const { item } = page;
  const plates: Plate[] = item.plates.flatMap<Plate>((plate) => {
    if ("reference" in plate && plate.reference && isReferenceId(plate.reference)) {
      return [
        {
          src: referenceImage(plate.reference),
          alt: plate.caption,
          caption: plate.caption,
          credit: referenceCaption(plate.reference),
        },
      ];
    }
    const src = imageForCourseImage("image" in plate ? plate.image : undefined);
    return src ? [{ src, alt: plate.caption, caption: plate.caption }] : [];
  });
  return (
    <Slide label="课件阅读" images={plates}>
      <header className="reading-heading">
        <h1 className="slide-title">{item.title}</h1>
        <p className="slide-lead">{item.lead}</p>
      </header>
      <div className="reading-sections">
        {item.sections.map((section) => (
          <section key={section.title}>
            <h2>{section.title}</h2>
            <p>{section.body}</p>
          </section>
        ))}
      </div>
      <aside className="reading-tip">
        <strong>观察手记</strong>
        <p>{item.tip}</p>
      </aside>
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
  if (!predict) return null;
  const src = imageForCourseImage(predict.image);
  return (
    <Slide
      label={predict.title || "预测"}
      images={src ? [{ src, alt: predict.title, caption: predict.lead }] : []}
    >
      {predict.title && <p className="slide-kicker">{predict.title}</p>}
      <h1 className="slide-title slide-question-title">{predict.prompt}</h1>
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
        <p className="unit-feedback" role="status" data-pending={!saved || undefined}>
          {saved
            ? `${predict.saved}${predict.transition ? ` ${predict.transition}` : ""}`
            : predict.cue}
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
      images={images.flatMap((image, index) => {
        const src = imageForCourseImage(image);
        const caption = question.captions[index]!;
        return src ? [{ src, alt: `${unit.title} · ${caption}`, caption }] : [];
      })}
    >
      <h1 className="slide-title slide-question-title">{question.prompt}</h1>
      <fieldset className="unit-choices">
        <legend>你的判断</legend>
        {question.options.map((option, index) => (
          <label key={option} data-selected={choice === index || undefined}>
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
            <span>{option}</span>
            {checked && <ChoiceResult index={index} chosen={choice} correct={question.answer} />}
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
          data-pending={!checked || undefined}
        >
          {checked
            ? `${choice === question.answer ? "看对了。" : "再看一眼："}${question.explain}`
            : question.cue}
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
  }
}

export function UnitPage({
  unit,
  step,
  page,
  practiceStep,
}: {
  unit: Unit;
  step: StepId;
  page: number;
  practiceStep?: number | undefined;
}) {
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
    document.title = `${unit.title} · ${courseTitle}`;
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
      <CourseTopbarUnit center={<UnitProgressBar unit={unit} progress={progress} />} />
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
        <div className="slide-content" key={`${unit.id}-${step}-${page}`}>
          {learning && <LearnSlide unit={unit} page={learning} />}
          {step === "practice" && (
            <UnifiedDoWorkspace
              unit={unit}
              practiceStep={practiceStep}
              onArchived={refreshProgress}
            />
          )}
          {step === "gain" && <UnitGain unit={unit} progress={progress} />}
        </div>
      </div>
      <CourseFooter unit={unit} step={step} page={page} />
    </main>
  );
}
