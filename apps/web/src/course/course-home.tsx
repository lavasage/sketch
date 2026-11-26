import { useEffect, useState } from "react";
import {
  courseTitle,
  findUnit,
  nextUnit,
  openDoLevels,
  unitAvailability,
  units,
} from "./course-data";
import { loadProgress, type Progress } from "./progress";
import { readResume, resumeHash } from "./resume-page";
import { StillLife } from "./still-life";
import { CourseTopbarHome } from "./topbar";
import "./course-page.css";

export function CourseHome() {
  const [progress, setProgress] = useState<Progress | undefined>();
  const [progressStatus, setProgressStatus] = useState<"loading" | "ready" | "offline">("loading");

  useEffect(() => {
    let active = true;
    let pending = false;
    let retry: number | undefined;
    async function refresh() {
      if (!active || pending) return;
      pending = true;
      window.clearTimeout(retry);
      const value = await loadProgress();
      pending = false;
      if (!active) return;
      if (value.unavailable) {
        setProgressStatus("offline");
        retry = window.setTimeout(() => void refresh(), 4000);
        return;
      }
      setProgress(value);
      setProgressStatus("ready");
    }
    const onFocus = () => void refresh();
    void refresh();
    window.addEventListener("focus", onFocus);
    return () => {
      active = false;
      window.clearTimeout(retry);
      window.removeEventListener("focus", onFocus);
    };
  }, []);

  const completed = progress?.completedUnits ?? [];
  const passedLessons = progress?.passedLessons ?? [];
  const stageIndex = progress?.stageIndex ?? -1;
  const resume = nextUnit(completed);
  const last = readResume();
  const saved = last && !completed.includes(last.unitId) ? last : undefined;
  const savedUnit = saved ? findUnit(saved.unitId) : undefined;
  const hasProgress = passedLessons.length > 0 || Boolean(saved);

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
            <a className={hasProgress ? "course-secondary" : "course-primary"} href="#prepare">
              准备工具
            </a>
            {(saved || resume) && (
              <a
                className={hasProgress ? "course-primary" : "course-secondary"}
                href={saved ? resumeHash(saved) : `#/unit/${resume?.id ?? "studio"}/read`}
              >
                {saved ? "继续上次" : hasProgress ? "继续学习" : "走进画室"}
                {(savedUnit ?? resume) && (savedUnit ?? resume)?.title !== "走进画室" && (
                  <span className="course-primary-name">{(savedUnit ?? resume)?.title}</span>
                )}
              </a>
            )}
            <a className="course-secondary" href="#/portfolio">我的作品集</a>
          </div>
          <p className="course-progress-note" role="status">
            {progressStatus === "loading" && "正在读取学习进度…"}
            {progressStatus === "offline" && "暂时读不到学习进度。连接恢复后会自动更新。"}
            {progressStatus === "ready" &&
              !hasProgress &&
              "准备好 Blender 后，可以从「走进画室」开始。"}
          </p>
        </section>
        <nav className="course-directory" aria-labelledby="course-directory-title">
          <h2 id="course-directory-title">课程目录</h2>
          <ol className="course-unit-list">
            {units.map((unit) => {
              const done = completed.includes(unit.id);
              const current = hasProgress && (savedUnit ?? resume)?.id === unit.id;
              const availability = unitAvailability(unit);
              const open = availability !== "locked";
              const doLevels = openDoLevels(unit);
              const passedCount = doLevels.filter((id) => passedLessons.includes(id)).length;
              const state = done ? "done" : current ? "current" : open ? "open" : "locked";
              const status = done
                ? "已学"
                : progressStatus !== "ready" && open && !progress
                  ? progressStatus === "loading"
                    ? "读取中"
                    : "待核实"
                  : current
                    ? "正在学"
                    : availability === "building"
                      ? "待开放"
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
                    {doLevels.length > 0 && (progressStatus === "ready" || progress)
                      ? ` · 练习 ${passedCount}/${doLevels.length}`
                      : ""}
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
