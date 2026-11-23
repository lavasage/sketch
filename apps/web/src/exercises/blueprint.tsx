import { useMemo } from "react";
import { capabilityLabels, createMockBackend, missingCapabilities } from "./backend";
import { ExercisePage, kindLabels } from "./exercise-page";
import { blueprintUnits, exercisePlans, findPlan, plansForUnit } from "./plan";
import "../sketch-paper.css";
import "../course/course-page.css";
import "./blueprint.css";

/**
 * 前端蓝图：单元 01–07 所有计划练习页的布局与交互，用样例后端跑。
 * `#/blueprint` 是总览，`#/blueprint/<lessonId>` 是单页。正式课程入口不受影响。
 */
export function Blueprint({ lessonId }: { lessonId?: string | undefined }) {
  const backend = useMemo(() => createMockBackend(), []);
  const plan = lessonId ? findPlan(lessonId) : undefined;

  if (!plan) {
    const blueprintCount = exercisePlans.filter((item) => item.status === "blueprint").length;
    return (
      <main className="blender-course bp-index">
        <header className="bp-header">
          <a href="#/" className="bp-back">
            ← 回课程
          </a>
          <h1>前端蓝图 · 单元 01–07</h1>
          <p>
            共 {exercisePlans.length} 个练习页，其中 {blueprintCount}{" "}
            个尚未上线，用样例数据演示。点开任意一页可以直接操作。
          </p>
        </header>
        <div className="bp-columns">
          {blueprintUnits.map((unit) => (
            <section key={unit.id} className="bp-unit">
              <h2>
                <span>{unit.index}</span> {unit.title}
              </h2>
              <ul>
                {plansForUnit(unit.id).map((item) => {
                  const missing = missingCapabilities(item);
                  return (
                    <li key={item.lessonId} data-status={item.status}>
                      <a href={`#/blueprint/${item.lessonId}`}>
                        <strong>{item.title}</strong>
                        <small>{kindLabels[item.kind]}</small>
                        <em>
                          {item.status === "live"
                            ? "已上线"
                            : missing.length
                              ? `待接入 ${missing.length} 项`
                              : "前端就绪"}
                        </em>
                      </a>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      </main>
    );
  }

  const siblings = plansForUnit(plan.unit);
  const position = siblings.indexOf(plan);
  const previous = siblings[position - 1];
  const next = siblings[position + 1];
  const unit = blueprintUnits.find((item) => item.id === plan.unit);
  const missing = missingCapabilities(plan);

  return (
    <main className="blender-course bp-page">
      <header className="bp-header bp-header-page">
        <a href="#/blueprint" className="bp-back">
          ← 蓝图总览
        </a>
        <p className="slide-eyebrow">
          <span>
            {unit?.index} {unit?.title}
          </span>
          <span>
            {position + 1} / {siblings.length}
          </span>
        </p>
        <p className="bp-mode">
          {plan.status === "live" ? "已上线：正式页面在课程里，此处只演示布局" : "样例数据演示"}
          {missing.length > 0 &&
            ` · 待接入：${missing.map((need) => capabilityLabels[need]).join("、")}`}
        </p>
      </header>
      <div className="bp-body">
        <ExercisePage key={plan.lessonId} plan={plan} backend={backend} />
      </div>
      <footer className="bp-footer">
        {previous ? (
          <a className="course-secondary" href={`#/blueprint/${previous.lessonId}`}>
            上一页 · {previous.title}
          </a>
        ) : (
          <span />
        )}
        {next ? (
          <a className="course-primary" href={`#/blueprint/${next.lessonId}`}>
            下一页 · {next.title}
          </a>
        ) : (
          <span />
        )}
      </footer>
    </main>
  );
}
