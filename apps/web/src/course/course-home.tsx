import { useEffect, useState } from "react";
import { courseTitle, drawingStages, nextUnit, units } from "./course-data";
import { loadProgress, type Progress } from "./progress";
import { StillLife } from "./still-life";
import { ToolTray } from "./tool-tray";
import "./course-page.css";

function pagesLabel(slides: readonly number[]) {
  return slides.length > 1
    ? `第 ${slides[0]}–${slides[slides.length - 1]} 页`
    : `第 ${slides[0]} 页`;
}

export function CourseHome() {
  const [progress, setProgress] = useState<Progress | undefined>();

  useEffect(() => {
    let active = true;
    void loadProgress().then((value) => {
      if (active) setProgress(value);
    });
    return () => {
      active = false;
    };
  }, []);

  const completed = progress?.completedUnits ?? [];
  const passedLessons = progress?.passedLessons ?? [];
  const stageIndex = progress?.stageIndex ?? -1;
  const stageTitle = drawingStages[Math.max(stageIndex, 1)]?.title ?? drawingStages[1]?.title;
  const resume = nextUnit(completed);
  const hasProgress = completed.length > 0;

  useEffect(() => {
    document.title = `${courseTitle} · 课程主页`;
  }, []);

  return (
    <main className="blender-course course-home">
      <header className="course-header">
        <span className="course-brand">{courseTitle}</span>
        <nav aria-label="课程导航">
          <a href="#prepare">准备工具</a>
          <a href="/blender?view=library">资料库</a>
        </nav>
      </header>

      <div className="course-spread">
        <section className="course-drawing course-sheet" aria-labelledby="course-title">
          <p className="course-stage-line">
            画纸画到：<strong>{stageTitle}</strong>
          </p>
          <h1 id="course-title">学素描，顺手学会 Blender</h1>
          <StillLife stageIndex={stageIndex} />
          <div className="course-actions">
            {resume && (
              <a className="course-primary" href={`#/unit/${resume.id}`}>
                {hasProgress ? "继续上次" : "走进画室"}
                <span className="course-primary-name">{resume.title}</span>
              </a>
            )}
            <a className="course-secondary" href="#prepare">
              检查连接
            </a>
          </div>
          <p className="course-note">全课用同一组静物。你学到哪一步，这张画就画到哪一步。</p>
        </section>

        <section className="course-directory" aria-labelledby="course-directory-title">
          <h2 id="course-directory-title">课程目录</h2>
          <p className="course-directory-lead">按作画顺序走；每个单元 15–25 分钟。</p>
          <ol className="course-unit-list">
            {units.map((unit) => {
              const done = completed.includes(unit.id);
              const open = unit.phase === "A";
              const current = resume?.id === unit.id;
              const doLevels = (unit.steps?.do ?? []).map((entry) => entry.level);
              const passedCount = doLevels.filter((id) => passedLessons.includes(id)).length;
              return (
                <li key={unit.id} data-state={done ? "done" : current ? "current" : "locked"}>
                  <span className="course-unit-index">
                    {String(unit.index + 1).padStart(2, "0")}
                  </span>
                  <div className="course-unit-body">
                    <h3>{unit.title}</h3>
                    <p>{unit.question}</p>
                    <small>
                      {pagesLabel(unit.slides)} · 约 {unit.minutes} 分钟
                    </small>
                    {doLevels.length > 0 && (
                      <small className="course-unit-levels">
                        关卡 {passedCount}/{doLevels.length} 过关
                        {!done && passedCount > 0 && "（单元尚未全部完成）"}
                      </small>
                    )}
                  </div>
                  {done ? (
                    <span className="course-unit-done">已学</span>
                  ) : open ? (
                    <a href={`#/unit/${unit.id}`}>{current ? "从这里开始" : "打开单元"}</a>
                  ) : (
                    <span className="course-unit-locked">后续开放</span>
                  )}
                </li>
              );
            })}
          </ol>
        </section>
      </div>

      <ToolTray ledger={progress?.ledger ?? []} />
    </main>
  );
}
