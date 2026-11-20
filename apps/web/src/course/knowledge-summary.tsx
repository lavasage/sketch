import { useEffect, useState } from "react";
import { listHomework, requestLocal } from "../blender-classroom-live";
import {
  evidenceFromHomework,
  evidenceState,
  lessonTitle,
  listEvidence,
  newestEvidence,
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
 * 正式计数只认本机连接器里的作业记录（带判分项明细，由 `GET /homework?lessonId=` 读出），
 * 与浏览器里的记录无关：清缓存或换浏览器读到的结果一致。
 * 浏览器里有、连接器还没读回的记录只作为「待同步」提示，不计入正式结果。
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
      .then(() => Promise.all(lessons.map((lessonId) => listHomework(lessonId, { strict: true }))))
      .then((lists) => {
        if (active) setSource({ status: "ready", evidence: evidenceFromHomework(lists.flat()) });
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
    const pendingSync = !evidence && newestEvidence(point.id, draft) !== undefined;
    return { point, evidence, state: evidenceState(evidence), pendingSync };
  });
  const evidenced = rows.filter((row) => row.state === "evidenced").length;

  return (
    <section className="knowledge-summary" aria-labelledby={`knowledge-title-${unitId}`}>
      <header>
        <h3 id={`knowledge-title-${unitId}`}>知识点与证据</h3>
        <p>
          {source.status === "loading" && "正在从本机连接器读取……"}
          {source.status === "unavailable" &&
            "暂时读不到本机连接器的记录，证据数量先不计。请确认连接器在运行，再刷新本页。"}
          {source.status === "ready" &&
            `已取证 ${evidenced}/${points.length}。只认连接器里带来源的记录：练习看判分项，「看」看作答。`}
        </p>
      </header>
      <ul>
        {rows.map(({ point, evidence, state, pendingSync }) => (
          <li key={point.id} data-state={source.status === "ready" ? state : "pending"}>
            <strong>{point.title}</strong>
            <span className="knowledge-state">
              {source.status !== "ready"
                ? "待读回"
                : state === "evidenced"
                  ? "已取证"
                  : state === "attempted"
                    ? "做过，还没过关"
                    : "还没有证据"}
            </span>
            <small>{describe(evidence)}</small>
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
