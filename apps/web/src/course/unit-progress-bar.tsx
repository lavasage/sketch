import { openDoLevels, unitAvailability, units, type Unit } from "./course-data";
import "./unit-progress-bar.css";

type UnitState = "done" | "current" | "upcoming" | "building" | "locked";

const statusText: Record<UnitState, string> = {
  done: "已学",
  current: "正在学",
  upcoming: "未学",
  building: "建设中",
  locked: "暂未开放",
};

function stateOf(unit: Unit, currentId: string, completed: readonly string[]): UnitState {
  if (unit.id === currentId) return "current";
  if (completed.includes(unit.id)) return "done";
  const availability = unitAvailability(unit);
  return availability === "open" ? "upcoming" : availability;
}

/** 顶栏单行展示用短章名：其余单元本来 2–4 字，仅「赏析与创作」缩为「创作」，浮层仍显全称。 */
function shortUnitTitle(unit: Unit): string {
  return unit.id === "creation" ? "创作" : unit.title;
}

/** 每个单元一道略有起伏的铅笔线；同一序号的笔画固定，刷新不跳。 */
function strokePath(seed: number) {
  const wobble = (n: number) =>
    Math.abs((Math.sin(seed * 12.9898 + n * 78.233) * 43758.5453) % 1) * 1.4;
  return `M1 ${2.5 + wobble(1)} C 32 ${1.7 + wobble(2)}, 68 ${3.3 + wobble(3)}, 99 ${2.3 + wobble(4)}`;
}

/**
 * 顶部章节目录栏（方案一：画册单行平铺）。
 * 8 个单元始终固定在各自位置，彻底取消悬停横向伸缩，绝不发生点击位移；
 * 仅承担「跨单元切换与章节状态」职责，不与正文路标和底栏页码重复。
 */
export function UnitProgressBar({
  unit,
  completedUnits,
  passedLessons,
}: {
  unit: Unit;
  slideLabel?: string;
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
          const isCompleted = completedUnits.includes(item.id);
          const tipDetail =
            state === "building"
              ? "建设中 · 可预览课件与练习框架"
              : state === "locked"
                ? "暂未开放"
                : levels.length > 0
                  ? `${statusText[state]} · 练习 ${passed}/${levels.length}`
                  : statusText[state];
          const tip = `${String(item.index + 1).padStart(2, "0")} ${item.title} · ${tipDetail}`;
          const edgeAlign = order >= units.length - 2 ? "end" : order === 0 ? "start" : "center";

          const body = (
            <>
              <span className="unit-progress-index">
                {String(item.index + 1).padStart(2, "0")}
              </span>
              <span className="unit-progress-name">{shortUnitTitle(item)}</span>
              {isCompleted && (
                <span className="unit-progress-tick" aria-label="已学完">
                  ✓
                </span>
              )}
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
              data-align={edgeAlign}
              aria-current={state === "current" ? "step" : undefined}
            >
              {state === "locked" || state === "current" ? (
                <span className="unit-progress-item" data-tip={tip}>
                  {body}
                </span>
              ) : (
                <a className="unit-progress-item" href={`#/unit/${item.id}`} data-tip={tip}>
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
