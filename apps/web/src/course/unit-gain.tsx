import { PaperPages } from "./paper-pages";
import glossary from "../../../../curriculum/course/glossary.json";
import { LocalImage } from "./local-image";
import { Masterpiece } from "./masterpiece";
import { findSkill, type Unit } from "./course-data";
import type { Progress } from "./progress";

function Checklist({ title, items }: { title: string; items: readonly string[][] }) {
  return (
    <section aria-label={title}>
      <h2>{title}</h2>
      <ul className="gain-tools">
        {items.map(([name, explanation]) => (
          <li key={name}>
            <strong>{name}</strong>
            <span>{explanation}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function UnitGain({ unit, progress }: { unit: Unit; progress: Progress | undefined }) {
  const { skills, optionalSkills } = unit.steps.gain;
  const tools = [...skills, ...(optionalSkills ?? [])].flatMap((id) => {
    const skill = findSkill(id);
    return skill ? [[skill.name, skill.keys]] : [];
  });
  return (
    <section className="gain-sheet" aria-label="本课收获">
      <Masterpiece unit={unit} progress={progress} />
      {unit.id === "creation" && progress?.work?.renderUrl ?
        <section className="studio-review">
          <h2 data-long={(progress.work.title?.length ?? 0) > 32}>《{progress.work.title}》</h2>
          <LocalImage src={progress.work.renderUrl} alt="我的结业作品" />
          <PaperPages>
            <strong>创作主题　{progress.work.theme}</strong>
            <p>{progress.work.reflection}</p>
          </PaperPages>
          <p>再眯起眼睛看两幅画。你的视线先停在哪里？是轮廓、明暗，还是前后遮挡把你引向那里？</p>
        </section> :
      <div className="gain-review">
        <Checklist title="本课知识清单" items={glossary[unit.id as keyof typeof glossary]} />
        <Checklist title="本课工具清单" items={tools} />
      </div>}
    </section>
  );
}
