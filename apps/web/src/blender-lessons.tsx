import { useEffect, useRef, useState } from "react";
import { blenderLessons, type LessonId } from "./i18n/blender-zh-CN";
import { sketchLecture, sourcePages } from "./i18n/sketch-lecture-zh-CN";
import "./sketch-paper.css";
import "./blender-lessons.css";

type Lesson = (typeof blenderLessons)[number];
const pptRoot = "/blender-lessons/ppt/";

function currentLesson() {
  return blenderLessons.find(({ id }) => `#${id}` === window.location.hash) ?? blenderLessons[0];
}

function SourceIndex({ onNavigate }: { onNavigate: (id: LessonId) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [selected, setSelected] = useState(5);
  const page = sourcePages[selected]!;

  // Esc 与点击弹层外部都关闭；原生 dialog 之外显式处理，避免漏掉遮罩点击。
  useEffect(() => {
    const panel = dialog.current;
    if (!panel) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && panel?.open) {
        event.preventDefault();
        panel.close();
      }
    }
    function onOutsideClick(event: MouseEvent) {
      if (panel?.open && event.target === panel) panel.close();
    }
    panel.addEventListener("keydown", onKeyDown);
    panel.addEventListener("click", onOutsideClick);
    return () => {
      panel.removeEventListener("keydown", onKeyDown);
      panel.removeEventListener("click", onOutsideClick);
    };
  }, []);

  return (
    <>
      <button className="lecture-index-button" onClick={() => dialog.current?.showModal()}>
        课件索引 <span aria-label="21 页">21</span>
      </button>
      <dialog ref={dialog} className="lecture-index" aria-labelledby="lecture-index-title">
        <header>
          <div>
            <h2 id="lecture-index-title">原课件索引</h2>
          </div>
          <form method="dialog">
            <button>关闭</button>
          </form>
        </header>
        <div className="lecture-index-inner">
          <nav aria-label="原课件页码">
            <ol>
              {sourcePages.map((item, index) => (
                <li key={item.title}>
                  <button
                    type="button"
                    aria-pressed={index === selected}
                    onClick={() => setSelected(index)}
                  >
                    <span>{String(index + 1).padStart(2, "0")}</span> {item.title}
                  </button>
                </li>
              ))}
            </ol>
          </nav>
          <section className="lecture-index-detail" aria-live="polite">
            <p className="lecture-kicker">第 {selected + 1} 页 · 课件导读</p>
            <h3>{page.title}</h3>
            <p>{page.summary}</p>
            {page.image && (
              <a href={pptRoot + page.image} target="_blank" rel="noopener">
                <img src={pptRoot + page.image} alt={`${page.title} · 原课件配图`} />
              </a>
            )}
            {page.lesson && (
              <button
                className="accent"
                onClick={() => {
                  onNavigate(page.lesson!);
                  dialog.current?.close();
                }}
              >
                打开对应练习
              </button>
            )}
          </section>
        </div>
      </dialog>
    </>
  );
}

