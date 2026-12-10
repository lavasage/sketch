import { useState } from "react";
import { LessonChoices, readLessonAnswer, writeLessonAnswer } from "./lesson-choices";
import { ArtworkZoom } from "./artwork-dialog";
import { blenderLessons, type LessonId } from "../i18n/blender-zh-CN";
import { sketchLecture } from "../i18n/sketch-lecture-zh-CN";

/**
 * 观察题的题目标识沿用 `LessonId`，作答留在本机，切步骤、回首页再进、刷新后一致；
 */

const pptRoot = `${import.meta.env.BASE_URL}blender-lessons/ppt/`;
type Answer = { choice: number; checked: boolean };

export function Observation({ lessonId }: { lessonId: LessonId }) {
  const lesson = blenderLessons.find((item) => item.id === lessonId);
  const lecture = sketchLecture[lessonId];
  const [observation, setObservation] = useState(0);
  const key = `sketch.observation.${lessonId}`;
  const [answer, setAnswer] = useState(() => readLessonAnswer(key));
  if (!lesson || !lecture) return null;

  const artwork = lecture.observations[observation] ?? lecture.observations[0]!;
  const correct = answer?.checked && answer.choice === lecture.correct;

  function update(next: Answer | undefined) {
    setAnswer(next);
    writeLessonAnswer(key, next);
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
              <LessonChoices
                lecture
                name={`observation-${lessonId}`}
                options={lecture.choices}
                choice={answer?.choice}
                locked={answer?.checked}
                correct={lecture.correct}
                onChoose={(choice) => update({ choice, checked: false })}
              />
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
