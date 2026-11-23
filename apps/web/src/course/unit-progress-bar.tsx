import type { CSSProperties } from "react";
import { openDoLevels, unitAvailability, units, type Unit } from "./course-data";
import "./unit-progress-bar.css";

type UnitState = "done" | "current" | "upcoming" | "building" | "locked";

const statusText: Record<UnitState, string> = {
  done: "已学",
  current: "正在学",
  upcoming: "未学",
  building: "建设中",
  locked: "未开放",
};

function stateOf(unit: Unit, currentId: string, completed: readonly string[]): UnitState {
  if (unit.id === currentId) return "current";
  if (completed.includes(unit.id)) return "done";
  const availability = unitAvailability(unit);
  return availability === "open" ? "upcoming" : availability;
}

/** 每个单元一道略有起伏的铅笔线；同一序号的笔画固定，刷新不跳。 */
function strokePath(seed: number) {
  const wobble = (n: number) =>
    Math.abs((Math.sin(seed * 12.9898 + n * 78.233) * 43758.5453) % 1) * 1.6;
  return `M0 ${2.4 + wobble(1)} C 30 ${1.6 + wobble(2)}, 64 ${3.4 + wobble(3)}, 100 ${2.2 + wobble(4)}`;
}

/**
 * 顶部进度条：一行铅笔笔迹。当前单元始终展开；鼠标移到进度条上，其余单元的标题顺着笔画依次舒展开。
 * 全程在顶栏这一行里完成，不弹窗、不改变版面尺寸。
 */
export function UnitProgressBar({
  unit,
  slideLabel,
  completedUnits,
  passedLessons,
}: {
  unit: Unit;
  slideLabel: string;
  completedUnits: readonly string[];
  passedLessons: readonly string[];
}) {
  return (
    <nav className="unit-progress" aria-label="课程单元进度">
      <ol>
        {units.map((item, order) => {
          const state = stateOf(item, unit.id, completedUnits);
          const levels = openDoLevels(item);
          const passed = levels.filter((id) => passedLessons.includes(id)).length;
          const note =
            state === "current"
              ? `正在学 · ${slideLabel}`
              : levels.length > 0 && state !== "locked"
                ? `${statusText[state]} · 练习 ${passed}/${levels.length}`
                : statusText[state];
          const body = (
            <>
              <span className="unit-progress-index">
                {String(item.index + 1).padStart(2, "0")}
                {completedUnits.includes(item.id) && <span className="unit-progress-tick">✓</span>}
              </span>
              <span className="unit-progress-title">
                <span className="unit-progress-name">{item.title}</span>
                <span className="unit-progress-note">{note}</span>
              </span>
              <svg
                className="unit-progress-stroke"
                viewBox="0 0 100 6"
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                <path d={strokePath(order + 1)} />
              </svg>
            </>
          );
          return (
            <li
              key={item.id}
              data-state={state}
              style={{ "--order": order } as CSSProperties}
              aria-current={state === "current" ? "step" : undefined}
            >
              {state === "locked" || state === "current" ? (
                <span className="unit-progress-item" title={`${item.title} · ${statusText[state]}`}>
                  {body}
                </span>
              ) : (
                <a
                  className="unit-progress-item"
                  href={`#/unit/${item.id}`}
                  title={`${item.title} · ${statusText[state]}`}
                >
                  {body}
                </a>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
