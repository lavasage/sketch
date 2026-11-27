import { findPlan } from "../exercises/plan";
import { findSkill, openDoLevels, units, type Unit } from "./course-data";
import { KnowledgeSummary } from "./knowledge-summary";
import { skillStatus, type Progress } from "./progress";

const skillLabels: Record<string, string> = {
  proficient: "练得熟练",
  mastered: "已达成",
  seen: "用过，待巩固",
  unseen: "暂无记录",
};

export function UnitGain({ unit, progress }: { unit: Unit; progress: Progress | undefined }) {
  const { gain } = unit.steps;
  const skills = [...gain.skills, ...(gain.optionalSkills ?? [])].flatMap(
    (id) => findSkill(id) ?? [],
  );
  const levels = openDoLevels(unit);
  const recordMessage = !progress ? "正在读取" : progress.unavailable ? "记录暂不可用" : undefined;
  const toolsUnavailable = progress && progress.ledger === undefined;
  const completed = levels.filter((id) => progress?.passedLessons.includes(id));
  const hasFinalWork = unit.id === "creation" && progress?.completedUnits.includes(unit.id);
  return (
    <section className="gain-sheet" aria-labelledby="unit-gain-title">
      <header className="gain-heading">
        <div>
          <h1 id="unit-gain-title">{unit.question}</h1>
          <p>{gain.takeaway}</p>
        </div>
        {unit.id !== units.at(-1)?.id && (
          <a className="gain-album-link" href="#/portfolio">
            查看我的作品集
          </a>
        )}
      </header>
      <div className="gain-columns">
        <section aria-labelledby="gain-practice-title">
          <h2 id="gain-practice-title">Blender 实练</h2>
          <p className="gain-record-count">
            {recordMessage ?? `已通过 ${completed.length} / ${levels.length} 项练习`}
          </p>
          <ul className="gain-practices">
            {levels.map((id) => (
              <li key={id} data-passed={completed.includes(id) || undefined}>
                <strong>{findPlan(id)?.title}</strong>
                <span>{completed.includes(id) ? "已通过" : (recordMessage ?? "待通过")}</span>
              </li>
            ))}
          </ul>
          <h3 className="gain-tools-title">工具累计记录</h3>
          <ul className="gain-tools">
            {skills.map((skill) => {
              const recorded = skillStatus(progress?.ledger ?? [], skill.id);
              const archived =
                hasFinalWork &&
                recorded === "unseen" &&
                (skill.id === "render.image"
                  ? "成图已归档"
                  : skill.id === "file.save"
                    ? "创作文件已归档"
                    : undefined);
              const label =
                archived ||
                (recorded === "unseen" &&
                  (toolsUnavailable ? "记录暂不可用" : !progress && "正在读取")) ||
                skillLabels[recorded] ||
                "暂无记录";
              return (
                <li key={skill.id}>
                  <strong>{skill.name}</strong>
                  <span>{skill.keys}</span>
                  <small>{label}</small>
                </li>
              );
            })}
          </ul>
        </section>
        <KnowledgeSummary unitId={unit.id} />
      </div>
    </section>
  );
}
