import { nextUnit, openDoLevels, units, type Unit } from "./course-data";
import type { Progress } from "./progress";

export function UnitProgressBar({
  unit,
  progress,
}: {
  unit: Unit;
  progress: Progress | undefined;
}) {
  const pending = nextUnit(progress?.clearedUnits ?? []);
  return (
    <nav className="unit-progress" aria-label="课程单元目录">
      <ol>
        {units.map((item, order) => {
          const locked = pending && item.index > pending.index;
          const current = item.id === unit.id;
          const completed = progress?.completedUnits.includes(item.id);
          const levels = openDoLevels(item);
          const passed = levels.filter((id) => progress?.passedLessons.includes(id)).length;
          const number = String(item.index + 1).padStart(2, "0");
          const status = locked ? `请先通过「${pending.title}」的实操` : item.id === "creation"
            ? (completed ? "作品已入册" : "自由创作")
            : completed
            ? "实练已完成"
            : !progress
              ? "正在读取练习记录"
              : progress.unavailable
                ? "练习记录待核实"
                : `已通过 ${passed} / ${levels.length} 项练习`;
          const label = `${number} ${item.title} · ${current ? "当前单元 · " : ""}${status}`;
          return (
            <li
              key={item.id}
              data-align={order >= units.length - 2 ? "end" : order === 0 ? "start" : "center"}
            >
              <a
                href={locked ? undefined : `#/unit/${item.id}/learn`}
                aria-disabled={locked || undefined} role={locked ? "link" : undefined}
                className="unit-progress-item"
                aria-current={current ? "page" : undefined}
                aria-label={label}
                data-tip={label}
              >
                <span className="unit-progress-index">{number}</span>
                <span className="unit-progress-name">{item.title}</span>
                {!locked && item.id !== "creation" && completed && (
                  <span className="unit-progress-tick" aria-hidden="true">
                    ✓
                  </span>
                )}
              </a>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
