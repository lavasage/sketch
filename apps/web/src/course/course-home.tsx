import { useEffect, useState } from "react";
import { courseTitle, findUnit, nextUnit, openDoLevels, unitAvailability, units } from "./course-data";
import { loadProgress, type Progress } from "./progress";
import { readResume, resumeHash, takeReconnect } from "./resume-page";
import { StillLife } from "./still-life";
import { CourseTopbarHome } from "./topbar";
import "./course-page.css";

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
  const saved = readResume();
  const savedUnit = saved ? findUnit(saved.unitId) : undefined;
  const hasProgress = completed.length > 0 || Boolean(saved);

  useEffect(() => {
    const back = takeReconnect();
    if (!back || window.location.hash === back) return;
    window.location.hash = back;
  }, []);

  useEffect(() => {
    document.title = `${courseTitle} · 课程主页`;
  }, []);

  return (
    <main className="blender-course course-home">
      <CourseTopbarHome />

      <div className="course-spread">
        <section className="course-drawing" aria-labelledby="course-title">
          <h1 id="course-title">学素描，顺手学会 Blender</h1>
          <StillLife stageIndex={stageIndex} />
          <div className="course-actions">
            {(saved || resume) && (
              <a
                className="course-primary"
                href={saved ? resumeHash(saved) : `#/unit/${resume?.id}`}
              >
                {hasProgress ? "继续上次" : "走进画室"}
                {(savedUnit ?? resume) && (savedUnit ?? resume)?.title !== "走进画室" && (
                  <span className="course-primary-name">{(savedUnit ?? resume)?.title}</span>
                )}
              </a>
            )}
            <a className="course-secondary" href="#prepare">
              检查连接
            </a>
          </div>
        </section>
        <nav className="course-directory" aria-labelledby="course-directory-title">
          <h2 id="course-directory-title">课程目录</h2>
          <ol className="course-unit-list">
            {units.map((unit) => {
              const done = completed.includes(unit.id);
              const current = resume?.id === unit.id;
              const availability = unitAvailability(unit);
              const open = availability !== "locked";
              const doLevels = openDoLevels(unit);
              const passedCount = doLevels.filter((id) => passedLessons.includes(id)).length;
              const state = done ? "done" : current ? "current" : open ? "open" : "locked";
              const status = done
                ? "已学"
                : current
                  ? "正在学"
                  : availability === "building"
                    ? "建设中"
                    : open
                      ? "未学"
                      : "未开放";
              const entry = (
                <>
                  <span className="course-unit-index">
                    {String(unit.index + 1).padStart(2, "0")}
                  </span>
                  <span className="course-unit-title">{unit.title}</span>
                  <span className="course-unit-question">{unit.question}</span>
                  <span className="course-unit-details">
                    {status}
                    {doLevels.length > 0 ? ` · 练习 ${passedCount}/${doLevels.length}` : ""}
                  </span>
                </>
              );
              return (
                <li key={unit.id} data-state={state}>
                  {open ? (
                    <a
                      className="course-unit-entry"
                      href={`#/unit/${unit.id}`}
                      aria-current={current ? "step" : undefined}
                    >
                      {entry}
                    </a>
                  ) : (
                    <div className="course-unit-entry">{entry}</div>
                  )}
                </li>
              );
            })}
          </ol>
        </nav>
      </div>
    </main>
  );
}
