import { useEffect, useState } from "react";
import { listHomework, requestLocal } from "../blender-classroom-live";
import {
  evidenceFromAnswers,
  evidenceFromHomework,
  evidenceState,
  lessonTitle,
  listAnswers,
  listEvidence,
  lookQuestionId,
  newestEvidence,
  recordAnswerEvidence,
  type KnowledgeEvidence,
} from "./knowledge";
import { lessonIdsForUnit, pointsForUnit } from "./knowledge-tree";
import "./knowledge.css";

type Source =
  | { status: "loading" }
  | { status: "ready"; evidence: KnowledgeEvidence[] }
  | { status: "unavailable" };

/**
 * 「得」步里的知识点与证据。
 * 正式计数只认本机连接器里的记录：练习来自作业（`GET /homework?lessonId=` 带判分项明细），
 * 「看」来自作答（`GET /answers?unitId=`）。
 * 与浏览器缓存无关：清缓存或换浏览器读到的结果一致；本机有、连接器没有的只作「待同步」提示。
 */
export function KnowledgeSummary({ unitId }: { unitId: string }) {
  const points = pointsForUnit(unitId);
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
          // 「看」的作答也是正式来源：连接器里有记录就按它算，不受本机缓存影响。
          listAnswers(unitId),
        ]),
      )
      .then(([lists, answers]) => {
        if (!active) return;
        // 连接器里没有、本机有的首答：补发一次，让它在下次读回时成为正式记录。
        // 只补发本机已有的那条（首答），不会把后来的改选带上，也不会重复作答。
        const cached = listEvidence().find(
          (entry) => entry.kind === "answer" && entry.questionId === lookQuestionId(unitId),
        );
        const resend =
          answers !== undefined &&
          answers.length === 0 &&
          typeof cached?.choice === "number" &&
          typeof cached?.answer === "number"
            ? recordAnswerEvidence({
                unitId,
                choice: cached.choice,
                answer: cached.answer,
                at: cached.at,
              })
            : Promise.resolve();
        return resend.then(() =>
          listAnswers(unitId).then((fresh) => {
            if (!active) return;
            const evidence = [
              ...evidenceFromHomework(lists.flat()),
              ...evidenceFromAnswers(unitId, fresh ?? answers ?? []),
            ];
            setSource({ status: "ready", evidence });
          }),
        );
      })
      .catch(() => {
        if (active) setSource({ status: "unavailable" });
      });
    return () => {
      active = false;
    };
  }, [unitId]);

  if (points.length === 0) return null;

  const formal = source.status === "ready" ? source.evidence : [];
  const draft = listEvidence();
  const rows = points.map((point) => {
    const evidence = newestEvidence(point.id, formal);
    // 知识树里没有任何取证来源的点：这关还拿不到证据，如实说，不让学生白等。
    const sourced = point.evidenceSources.length > 0;
    const pendingSync = sourced && !evidence && newestEvidence(point.id, draft) !== undefined;
    return { point, evidence, sourced, state: evidenceState(evidence), pendingSync };
  });
  const evidenced = rows.filter((row) => row.state === "evidenced").length;
  const sourcedCount = rows.filter((row) => row.sourced).length;

  return (
    <section className="knowledge-summary" aria-labelledby={`knowledge-title-${unitId}`}>
      <header>
        <h3 id={`knowledge-title-${unitId}`}>知识点与证据</h3>
        <p>
          {source.status === "loading" && "正在从本机连接器读取……"}
          {source.status === "unavailable" &&
            "暂时读不到本机连接器的记录，证据数量先不计。请确认连接器在运行，再刷新本页。"}
          {source.status === "ready" &&
            (sourcedCount === 0
              ? "这一单元还没有接入取证：知识点先列在这里，等课程补上取证来源后才会计数。"
              : sourcedCount === points.length
                ? `已取证 ${evidenced}/${points.length}。只认连接器里带来源的记录：练习看判分项，「看」看作答。`
                : `已取证 ${evidenced}/${sourcedCount}（本单元共 ${points.length} 个知识点，其中 ${points.length - sourcedCount} 个还没有接入取证来源）。`)}
        </p>
      </header>
      <ul>
        {rows.map(({ point, evidence, sourced, state, pendingSync }) => (
          <li
            key={point.id}
            data-state={source.status === "ready" ? (sourced ? state : "unsourced") : "pending"}
          >
            <strong>{point.title}</strong>
            <span className="knowledge-state">
              {source.status !== "ready"
                ? "待读回"
                : !sourced
                  ? "还没接入取证"
                  : state === "evidenced"
                    ? "已取证"
                    : state === "attempted"
                      ? "做过，还没过关"
                      : "还没有证据"}
            </span>
            <small>
              {sourced ? describe(evidence) : "这个知识点还没有取证来源，等课程补上后自动记录。"}
            </small>
            {evidence?.kind === "score" && evidence.terms && evidence.terms.length > 0 && (
              <small className="knowledge-terms">
                判分项：
                {evidence.terms
                  .map((term) => `${term.id} ${Math.round(term.hit * 100)}%`)
                  .join(" · ")}
              </small>
            )}
            {pendingSync && source.status === "ready" && (
              <small className="knowledge-terms">本机有记录，尚未同步到连接器，暂不计入。</small>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function describe(evidence: KnowledgeEvidence | undefined) {
  if (!evidence) return "完成对应练习，或答对「看」的题目后自动记录。";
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
  return `来自「看」的作答 · ${when}`;
}
