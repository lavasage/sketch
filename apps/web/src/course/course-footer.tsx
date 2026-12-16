import { useEffect } from "react";
import { units, type Unit } from "./course-data";
import { resumeHash } from "./resume-page";
import { adjacentPage, pagePosition, type StepId } from "./unit-sequence";

export function CourseFooter({
  unit,
  step,
  page,
  passed,
}: {
  unit: Unit;
  step: StepId;
  page: number;
  passed: boolean;
}) {
  const { current, total, label } = pagePosition(unit, step, page);
  const previous = adjacentPage(unit, step, page, -1);
  const next = adjacentPage(unit, step, page, 1);
  const following = units.find((candidate) => candidate.index > unit.index);
  const previousHref = previous && resumeHash({ unitId: unit.id, ...previous });
  const nextHref = next
    ? resumeHash({ unitId: unit.id, ...next })
    : following
      ? passed ? resumeHash({ unitId: following.id, step: "learn", page: 0 }) : undefined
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
        window.location.hash = href;
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [previousHref, nextHref]);

  return (
    <nav className="course-footer" aria-label="课件导航">
      <div
        className="course-footer-track"
        role="progressbar"
        aria-label="本课位置"
        aria-valuemin={0}
        aria-valuenow={current}
        aria-valuemax={total}
        aria-valuetext={`${label}，本课第 ${current} / ${total} 页`}
      >
        <span style={{ width: `${(current / total) * 100}%` }} />
      </div>
      {previousHref ? (
        <a className="course-secondary" href={previousHref}>
          上一页
        </a>
      ) : (
        <button type="button" className="course-secondary" disabled>
          上一页
        </button>
      )}
      <span aria-live="polite">{label}</span>
      <a className="course-secondary" href={nextHref} aria-disabled={!nextHref || undefined} title={!nextHref ? "通过本章实操后解锁" : undefined}>
        {next ? "下一页" : following ? "下一课" : "打开我的画册"}
      </a>
    </nav>
  );
}
