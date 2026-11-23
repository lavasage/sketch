import { useState } from "react";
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
  if (completed.includes(unit.id)) return "done";
  if (unit.id === currentId) return "current";
  const availability = unitAvailability(unit);
  return availability === "open" ? "upcoming" : availability;
}

const indexOf = (unit: Unit) => String(unit.index + 1).padStart(2, "0");

/**
 * 顶部进度条：平时只突出当前单元，其余单元收成一排状态小方块；
 * 鼠标移上去（或点一下）浮出一张卡片，完整列出 1–8 单元、状态与练习进度，点击跳转。
 * 卡片盖在内容上面，不改变版面尺寸。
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
  const [open, setOpen] = useState(false);
  const currentState = completedUnits.includes(unit.id) ? "done" : "current";

  return (
    <nav className="unit-progress" aria-label="课程单元进度" onMouseLeave={() => setOpen(false)}>
      <p className="unit-progress-current" data-state={currentState}>
        <span className="unit-progress-index">{indexOf(unit)}</span>
        <strong>{unit.title}</strong>
        <span className="unit-progress-status">{statusText[currentState]}</span>
        <span className="unit-progress-slide">{slideLabel}</span>
      </p>

      <button
        type="button"
        className="unit-progress-marks"
        aria-expanded={open}
        aria-label="展开全部单元与进度"
        onMouseEnter={() => setOpen(true)}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen((value) => !value)}
      >
        {units.map((item) => (
          <span
            key={item.id}
            className="unit-progress-mark"
            data-state={stateOf(item, unit.id, completedUnits)}
            title={`${indexOf(item)} ${item.title} · ${statusText[stateOf(item, unit.id, completedUnits)]}`}
          >
            {completedUnits.includes(item.id) ? "✓" : indexOf(item)}
          </span>
        ))}
      </button>

      {open && (
        <div className="unit-progress-panel" role="dialog" aria-label="全部单元">
          <p className="unit-progress-panel-title">课程进度</p>
          <ol>
            {units.map((item) => {
              const state = stateOf(item, unit.id, completedUnits);
              const levels = openDoLevels(item);
              const passed = levels.filter((id) => passedLessons.includes(id)).length;
              const detail =
                item.id === unit.id
                  ? slideLabel
                  : levels.length > 0
                    ? `练习 ${passed}/${levels.length}`
                    : "";
              const row = (
                <>
                  <span className="unit-progress-index">{indexOf(item)}</span>
                  <span className="unit-progress-name">{item.title}</span>
                  <span className="unit-progress-detail">{detail}</span>
                  <span className="unit-progress-status">{statusText[state]}</span>
                </>
              );
              return (
                <li
                  key={item.id}
                  data-state={state}
                  aria-current={item.id === unit.id ? "step" : undefined}
                >
                  {state === "locked" || item.id === unit.id ? (
                    <div className="unit-progress-row">{row}</div>
                  ) : (
                    <a className="unit-progress-row" href={`#/unit/${item.id}`}>
                      {row}
                    </a>
                  )}
                </li>
              );
            })}
          </ol>
        </div>
      )}
    </nav>
  );
}
