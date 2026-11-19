import { useEffect, useState } from "react";
import { courseTitle, nextUnit, units } from "./course-data";
import { loadProgress, type Progress } from "./progress";
import { StillLife } from "./still-life";
import "./course-page.css";

function pagesLabel(slides: readonly number[]) {
  return slides.length > 1
    ? `第 ${slides[0]}–${slides[slides.length - 1]} 页`
    : `第 ${slides[0]} 页`;
}

/**
 * 首页：一张画纸 + 课程目录同屏（Sage 2026-11-19 桌面验收修订）。
 * 画纸是主视觉，阶段名只在画纸图注里出现一次；目录按作画顺序标真实状态。
 * 开课主操作仍是首访「走进画室」、回访「继续上次」，不在目录里重复。
 */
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
        </nav>
      </header>

      <div className="course-spread">
        <section className="course-drawing course-sheet" aria-labelledby="course-title">
          <h1 id="course-title">学素描，顺手学会 Blender</h1>
          <StillLife stageIndex={stageIndex} />
          <div className="course-actions">
            {resume && (
              <a className="course-primary" href={`#/unit/${resume.id}`}>
                {hasProgress ? "继续上次" : "走进画室"}
                {resume.title !== "走进画室" && (
                  <span className="course-primary-name">{resume.title}</span>
                )}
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
              const current = resume?.id === unit.id;
              const open = unit.phase === "A";
              const doLevels = (unit.steps?.do ?? []).map((entry) => entry.level);
              const passedCount = doLevels.filter((id) => passedLessons.includes(id)).length;
              const state = done ? "done" : current ? "current" : open ? "open" : "locked";
              const status = done ? "已学" : current ? "当前" : open ? "未学" : "后续开放";
              return (
                <li key={unit.id} data-state={state}>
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
                  {open ? (
                    <a href={`#/unit/${unit.id}`} aria-label={`进入${unit.title}`}>
                      {status}
                    </a>
                  ) : (
                    <span className={done ? "course-unit-done" : "course-unit-locked"}>
                      {status}
                    </span>
                  )}
                </li>
              );
            })}
          </ol>
        </section>
      </div>
    </main>
  );
}
