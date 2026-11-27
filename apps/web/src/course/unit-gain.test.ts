import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { findPlan } from "../exercises/plan";
import { findSkill, findUnit, openDoLevels, units } from "./course-data";
import { knowledgeUnitFor } from "./knowledge-tree";
import type { Progress } from "./progress";
import { UnitGain } from "./unit-gain";

const empty: Progress = { completedUnits: [], passedLessons: [], ledger: [], stageIndex: -1 };

it("每课收获同屏提供本课小结、练习、工具和素描知识", () => {
  for (const unit of units) {
    const html = renderToStaticMarkup(createElement(UnitGain, { unit, progress: empty }));
    expect(html).toContain(unit.steps.gain.takeaway);
    const curriculum = knowledgeUnitFor(unit.id)!;
    expect(html).toContain(curriculum.example.caption);
    expect(html).toContain("<img");
    for (const point of curriculum.points) {
      expect(html).toContain(point.title);
      expect(html).toContain(point.method);
    }
    const levels = openDoLevels(unit);
    for (const id of levels) expect(html).toContain(findPlan(id)!.title);
    for (const id of unit.steps.gain.skills) expect(html).toContain(findSkill(id)!.name);
    expect(html).toContain(`已通过 0 / ${levels.length} 项练习`);
    expect(html.includes('href="#/portfolio"')).toBe(unit.id !== "creation");
  }
});

it("只统计本课通过的练习，区分工具账本与成图归档", () => {
  const unit = findUnit("creation")!;
  const progress = {
    ...empty,
    passedLessons: ["creation-01", "material-01-value"],
    completedUnits: ["creation"],
    ledger: [{ capabilityId: "file.save", status: "proficient" }],
  };
  const html = renderToStaticMarkup(createElement(UnitGain, { unit, progress }));
  expect(html).toContain("已通过 1 / 1 项练习");
  expect(html).toContain("成图已归档");
  expect(html).toContain("练得熟练");
  expect(html).not.toContain("创作文件已归档");
  const noFinal = renderToStaticMarkup(createElement(UnitGain, { unit, progress: empty }));
  expect(noFinal).not.toContain("已归档");
});

it("断开时不把未读取的练习和工具显示为空成绩", () => {
  const unit = findUnit("studio")!;
  const html = renderToStaticMarkup(
    createElement(UnitGain, { unit, progress: { ...empty, ledger: undefined, unavailable: true } }),
  );
  expect(html).toContain("记录暂不可用");
  expect(html).not.toContain("已通过 0");
  expect(html).not.toContain("暂无记录");
});

it("工具账本单独离线时仍可查看本课正式成绩", () => {
  const unit = findUnit("studio")!;
  const html = renderToStaticMarkup(
    createElement(UnitGain, {
      unit,
      progress: { ...empty, passedLessons: ["studio-02-identify"], ledger: undefined },
    }),
  );
  expect(html).toContain("已通过 1 / 1 项练习");
  expect(html).toContain("记录暂不可用");
  expect(html).not.toContain("暂无记录");
});
