import { useRef, useState } from "react";
import type { Unit } from "./course-data";
import { ArtworkDialog } from "./artwork-dialog";
import { PracticeArchive } from "./practice-archive";
import { practiceHash } from "./resume-page";
import { unifiedDoSteps } from "./unified-do-steps";

export function ArchiveButton({ unit }: { unit: Unit }) {
  const steps = unifiedDoSteps(unit.id);
  const [index, setIndex] = useState<number | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const step = index === null ? undefined : steps[index];
  return (
    <>
      <button type="button" ref={trigger} aria-haspopup="dialog" onClick={() => setIndex(0)}>
        按步骤回看原图
      </button>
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
    </>
  );
}
