import treeFile from "../../../../docs/design/course/knowledge-tree.json";

/**
 * 知识树来自课程包 `docs/design/course/knowledge-tree.json`，不在前端写死知识点。
 * 每个知识点声明自己的取证来源（`evidenceSources`）：
 * - `exerciseCriterion`：某关的判分项，criteria 里的项就是证据；
 * - `observationQuestion`：单元学习页的观察题，按题目 ID 与正确答案取证。
 */

export type EvidenceSource = {
  kind: "exerciseCriterion" | "observationQuestion" | string;
  levelId?: string;
  criteria?: string[];
};

export type KnowledgePoint = {
  id: string;
  title: string;
  method: string;
  referenceSlides?: number[];
  relatedSkillIds?: string[];
  evidenceSources: EvidenceSource[];
};

export type KnowledgeUnit = {
  unitId: string;
  title: string;
  phase?: string;
  example: { image: string; caption: string };
  points: KnowledgePoint[];
};

const knowledgeUnits: KnowledgeUnit[] = treeFile.units;

export function knowledgeUnitFor(unitId: string) {
  return knowledgeUnits.find((unit) => unit.unitId === unitId);
}

export function pointsForUnit(unitId: string): KnowledgePoint[] {
  return knowledgeUnitFor(unitId)?.points ?? [];
}

export function findKnowledgePoint(id: string): KnowledgePoint | undefined {
  for (const unit of knowledgeUnits) {
    const point = unit.points.find((entry) => entry.id === id);
    if (point) return point;
  }
  return undefined;
}

/** 某关判分项对应的知识点，连同该知识点采纳哪几项判分。 */
export function criteriaPointsForLesson(lessonId: string) {
  const result: Array<{ point: KnowledgePoint; criteria: string[] }> = [];
  for (const unit of knowledgeUnits) {
    for (const point of unit.points) {
      for (const source of point.evidenceSources) {
        if (source.kind === "exerciseCriterion" && source.levelId === lessonId) {
          result.push({ point, criteria: source.criteria ?? [] });
        }
      }
    }
  }
  return result;
}

/** 某单元声明了判分项的全部关卡 ID（去重，按知识树顺序）。证据区块据此拉取各关的作业。 */
export function lessonIdsForUnit(unitId: string): string[] {
  const ids: string[] = [];
  for (const point of pointsForUnit(unitId)) {
    for (const source of point.evidenceSources) {
      if (source.kind === "exerciseCriterion" && source.levelId && !ids.includes(source.levelId)) {
        ids.push(source.levelId);
      }
    }
  }
  return ids;
}

/** 单元学习页的观察题对应的知识点（目前一题对应本单元声明了 observationQuestion 的点）。 */
export function observationPointsForUnit(unitId: string): KnowledgePoint[] {
  return pointsForUnit(unitId).filter((point) =>
    point.evidenceSources.some((source) => source.kind === "observationQuestion"),
  );
}
