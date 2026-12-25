import { useEffect, useState } from "react";
import {
  courseTitle,
  nextUnit,
  units,
} from "./course-data";
import { loadProgress, type Progress } from "./progress";
import { readResume, resumeHash } from "./resume-page";
import { CourseTopbarHome } from "./topbar";

import { coverOf, creditOf, useCollection } from "./collection";

export function CourseHome() {
  const collection = useCollection();
  const [progress, setProgress] = useState<Progress | undefined>();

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
        setProgress(undefined);
        retry = window.setTimeout(() => void refresh(), 4000);
        return;
      }
      setProgress(value);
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

  const completed = progress?.clearedUnits ?? [];
  const passedLessons = progress?.passedLessons ?? [];
  const pending = nextUnit(completed);
  const last = readResume();
  const resume = pending ?? units.find(unit => unit.id === last?.unitId) ?? units[0];
  const saved = last && (!completed.includes(last.unitId) || completed.length === units.length) ? last : undefined;
  const hasProgress = passedLessons.length > 0 || saved?.unitId === resume?.id;
  const courseMetrics = progress?.courseMetrics;

  useEffect(() => {
    document.title = `${courseTitle} · 课程主页`;
  }, []);

  return (
    <main className="blender-course course-home">
      <CourseTopbarHome />

      {courseMetrics && (courseMetrics.attemptedSteps > 0 || courseMetrics.gradedSteps > 0) && (
        <section className="course-metrics-strip" aria-label="课程三维学习概况" style={{
          display: "flex", gap: "20px", flexWrap: "wrap", alignItems: "center", justifyContent: "center",
          padding: "8px 16px", margin: "4px auto 0", maxWidth: "960px", fontSize: "13px",
          color: "#3f3831", borderBottom: "1px solid rgba(63,56,49,0.12)",
        }}>
          <span>学习进度 <strong>{courseMetrics.progressPct}%</strong>（{courseMetrics.attemptedSteps}/{courseMetrics.totalSteps} 步）</span>
          <span>
            目标达成度{" "}
            <strong>
              {courseMetrics.attainmentScore === null
                ? "暂无法评价"
                : `${courseMetrics.attainmentScore} 分 · ${courseMetrics.attainmentLabel}`}
            </strong>
          </span>
          <span>评价覆盖率 <strong>{courseMetrics.coveragePct}%</strong>（{courseMetrics.gradedSteps}/{courseMetrics.totalSteps} 步）</span>
        </section>
      )}

      <nav className="print-desk" aria-label="课程目录">
        <ol>
          {units.map((unit) => {
            // 低分与暂无法评价不阻断学习，所有单元均可自主探索进入。
            const current = resume?.id === unit.id;
            const number = String(unit.index + 1).padStart(2, "0");
            const label = current && hasProgress ? "继续学习" : "";
            const um = progress?.unitMetrics?.[unit.id];
            const scoreBadge = um && um.attemptedSteps > 0
              ? (um.attainmentScore === null ? "暂无法评价" : `${um.attainmentScore}分 · ${um.attainmentLabel}`)
              : "";
            return (
              <li key={unit.id} data-unit={unit.id}>
                <a className="print-link" aria-current={current ? "step" : undefined}
                  href={current && saved?.unitId === unit.id ? resumeHash(saved) : `#/unit/${unit.id}/learn`}
                  aria-description={unit.question}>
                  <span className="chapter-print">
                    <img src={coverOf(unit)}
                      alt="" draggable={false} />
                    <span className="print-caption">
                      <i>{number}</i>
                      <strong>{unit.title}</strong>
                      {scoreBadge && <span className="print-score-tag" style={{ fontSize: "11px", opacity: 0.85, marginLeft: "6px" }}>{scoreBadge}</span>}
                      {completed.includes(unit.id) && <span className="print-seal" role="img" aria-label={unit.id === "creation" ? "作品已入册" : "本章已达标"} />}
                      {current && <span className="print-resume">{label}</span>}
                    </span>
                    {collection.has(unit.id) && <small className="print-credit">{creditOf(unit)}</small>}
                  </span>
                </a>
              </li>
            );
          })}
        </ol>
      </nav>
    </main>
  );
}
