import { useEffect, useRef, useState } from "react";
import { listHomework, type HomeworkEntry } from "../blender-classroom-live";
import { criterionLabel } from "../exercises/backend";
import { ArtworkDialog } from "./artwork-dialog";
import { findUnit } from "./course-data";
import { lessonTitle, type KnowledgeEvidence } from "./knowledge";
import { practiceIndexForPoint, type KnowledgePoint } from "./knowledge-tree";
import { LocalImage } from "./local-image";
import { practiceHash } from "./resume-page";
import "./knowledge.css";

type CheckedEvidence = Pick<KnowledgeEvidence, "at" | "lessonId" | "frameUrl" | "terms">;

function CheckedFrame({ evidence, label }: { evidence: CheckedEvidence; label: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <figure className="receipt-frame">
      <figcaption>
        <strong>{label}</strong>
        <span>{new Date(evidence.at).toLocaleString("zh-CN")}</span>
      </figcaption>
      <div className="receipt-image">
        {evidence.frameUrl && !failed ? (
          <LocalImage
            src={evidence.frameUrl}
            alt={`${label}的实机作答图`}
            onFailed={() => setFailed(true)}
          />
        ) : (
          <p>{failed ? "这次检查的实机原图暂时无法读取。" : "这次检查未留存实机原图。"}</p>
        )}
      </div>
      <div className="receipt-terms" aria-label="判分证据">
        {!evidence.terms?.length && <p>这次检查未留存逐项评分。</p>}
        {evidence.terms?.map((term, index) => (
          <p key={term.id}>
            <b>{term.hit >= 1 ? "✓ 达标" : "待调整"}</b>
            {criterionLabel(evidence.lessonId!, term.id) ?? `判分项 ${index + 1}`}
            <span>命中 {Math.round(term.hit * 100)}%</span>
          </p>
        ))}
      </div>
    </figure>
  );
}

function RelatedPractice({
  target,
  href,
}: {
  target: NonNullable<KnowledgePoint["practiceTarget"]>;
  href: string;
}) {
  const [record, setRecord] = useState<HomeworkEntry | "loading" | "unavailable" | undefined>(
    "loading",
  );
  useEffect(() => {
    let active = true;
    void listHomework(target.levelId, { strict: true })
      .then((rows) => {
        if (!active) return;
        const exact = rows
          .filter((row) => row.lessonId === target.levelId && row.stepId === target.stepId)
          .sort((a, b) => Date.parse(b.savedAt) - Date.parse(a.savedAt));
        setRecord(exact[0]);
      })
      .catch(() => {
        if (active) setRecord("unavailable");
      });
    return () => {
      active = false;
    };
  }, [target]);
  if (record === "loading") return <p>正在读取关联实练…</p>;
  if (!record || record === "unavailable")
    return (
      <p>
        {record ? "暂时无法读取关联实练。" : "尚未留下这一步的实练记录。"}{" "}
        <a href={href}>去练这一步</a>
      </p>
    );
  return (
    <div className="receipt-frames">
      <CheckedFrame
        label={record.passed ? "关联实练 · 已通过" : "关联实练 · 未达标"}
        evidence={{
          at: record.savedAt,
          lessonId: record.lessonId,
          ...(record.available !== false && record.frameUrl && { frameUrl: record.frameUrl }),
          ...(record.terms && { terms: record.terms }),
        }}
      />
    </div>
  );
}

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
                <div className="receipt-frames">
                  {previous && (
                    <CheckedFrame
                      key={previous.homeworkId}
                      evidence={previous}
                      label="此前未达标"
                    />
                  )}
                  <CheckedFrame
                    key={evidence.homeworkId}
                    evidence={evidence}
                    label={previous ? "修正通过" : "本次通过"}
                  />
                </div>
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
                    <RelatedPractice
                      target={point.practiceTarget}
                      href={practiceHash(unitId, practiceIndexForPoint(unitId, point))}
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
