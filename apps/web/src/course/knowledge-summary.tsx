import { ArtworkDialog } from "./artwork-dialog";
import { useEffect, useRef, useState } from "react";
import { listHomework, requestLocal } from "../blender-classroom-live";
import {
  evidenceFromAnswers,
  evidenceFromHomework,
  evidenceState,
  lessonTitle,
  listAnswers,
  readCachedAnswers,
  lookQuestionId,
  masteryEvidence,
  newestEvidence,
  previousCheck,
  recordAnswerEvidence,
  type KnowledgeEvidence,
} from "./knowledge";
import { findUnit, imageForCourseImage } from "./course-data";
import { isReferenceId, referenceImage } from "./classroom-references";
import { lessonIdsForUnit, knowledgeUnitFor, practiceIndexForPoint } from "./knowledge-tree";
import { KnowledgeReceipt } from "./knowledge-receipt";
import { practiceHash, resumeHash } from "./resume-page";
import { learnPages } from "./unit-sequence";
import "./knowledge.css";

type Source =
  | { status: "loading" }
  | { status: "ready"; evidence: KnowledgeEvidence[]; answersMissing: boolean }
  | { status: "unavailable" };

const stateLabels = {
  loading: "正在读取",
  unavailable: "记录暂不可用",
  answerUnavailable: "作答暂不可用",
  unsourced: "回顾",
  evidenced: "已达成",
  attempted: "已练习，待改进",
  pending: "待练习",
};

/**
 * 「得」步里的知识点与证据。
 * 正式计数只认本机连接器里的记录：练习来自作业（`GET /homework?lessonId=` 带判分项明细），
 * 观察题来自作答（`GET /answers?unitId=`）。
 * 与浏览器缓存无关：清缓存或换浏览器读到的结果一致；本机有、连接器没有的只作「待同步」提示。
 */
export function KnowledgeSummary({ unitId }: { unitId: string }) {
  const [zoom, setZoom] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const curriculum = knowledgeUnitFor(unitId);
  const [source, setSource] = useState<Source>({ status: "loading" });

  useEffect(() => {
    let active = true;
    setSource({ status: "loading" });
    const lessons = lessonIdsForUnit(unitId);
    // On a direct link in a fresh browser, the progress request may not have set its cookie yet.
    void requestLocal("/browser/session", {})
      .then(() =>
        Promise.all([
          Promise.all(lessons.map((lessonId) => listHomework(lessonId, { strict: true }))),
          // 观察题作答也是正式来源：连接器里有记录就按它算，不受本机缓存影响。
          listAnswers(unitId),
        ]),
      )
      .then(async ([lists, answers]) => {
        if (!active) return;
        // 连接器里没有、本机有的首答：补发一次，让它在下次读回时成为正式记录。
        // 只补发本机已有的那条（首答），不会把后来的改选带上，也不会重复作答。
        const cached = readCachedAnswers().find(
          (entry) => entry.questionId === lookQuestionId(unitId),
        );
        let confirmed = answers;
        if (
          answers?.length === 0 &&
          typeof cached?.choice === "number" &&
          typeof cached.answer === "number"
        ) {
          await recordAnswerEvidence({
            unitId,
            choice: cached.choice,
            answer: cached.answer,
            at: cached.at,
          });
          confirmed = await listAnswers(unitId);
        }
        if (!active) return;
        const evidence = [
          ...evidenceFromHomework(lists.flat()),
          ...evidenceFromAnswers(unitId, confirmed ?? []),
        ];
        setSource({ status: "ready", evidence, answersMissing: confirmed === undefined });
      })
      .catch(() => {
        if (active) setSource({ status: "unavailable" });
      });
    return () => {
      active = false;
    };
  }, [unitId]);

  const unit = findUnit(unitId);
  if (!curriculum || !unit) return null;
  const questionPage = learnPages(unit).findIndex((page) => page.kind === "question");
  const { points, example } = curriculum;
  const image = isReferenceId(example.image)
    ? referenceImage(example.image)
    : imageForCourseImage(example.image);

  const formal = source.status === "ready" ? source.evidence : [];
  const draft = readCachedAnswers();
  const rows = points.map((point) => {
    const evidence = masteryEvidence(point.id, formal);
    // 知识树里没有任何取证来源的点：这关还拿不到证据，如实说，不让学生白等。
    const sourced = point.evidenceSources.length > 0;
    const pendingSync = !evidence && newestEvidence(point.id, draft)?.kind === "answer";
    const unknown =
      !evidence &&
      source.status === "ready" &&
      source.answersMissing &&
      point.evidenceSources.some((item) => item.kind === "observationQuestion");
    const state =
      source.status !== "ready"
        ? source.status
        : unknown
          ? "answerUnavailable"
          : sourced
            ? evidenceState(evidence)
            : "unsourced";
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
          {source.status === "loading" && "正在读取学习记录…"}
          {source.status === "unavailable" && "暂时读不到学习记录。请重新打开课堂后再试。"}
          {source.status === "ready" &&
            (source.answersMissing
              ? "作答记录暂不可用，已读到的练习证据列在下方。"
              : sourcedCount === 0
                ? "回顾这一课学到的知识。"
                : `已在作答或练习中用到 ${evidenced} / ${sourcedCount} 个知识点。`)}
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
              {stateLabels[state]}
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
            {pendingSync && source.status === "ready" && (
              <small className="knowledge-terms">这条作答正在同步。</small>
            )}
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
    const title = evidence.lessonId ? lessonTitle(evidence.lessonId) : "练习";
    return `来自「${title}」这次检查 · ${when}`;
  }
  return `来自观察题作答 · ${when}`;
}
