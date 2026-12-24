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

  useEffect(() => {
    document.title = `${courseTitle} · 课程主页`;
  }, []);

  return (
    <main className="blender-course course-home">
      <CourseTopbarHome />

      <nav className="print-desk" aria-label="课程目录">
        <ol>
          {units.map((unit) => {
            const locked = pending && unit.index > pending.index;
            const current = resume?.id === unit.id;
            const number = String(unit.index + 1).padStart(2, "0");
            const label = current && hasProgress ? "继续学习" : "";
            return (
              <li key={unit.id} data-unit={unit.id}>
                <a className="print-link" aria-current={current ? "step" : undefined}
                  href={locked ? undefined : current && saved?.unitId === unit.id ? resumeHash(saved) : `#/unit/${unit.id}/learn`}
                  aria-disabled={locked || undefined} role={locked ? "link" : undefined}
                  title={locked ? `请先通过「${resume?.title}」的实操` : undefined}
                  aria-description={unit.question}>
                  <span className="chapter-print">
                    <img src={coverOf(unit)}
                      alt="" draggable={false} />
                    <span className="print-caption">
                      <i>{number}</i>
                      <strong>{unit.title}</strong>
                      {!locked && completed.includes(unit.id) && <span className="print-seal" role="img" aria-label={unit.id === "creation" ? "作品已入册" : "本章已通过"} />}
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
