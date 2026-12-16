import { useCollection } from "./collection";
import { previewFor } from "./course-preview";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { LessonChoices, readLessonAnswer, writeLessonAnswer } from "./lesson-choices";
import { ArtworkZoom } from "./artwork-dialog";
import { recordAnswerEvidence } from "./knowledge";
import { UnitGain } from "./unit-gain";
import { isReferenceId, referencePlate } from "./classroom-references";
import { courseTitle, imageForCourseImage, nextUnit, type Unit } from "./course-data";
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
                  srcSet={previewFor(image.src)}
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
      return [{ ...referencePlate(plate.reference), alt: plate.caption, caption: plate.caption }];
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

type LookAnswer = { choice: number; checked: boolean };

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
        <LessonChoices
          name={`predict-${unit.id}`}
          options={predict.options}
          choice={saved?.choice}
          locked={saved !== undefined}
          onChoose={(index, option) => setSaved(savePredictFirst(unit.id, index, option))}
        />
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
  const key = `sketch.look.${unit.id}` + ("id" in question ? "." + question.id : "");
  const [saved, setSaved] = useState(() => readLessonAnswer(key));
  const choice = saved?.choice;
  const checked = saved?.checked ?? false;
  const choose = (index: number) => {
    if (checked) return;
    const answer: LookAnswer = { choice: index, checked: true };
    setSaved(answer);
    writeLessonAnswer(key, answer);
    void recordAnswerEvidence({ unitId: unit.id, choice: index, answer: question.answer });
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
        <LessonChoices
          name={`look-${unit.id}`}
          options={question.options}
          choice={choice}
          locked={checked}
          correct={question.answer}
          onChoose={choose}
        />
      </fieldset>
      <div className="slide-answer">
        <p
          className={`unit-feedback${checked && choice === question.answer ? " is-right" : ""}`}
          role="status"
          data-pending={!checked || undefined}
        >
          {checked
            ? `${choice === question.answer ? "答对了。" : "再看一眼："}${question.explain}`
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

function useReadPages(unitId: string, count: number, page: number | undefined) {
  const key = "sketch.read." + unitId;
  const [complete, setComplete] = useState("");
  useEffect(() => {
    function refresh() {
      try {
        const seen = new Set((localStorage.getItem(key) ?? "").split(",").filter(Boolean));
        if (page !== undefined && !seen.has(String(page))) {
          seen.add(String(page));
          localStorage.setItem(key, [...seen].join(","));
        }
        const done = Array.from({ length: count }, (_, i) => seen.has(String(i))).every(Boolean);
        setComplete(done ? key : "");
      } catch {
        setComplete("");
      }
    }
    refresh();
    function sync(event: StorageEvent) {
      if (event.key === key || event.key === null) refresh();
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [key, count, page]);
  return complete === key;
}

type UnitProps = {
  unit: Unit;
  step: StepId;
  page: number;
  practiceStep?: number | undefined;
};

export function UnitRoute(props: UnitProps) {
  const { unit, step } = props;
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

  const pending = nextUnit(progress?.clearedUnits ?? []);
  const locked = pending && unit.index > pending.index;
  useEffect(() => {
    if (locked && progress) window.location.replace("#/");
  }, [locked, progress]);
  if (locked || (step === "practice" && !progress)) return <div className="route-state" role="status">正在核对学习进度…</div>;
  return <UnitPage {...props} progress={progress} refreshProgress={refreshProgress} />;
}

export function UnitPage({ unit, step, page, practiceStep, progress, refreshProgress = () => {} }:
  UnitProps & { progress?: Progress | undefined; refreshProgress?: () => void }) {
  useEffect(() => {
    document.title = `${unit.title} · ${courseTitle}`;
  }, [unit]);

  useEffect(() => {
    const place = { unitId: unit.id, step, page, practiceStep };
    if (window.location.hash !== resumeHash(place)) return;
    writeResume(place);
    clearReconnect();
  }, [unit, step, page, practiceStep]);

  const pages = learnPages(unit);
  const learning = step === "learn" ? pages[page] : undefined;
  const done = {
    learn: useReadPages(unit.id, pages.length, learning ? page : undefined),
    practice: unit.id !== "creation" && progress?.completedUnits.includes(unit.id),
    gain: useCollection().has(unit.id),
  };
  return (
    <main className="blender-course unit-page unit-slides" data-chapter={unit.id}>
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
              {done[id] && (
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
              limit={progress?.limits?.[unit.id] ?? 0}
              practiceStep={practiceStep}
              onArchived={refreshProgress}
            />
          )}
          {step === "gain" && <UnitGain unit={unit} progress={progress} />}
        </div>
      </div>
      <CourseFooter unit={unit} step={step} page={page} passed={Boolean(progress?.clearedUnits?.includes(unit.id))} />
    </main>
  );
}
