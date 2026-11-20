import { useState } from "react";
import { blenderLessons, type LessonId } from "../i18n/blender-zh-CN";
import { sketchLecture } from "../i18n/sketch-lecture-zh-CN";
import "../sketch-paper.css";
import "../blender-lessons.css";

/**
 * 原「资料库」的四个观察模块，按 Sage 裁决并入对应单元的「看」步：
 * 体积 → 走进画室，透视 → 透视，光影与材质 → 明暗（材质为可展开的拓展观察）。
 *
 * 观察题的题目标识沿用 `LessonId`，作答留在本机，切步骤、回首页再进、刷新后一致；
 * P0-25 接入服务端课程进度后由它接管同一批标识。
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

export function Observation({
  lessonId,
  expandable = false,
}: {
  lessonId: LessonId;
  expandable?: boolean | undefined;
}) {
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

  const body = (
    <div className="observation">
      <p className="observation-kicker">
        观察 · {lesson.topic} · {lesson.title}
      </p>
      <div className="lecture-grid">
        <article className="lecture-observe">
          <div className="lecture-card-heading">
            <h2>{lecture.heading}</h2>
            <p>{lecture.intro}</p>
          </div>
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
          <figure>
            <div className="lecture-canvas">
              <a
                className={`lecture-art lecture-art-${lesson.id}`}
                href={pptRoot + artwork.image}
                target="_blank"
                rel="noopener"
                aria-label={`查看大图：${artwork.alt}`}
              >
                <img src={pptRoot + artwork.image} alt={artwork.alt} />
                {artwork.region && (
                  <span className="lecture-region" style={artwork.region} aria-hidden="true" />
                )}
              </a>
            </div>
            <figcaption>{artwork.credit}</figcaption>
          </figure>
          <p className="lecture-cue" aria-live="polite">
            {artwork.cue}
          </p>
        </article>

        <article className="lecture-quiz">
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
            data-empty={!answer?.checked || undefined}
            role="status"
          >
            {answer?.checked && (
              <>
                <strong>{correct ? "判断正确" : "再想一想"}</strong>
                <p>{lecture.explanation}</p>
              </>
            )}
          </div>
        </article>
      </div>
    </div>
  );

  if (!expandable) return body;

  return (
    <details className="observation-extension">
      <summary>
        拓展观察 · {lesson.topic}
        <span>可展开</span>
      </summary>
      {body}
    </details>
  );
}
