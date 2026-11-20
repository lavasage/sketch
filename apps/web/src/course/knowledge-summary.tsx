import { useEffect, useState } from "react";
import { listHomework } from "../blender-classroom-live";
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

/**
 * 「得」步里的知识点与证据。
 * 正式来源是本机连接器的作业记录（带判分项明细，由 `GET /homework?lessonId=` 读出）；
 * 本机记录只作缓存与「看」作答的草稿，同一知识点取最近一条。
 * 状态只分三档——已取证／做过还没过关／还没有证据；来源写清是哪次检查或哪道题。
 */
export function KnowledgeSummary({ unitId }: { unitId: string }) {
  const points = pointsForUnit(unitId);
  const [remote, setRemote] = useState<KnowledgeEvidence[]>([]);

  useEffect(() => {
    let active = true;
    const lessons = lessonIdsForUnit(unitId);
    void Promise.all(lessons.map((lessonId) => listHomework(lessonId))).then((lists) => {
      if (active) setRemote(evidenceFromHomework(lists.flat()));
    });
    return () => {
      active = false;
    };
  }, [unitId]);

  if (points.length === 0) return null;

  const all = [...remote, ...listEvidence()];
  const rows = points.map((point) => {
    const evidence = newestEvidence(point.id, all);
    return { point, evidence, state: evidenceState(evidence) };
  });
  const evidenced = rows.filter((row) => row.state === "evidenced").length;

  return (
    <section className="knowledge-summary" aria-labelledby={`knowledge-title-${unitId}`}>
      <header>
        <h3 id={`knowledge-title-${unitId}`}>知识点与证据</h3>
        <p>
          已取证 {evidenced}/{points.length}。只认带来源的记录：练习看判分项，「看」看作答。
        </p>
      </header>
      <ul>
        {rows.map(({ point, evidence, state }) => (
          <li key={point.id} data-state={state}>
            <strong>{point.title}</strong>
            <span className="knowledge-state">
              {state === "evidenced"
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
