import { knowledgeState, latestEvidence, lessonTitle, type KnowledgeEvidence } from "./knowledge";
import { pointsForUnit } from "./knowledge-tree";
import "./knowledge.css";

/**
 * 「得」步里的知识点与证据：只列课程包声明的知识点，
 * 状态只分三档——已取证／做过还没过关／还没有证据；来源写清是哪次检查或哪道题。
 */
export function KnowledgeSummary({ unitId }: { unitId: string }) {
  const points = pointsForUnit(unitId);
  if (points.length === 0) return null;

  const rows = points.map((point) => ({
    point,
    evidence: latestEvidence(point.id),
    state: knowledgeState(point.id),
  }));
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
