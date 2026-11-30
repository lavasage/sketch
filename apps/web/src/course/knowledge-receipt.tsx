import { useRef, useState } from "react";
import { OriginalFrames } from "./original-frames";
import { PracticeArchive } from "./practice-archive";
import { ArtworkDialog } from "./artwork-dialog";
import { findUnit } from "./course-data";
import { lessonTitle, type KnowledgeEvidence } from "./knowledge";
import { practiceIndexForPoint, type KnowledgePoint } from "./knowledge-tree";
import { practiceIndex } from "./portfolio-records";
import { practiceHash } from "./resume-page";
import "./knowledge.css";

export function KnowledgeReceipt({
  unitId,
  point,
  evidence,
  previous,
}: {
  unitId: string;
  point: KnowledgePoint;
  evidence: KnowledgeEvidence;
  previous?: KnowledgeEvidence | undefined;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const recordIndex = evidence.stepId ? practiceIndex(evidence, unitId) : -1;
  const href = practiceHash(unitId, recordIndex >= 0 ? recordIndex : practiceIndexForPoint(unitId, point));
  const question = findUnit(unitId)?.steps.learn.question;
  const title = `${point.title} · 学习凭据`;
  return (
    <>
      <button
        type="button"
        className="knowledge-badge"
        ref={trigger}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        ✓ {point.title}
      </button>
      {open && (
        <ArtworkDialog
          title={title}
          closeLabel="关闭凭据"
          onClose={() => {
            setOpen(false);
            trigger.current?.focus();
          }}
        >
          <section className="receipt-sheet">
            <h2>{title}</h2>
            <p>{point.method}</p>
            {evidence.kind === "score" ? (
              <>
                <h3>{lessonTitle(evidence.lessonId!)}</h3>
                <OriginalFrames
                  current={evidence}
                  before={previous}
                  href={href}
                />
              </>
            ) : (
              question && (
                <>
                  <div className="receipt-answer">
                    <h3>{question.prompt}</h3>
                    <p>我的首答 · {question.options[evidence.choice!]}</p>
                    <p>正确选项 · {question.options[evidence.answer!]}</p>
                    <p>{question.explain}</p>
                  </div>
                  {point.practiceTarget && (
                    <PracticeArchive
                      related
                      lessonId={point.practiceTarget.levelId}
                      stepId={point.practiceTarget.stepId}
                      href={href}
                    />
                  )}
                </>
              )
            )}
          </section>
        </ArtworkDialog>
      )}
    </>
  );
}
