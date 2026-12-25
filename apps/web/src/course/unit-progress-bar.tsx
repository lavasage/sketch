import { units, type Unit } from "./course-data";
import type { Progress } from "./progress";

export function UnitProgressBar({
  unit,
  progress,
}: {
  unit: Unit;
  progress: Progress | undefined;
}) {
  return (
    <nav className="unit-progress" aria-label="课程单元目录">
      <ol>
        {units.map((item, order) => {
          const current = item.id === unit.id;
          const completed = progress?.completedUnits.includes(item.id);
          const um = progress?.unitMetrics?.[item.id];
          const number = String(item.index + 1).padStart(2, "0");
          const status = item.id === "creation"
            ? (completed ? "作品已入册" : "自由创作")
            : um && um.attemptedSteps > 0
              ? (um.attainmentScore === null ? `进度 ${um.progressPct}% · 暂无法评价` : `${um.attainmentScore} 分 · ${um.attainmentLabel}`)
              : !progress
                ? "正在读取练习记录"
                : progress.unavailable
                  ? "练习记录待核实"
                  : "可随时开始";
          const label = `${number} ${item.title} · ${current ? "当前单元 · " : ""}${status}`;
          return (
            <li
              key={item.id}
              data-align={order >= units.length - 2 ? "end" : order === 0 ? "start" : "center"}
            >
              <a
                href={`#/unit/${item.id}/learn`}
                className="unit-progress-item"
                aria-current={current ? "page" : undefined}
                aria-label={label}
                data-tip={label}
              >
                <span className="unit-progress-index">{number}</span>
                <span className="unit-progress-name">{item.title}</span>
                {item.id !== "creation" && completed && (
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
