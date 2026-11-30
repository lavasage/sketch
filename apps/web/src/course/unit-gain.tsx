import { useRef, useState } from "react";
import { ArtworkDialog } from "./artwork-dialog";
import { PracticeArchive } from "./practice-archive";
import { practiceHash } from "./resume-page";
import { unifiedDoSteps } from "./unified-do-steps";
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
  const steps = unifiedDoSteps(unit.id);
  const [index, setIndex] = useState<number | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const step = index === null ? undefined : steps[index];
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
          <div className="gain-practice-heading">
            <h2 id="gain-practice-title">Blender 实练</h2>
            <button type="button" ref={trigger} aria-haspopup="dialog" onClick={() => setIndex(0)}>
              回看我的前后原图
            </button>
          </div>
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
      {step && index !== null && (
        <ArtworkDialog
          title="我的实练原图"
          onClose={() => {
            setIndex(null);
            trigger.current?.focus();
          }}
        >
          <section className="receipt-sheet">
            <h2>我的实练原图 · {unit.title}</h2>
            <label>
              选择步骤{" "}
              <select value={index} onChange={(event) => setIndex(Number(event.target.value))}>
                {steps.map((item, i) => (
                  <option key={item.lessonId + item.stepId} value={i}>
                    {i + 1} · {item.title}
                  </option>
                ))}
              </select>
            </label>
            <PracticeArchive
              key={step.lessonId + step.stepId}
              lessonId={step.lessonId}
              stepId={step.stepId}
              singleStep={steps.filter((item) => item.lessonId === step.lessonId).length === 1}
              href={practiceHash(unit.id, index)}
            />
          </section>
        </ArtworkDialog>
      )}
    </section>
  );
}
