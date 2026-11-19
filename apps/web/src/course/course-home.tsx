import { useEffect, useState } from "react";
import { courseTitle, drawingStages, nextUnit } from "./course-data";
import { loadProgress, type Progress } from "./progress";
import { StillLife } from "./still-life";
import "./course-page.css";

/**
 * 首页只剩一张画纸和一个开课入口（Sage 2026-11-18 裁决）：
 * 首访「走进画室」，回访「继续上次」；目录、工具托盘与独立资料库入口已移除，
 * 单元内的观察资料按步骤就地提供，后续单元从「得」进入。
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
      </div>
    </main>
  );
}
