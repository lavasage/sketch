import { useCallback, useEffect, useState } from "react";
import { units, type Unit } from "./course-data";
import { resumeHash } from "./resume-page";
import { adjacentPage, pagesForUnit, stepIds, type StepId } from "./unit-sequence";
import "./course-footer.css";

const labels: Record<StepId, string> = { learn: "学", practice: "练", gain: "得" };

export function CourseFooter({
  unit,
  step,
  page,
  practiceCompleted,
}: {
  unit: Unit;
  step: StepId;
  page: number;
  practiceCompleted: boolean;
}) {
  const pages = pagesForUnit(unit);
  const learnCount = pages.filter((item) => item.step === "learn").length;
  const current = pages.findIndex((item) => item.step === step) + page + 1;
  const count = `第 ${current} / ${pages.length} 页`;
  const storagePrefix = `sketch.stage.${unit.id}.`;
  const [finished, setFinished] = useState(() => {
    try {
      return {
        learn: window.localStorage.getItem(storagePrefix + "learn") === "1",
        gain: window.localStorage.getItem(storagePrefix + "gain") === "1",
      };
    } catch {
      return { learn: false, gain: false };
    }
  });
  const finishPage = useCallback(() => {
    if (step === "practice" || (step === "learn" && page + 1 !== learnCount) || finished[step])
      return;
    setFinished((state) => ({ ...state, [step]: true }));
    try {
      window.localStorage.setItem(storagePrefix + step, "1");
    } catch {
      // 存储不可写时，保留本次单元内的进度。
    }
  }, [finished, learnCount, page, step, storagePrefix]);
  const previous = adjacentPage(unit, step, page, -1);
  const next = adjacentPage(unit, step, page, 1);
  const following = units.find((candidate) => candidate.index > unit.index);
  const previousHref = previous && resumeHash({ unitId: unit.id, ...previous });
  const nextHref = next
    ? resumeHash({ unitId: unit.id, ...next })
    : following
      ? resumeHash({ unitId: following.id, step: "learn", page: 0 })
      : "#/portfolio";

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      if (
        event.defaultPrevented ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey
      )
        return;
      if (
        event.target instanceof Element &&
        event.target.closest(
          "input, textarea, select, [contenteditable='true'], fieldset.unit-choices, [role='radiogroup']",
        )
      )
        return;
      if (document.querySelector("[role='dialog'], dialog[open]")) return;
      const href = event.key === "ArrowLeft" ? previousHref : nextHref;
      if (href) {
        event.preventDefault();
        if (event.key === "ArrowRight") finishPage();
        window.location.hash = href;
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [previousHref, nextHref, finishPage]);

  return (
    <nav className="course-footer" aria-label="课件导航">
      {previousHref ? (
        <a className="course-secondary" href={previousHref}>
          上一页
        </a>
      ) : (
        <button type="button" className="course-secondary" disabled>
          上一页
        </button>
      )}
      <div className="course-footer-center">
        <div className="course-footer-stages" role="group" aria-label="课程环节">
          {stepIds.map((id) => {
            const active = id === step;
            const completed = id === "practice" ? practiceCompleted : finished[id];
            return (
              <a
                key={id}
                href={resumeHash({ unitId: unit.id, step: id, page: 0 })}
                data-stage={id}
                onClick={step === "learn" && id !== "learn" ? finishPage : undefined}
                aria-current={active ? "step" : undefined}
              >
                {labels[id]}
                {id === "learn" && active && (
                  <small>
                    {page + 1}/{learnCount}
                  </small>
                )}
                {completed && (
                  <span role="img" aria-label="已完成" className="course-footer-check">
                    ✓
                  </span>
                )}
              </a>
            );
          })}
        </div>
        <div className="course-footer-progress">
          <div
            className="course-footer-track"
            role="progressbar"
            aria-label="单元进度"
            aria-valuemin={0}
            aria-valuenow={current}
            aria-valuemax={pages.length}
            aria-valuetext={count}
          >
            <span style={{ width: `${(current / pages.length) * 100}%` }} />
          </div>
          <span aria-live="polite">{count}</span>
        </div>
      </div>
      <a
        className={step === "practice" ? "course-secondary" : "course-primary"}
        href={nextHref}
        onClick={finishPage}
      >
        {next ? "下一页" : following ? "下一课" : "打开我的作品集"}
      </a>
    </nav>
  );
}
