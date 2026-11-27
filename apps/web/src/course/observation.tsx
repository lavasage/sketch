import { useState } from "react";
import { ChoiceResult } from "./choice-result";
import { ArtworkZoom } from "./artwork-dialog";
import { blenderLessons, type LessonId } from "../i18n/blender-zh-CN";
import { sketchLecture } from "../i18n/sketch-lecture-zh-CN";
import "../sketch-paper.css";
import "../blender-lessons.css";

/**
 * 观察题的题目标识沿用 `LessonId`，作答留在本机，切步骤、回首页再进、刷新后一致；
 */

const pptRoot = "/blender-lessons/ppt/";
type Answer = { choice: number; checked: boolean };

const storageKey = (id: LessonId) => `sketch.observation.${id}`;

function readAnswer(id: LessonId): Answer | undefined {
  try {
    const raw = window.localStorage.getItem(storageKey(id));
    if (!raw) return undefined;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return undefined;
    const { choice, checked } = parsed as Partial<Answer>;
    if (typeof choice !== "number" || typeof checked !== "boolean") return undefined;
    return { choice, checked };
  } catch {
    return undefined;
  }
}

function writeAnswer(id: LessonId, answer: Answer | undefined) {
  try {
    if (answer) window.localStorage.setItem(storageKey(id), JSON.stringify(answer));
    else window.localStorage.removeItem(storageKey(id));
  } catch {
    // 隐私模式或存储被禁用时只丢持久化，不影响当次作答。
  }
}

export function Observation({ lessonId }: { lessonId: LessonId }) {
  const lesson = blenderLessons.find((item) => item.id === lessonId);
  const lecture = sketchLecture[lessonId];
  const [observation, setObservation] = useState(0);
  const [answer, setAnswer] = useState<Answer | undefined>(() => readAnswer(lessonId));
  if (!lesson || !lecture) return null;

  const artwork = lecture.observations[observation] ?? lecture.observations[0]!;
  const correct = answer?.checked && answer.choice === lecture.correct;

  function update(next: Answer | undefined) {
    setAnswer(next);
    writeAnswer(lessonId, next);
  }

  return (
    <div className="observation">
      <div className="lecture-grid">
        <article className="lecture-observe">
          <figure>
            <div className="lecture-canvas">
              <ArtworkZoom
                className={`lecture-art lecture-art-${lesson.id}`}
                src={pptRoot + artwork.image}
                caption={artwork.alt}
                credit={artwork.credit}
              >
                <img
                  src={pptRoot + artwork.image}
                  alt={artwork.alt}
                  onLoad={({ currentTarget: image }) => {
                    image.parentElement?.style.setProperty(
                      "--plate-ratio",
                      String(image.naturalWidth / image.naturalHeight),
                    );
                  }}
                />
                {artwork.region && (
                  <span className="lecture-region" style={artwork.region} aria-hidden="true" />
                )}
              </ArtworkZoom>
            </div>
            <figcaption>
              <div className="lecture-toggles" aria-label="观察对象">
                {lecture.observations.map(({ label }, position) => (
                  <button
                    key={label}
                    type="button"
                    aria-pressed={observation === position}
                    onClick={() => setObservation(position)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div>
                <small>{artwork.credit}</small>
                <p className="lecture-cue" aria-live="polite">
                  {artwork.cue}
                </p>
              </div>
            </figcaption>
          </figure>
        </article>

        <article className="lecture-quiz">
          <div className="lecture-card-heading">
            <h1>{lecture.heading}</h1>
            <p>{lecture.intro}</p>
          </div>
          <h2>{lesson.question}</h2>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (answer) update({ ...answer, checked: true });
            }}
          >
            <fieldset>
              <legend className="lecture-sr-only">选择一个答案</legend>
              {lecture.choices.map((choice, position) => (
                <label
                  className="lecture-choice"
                  key={choice}
                  data-selected={answer?.choice === position}
                >
                  <input
                    type="radio"
                    name={`observation-${lessonId}`}
                    checked={answer?.choice === position}
                    disabled={answer?.checked}
                    onChange={() => {
                      // 揭晓后锁定选项，刷新后仍锁定。
                      if (!answer?.checked) update({ choice: position, checked: false });
                    }}
                  />
                  <span>{choice}</span>
                  {answer?.checked && (
                    <ChoiceResult
                      index={position}
                      chosen={answer.choice}
                      correct={lecture.correct}
                    />
                  )}
                </label>
              ))}
            </fieldset>
            <button type="submit" className="accent" disabled={!answer || answer.checked}>
              查看结果
            </button>
          </form>
          <div
            className="lecture-feedback"
            data-correct={correct}
            data-pending={!answer?.checked || undefined}
            role="status"
          >
            <strong>
              {answer?.checked ? (correct ? "判断正确" : "再想一想") : "作答前，试一试"}
            </strong>
            <p>{answer?.checked ? lecture.explanation : lecture.beforeAnswer}</p>
          </div>
        </article>
      </div>
    </div>
  );
}
