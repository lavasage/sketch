import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { findSkill, units } from "./course-data";
import { UnitGain } from "./unit-gain";
import glossary from "../../../../curriculum/course/glossary.json";

it("每章总结离线仍可读，不展示成绩、凭据或点评", () => {
  expect(Object.keys(glossary)).toEqual(units.map((unit) => unit.id));
  for (const unit of units) {
    const html = renderToStaticMarkup(
      createElement(UnitGain, {
        unit,
        progress: {
          completedUnits: [],
          passedLessons: [],
          stageIndex: -1,
          ledger: undefined,
          unavailable: true,
        },
      }),
    );
    expect(html).toContain("本课知识清单");
    expect(html).toContain("本课工具清单");
    expect(html).toContain('href="#/portfolio/collection"');
    expect(html).toContain("准备工具");
    expect(html).not.toMatch(/已通过|待巩固|学习凭据|知识回顾|回看我的|gain-example|暂无记录/);
    const terms = glossary[unit.id as keyof typeof glossary];
    expect(terms.length).toBeGreaterThan(0);
    for (const [term, meaning] of terms) {
      expect(term && meaning).toBeTruthy();
      expect(html).toContain("<strong>" + term + "</strong><span>" + meaning + "</span>");
    }
    const gain = unit.steps.gain;
    for (const id of [...gain.skills, ...(gain.optionalSkills ?? [])]) {
      const skill = findSkill(id)!;
      expect(html).toContain("<strong>" + skill.name + "</strong><span>" + skill.keys + "</span>");
    }
  }
});