function PracticePanel({ lesson }: { lesson: Lesson }) {
  const base = `/blender-lessons/${lesson.id}`;

  return (
    <section className="lecture-practice" aria-labelledby="lecture-practice-title">
      <div>
        <h2 id="lecture-practice-title">{lesson.title}</h2>
        <ol>
          {lesson.steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
        <div className="blender-actions">
          <a href="/blender#prepare">准备 Blender</a>
          <a href={`${base}.blend`} download>
            下载 .blend
          </a>
        </div>
      </div>
      <div>
        <p className="lecture-kicker">{lesson.caption}</p>
        <a href={`${base}.png`} target="_blank" rel="noopener">
          查看 Blender 原生界面
        </a>
      </div>
    </section>
  );
}

type Answer = { choice: number; checked: boolean };

export function BlenderLessons() {
  const [lesson, setLesson] = useState(currentLesson);
  const [observation, setObservation] = useState(0);
  const [answers, setAnswers] = useState<Partial<Record<LessonId, Answer>>>({});
  const practice = useRef<HTMLDivElement>(null);
  const index = blenderLessons.indexOf(lesson);
  const next = blenderLessons[index + 1];
  const scene = new URLSearchParams(window.location.search).get("scene");
  const back = scene ? `/?scene=${encodeURIComponent(scene)}` : "/";
  const classroom = scene ? `/blender?scene=${encodeURIComponent(scene)}` : "/blender";
  const lecture = sketchLecture[lesson.id];
  const artwork = lecture.observations[observation] ?? lecture.observations[0]!;
  const answer = answers[lesson.id];
  const correct = answer?.choice === lecture.correct;
  const complete = blenderLessons.filter(({ id }) => {
    const result = answers[id];
    return result?.checked && result.choice === sketchLecture[id].correct;
  }).length;

  useEffect(() => {
    document.title = "素描资料库 · 素描场景";
    function navigate() {
      setObservation(0);
      setLesson(currentLesson());
    }
    window.addEventListener("hashchange", navigate);
    return () => window.removeEventListener("hashchange", navigate);
  }, []);

  return (
    <main className="blender-course">
      <header className="blender-header">
        <a href="/">课程主页</a>
        <a href={classroom}>返回关卡地图</a>
        <span>素描资料库 · Blender 4.5 LTS</span>
      </header>
      <div className="blender-content">
        <header className="lecture-heading">
          <div>
            <h1>用 Blender 学素描</h1>
            <p>从课件里的图像出发，做一个判断，再用 Blender 验证。</p>
          </div>
          <SourceIndex
            onNavigate={(id) => {
              window.location.hash = id;
            }}
          />
        </header>
        <nav aria-label="课程单元" className="blender-nav">
          {blenderLessons.map((item, itemIndex) => {
            const done =
              answers[item.id]?.checked &&
              answers[item.id]?.choice === sketchLecture[item.id].correct;
            return (
              <a
                key={item.id}
                href={`#${item.id}`}
                aria-current={item === lesson ? "page" : undefined}
              >
                <small>{String(itemIndex + 1).padStart(2, "0")}</small>
                {item.topic}
                {done && (
                  <span aria-label="已完成" className="lecture-done">
                    ✓
                  </span>
                )}
              </a>
            );
          })}
        </nav>
        <section className="lecture-grid" aria-labelledby="lecture-title">
          <article className="lecture-observe">
            <div className="lecture-card-heading">
              <h2 id="lecture-title">{lecture.heading}</h2>
              <p>{lecture.intro}</p>
            </div>
            <div className="lecture-toggles" aria-label="观察对象">
              {lecture.observations.map(({ label }, position) => (
                <button
                  key={label}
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
                if (answer) setAnswers({ ...answers, [lesson.id]: { ...answer, checked: true } });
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
                      name={`answer-${lesson.id}`}
                      checked={answer?.choice === position}
                      onChange={() =>
                        setAnswers({
                          ...answers,
                          [lesson.id]: { choice: position, checked: false },
                        })
                      }
                    />
                    <span>{choice}</span>
                  </label>
                ))}
              </fieldset>
              <button className="accent" disabled={!answer || answer.checked}>
                查看结果
              </button>
            </form>
            {answer?.checked && (
              <div className="lecture-feedback" data-correct={correct} role="status">
                <strong>{correct ? "判断正确" : "再想一想"}</strong>
                <p>{lecture.explanation}</p>
              </div>
            )}
            <div className="lecture-quiz-foot">
              <p>
                观察题 {complete} / {blenderLessons.length}
              </p>
              <button onClick={() => practice.current?.focus()}>去实机验证</button>
            </div>
          </article>
        </section>
        <div className="lecture-practice-target" tabIndex={-1} ref={practice}>
          <PracticePanel key={lesson.id} lesson={lesson} />
        </div>
        <footer className="blender-footer">
          {next ? (
            <a href={`#${next.id}`} onClick={() => window.scrollTo(0, 0)}>
              下一课 · {next.topic}
            </a>
          ) : (
            <a href={back}>回工作室</a>
          )}
        </footer>
      </div>
    </main>
  );
}
