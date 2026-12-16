import { ArtworkDialog } from "./artwork-dialog";
import { useRef, useState } from "react";
import {
  evidenceState,
  lessonTitle,
  readCachedAnswers,
  masteryEvidence,
  newestEvidence,
  previousCheck,
  type KnowledgeEvidence,
} from "./knowledge";
import { findUnit, imageForCourseImage } from "./course-data";
import { isReferenceId, referencePlate } from "./classroom-references";
import { knowledgeUnitFor, practiceIndexForPoint } from "./knowledge-tree";
import { KnowledgeReceipt } from "./knowledge-receipt";
import { practiceHash, resumeHash } from "./resume-page";
import { learnPages } from "./unit-sequence";

const stateLabels = {
  answerUnavailable: "作答暂不可用",
  unsourced: "回顾",
  evidenced: "已达成",
  attempted: "已练习，待改进",
  pending: "待练习",
};

export function KnowledgeSummary({
  unitId,
  formal,
  answersMissing,
}: {
  unitId: string;
  formal: KnowledgeEvidence[];
  answersMissing: boolean;
}) {
  const [zoom, setZoom] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const curriculum = knowledgeUnitFor(unitId);
  const unit = findUnit(unitId);
  if (!curriculum || !unit) return null;
  const questionPage = learnPages(unit).findIndex((page) => page.kind === "question");
  const { points, example } = curriculum;
  const image = isReferenceId(example.image)
    ? referencePlate(example.image).src
    : imageForCourseImage(example.image);

  const draft = readCachedAnswers();
  const rows = points.map((point) => {
    const evidence = masteryEvidence(point.id, formal);
    // 知识树里没有任何取证来源的点：这关还拿不到证据，如实说，不让学生白等。
    const sourced = point.evidenceSources.length > 0;
    const pendingSync = !evidence && newestEvidence(point.id, draft)?.kind === "answer";
    const unknown =
      !evidence &&
      answersMissing &&
      point.evidenceSources.some((item) => item.kind === "observationQuestion");
    const state = unknown ? "answerUnavailable" : sourced ? evidenceState(evidence) : "unsourced";
    return {
      point,
      evidence,
      sourced,
      state,
      pendingSync,
      target: practiceIndexForPoint(unitId, point),
    } as const;
  });
  const evidenced = rows.filter((row) => row.state === "evidenced").length;
  const sourcedCount = rows.filter((row) => row.sourced).length;

  return (
    <section className="knowledge-summary" aria-labelledby={`knowledge-title-${unitId}`}>
      <header>
        <h2 id={`knowledge-title-${unitId}`}>素描知识与证据</h2>
        <p>
          {answersMissing
            ? "作答记录暂不可用，已读到的练习证据列在下方。"
            : sourcedCount === 0
              ? "回顾这一课学到的知识。"
              : `已在作答或练习中用到 ${evidenced} / ${sourcedCount} 个知识点。`}
        </p>
      </header>
      <ul>
        {rows.map(({ point, evidence, state, pendingSync, target }) => (
          <li key={point.id} data-state={state}>
            {evidence?.passed ? (
              <KnowledgeReceipt
                unitId={unitId}
                point={point}
                evidence={evidence}
                previous={previousCheck(evidence, formal)}
              />
            ) : (
              <strong>{point.title}</strong>
            )}
            <span className="knowledge-state">
              {evidence?.lessonId === "creation-01" && evidence.passed
                ? "已自评"
                : stateLabels[state]}
              {(state === "pending" || state === "attempted") && target >= 0 && (
                <a href={practiceHash(unitId, target)}>去练这一步</a>
              )}
            </span>
            <p className="knowledge-method">{point.method}</p>
            {evidence && <small>{describe(evidence)}</small>}
            {questionPage >= 0 &&
              point.evidenceSources.some((item) => item.kind === "observationQuestion") &&
              (state === "pending" || state === "attempted") && (
                <small>
                  <a href={resumeHash({ unitId, step: "learn", page: questionPage })}>
                    {evidence ? "回看观察题首答" : "回答观察题以取得凭据"}
                  </a>
                </small>
              )}
            {pendingSync && <small className="knowledge-terms">这条作答正在同步。</small>}
          </li>
        ))}
      </ul>
      <figure className="gain-example">
        <button
          type="button"
          className="gain-example-zoom"
          ref={trigger}
          aria-label="放大本课示例图"
          onClick={() => setZoom(true)}
        >
          <img src={image} alt={example.caption} />
        </button>
        <figcaption>{example.caption}</figcaption>
      </figure>
      {zoom && (
        <ArtworkDialog
          title="本课示例大图"
          onClose={() => {
            setZoom(false);
            trigger.current?.focus();
          }}
        >
          <img src={image} alt={example.caption} />
        </ArtworkDialog>
      )}
    </section>
  );
}

function describe(evidence: KnowledgeEvidence) {
  const when = new Date(evidence.at).toLocaleString("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
  if (evidence.kind === "score") {
    if (evidence.lessonId === "creation-01") return "来自我的创作自评 · " + when;
    const title = evidence.lessonId ? lessonTitle(evidence.lessonId) : "练习";
    return `来自「${title}」这次检查 · ${when}`;
  }
  return `来自观察题作答 · ${when}`;
}
