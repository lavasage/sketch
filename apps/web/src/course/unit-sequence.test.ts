import { describe, expect, it } from "vitest";
import { exercisePlans } from "../exercises/plan";
import { findUnit, openLessonIds, units } from "./course-data";
import { adjacentPage, learnPages, pagePosition, pagesForUnit, predictOf, stepIds } from "./unit-sequence";

describe("八个单元的课程页序", () => {
  it("课程固定八个单元和三个环节", () => {
    expect(units).toHaveLength(8);
    expect(stepIds).toEqual(["learn", "practice", "gain"]);
  });

  it.each(units)("$id 依次保留所有学习内容、一个实练工作区和一个收获页", (unit) => {
    const learn = learnPages(unit);
    const readings = unit.steps.learn.readings;
    expect(learn.slice(0, readings.length).map((p) => p.kind === "reading" && p.item)).toEqual(
      readings,
    );
    expect(learn[readings.length]?.kind).toBe("question");
    expect(Object.keys(unit.steps)).toEqual(["learn", "practice", "gain"]);
    expect(pagesForUnit(unit)).toEqual([...learn, { step: "practice" }, { step: "gain" }]);
    expect(unit.steps.gain.takeaway.trim()).not.toBe("");
    const positions = [
      ...learn.map((_, page) => ({ step: "learn" as const, page })),
      { step: "practice" as const, page: 0 },
      { step: "gain" as const, page: 0 },
    ];
    for (const [index, { step, page }] of positions.entries()) {
      const label = step === "learn" ? `学 · 第 ${page + 1} / ${learn.length} 页`
        : step === "practice" ? "练 · 本课实操" : "得 · 本课收获";
      expect(pagePosition(unit, step, page)).toEqual({ current: index + 1, total: positions.length, label });
      expect(adjacentPage(unit, step, page, -1)).toEqual(positions[index - 1]);
      expect(adjacentPage(unit, step, page, 1)).toEqual(positions[index + 1]);
    }
  });

  it("走进画室从素描定义读到观察位置，作答后记下预测再练习", () => {
    const unit = findUnit("studio")!;
    const pages = learnPages(unit);
    expect(pages.map((p) => (p.kind === "reading" ? p.item.title : p.kind))).toEqual([
      "素描的定义",
      "素描的分类",
      "素描与速写",
      "为什么学素描",
      "在画室里找一个观察位置",
      "question",
      "predict",
    ]);
    expect(pages[2]).toMatchObject({ item: { image: null }, references: [] });
    expect(pages[4]).toMatchObject({ item: { image: null }, references: ["VIEW-01"] });
    expect(unit.steps.learn.question.explain).toContain("先猜");
    expect(predictOf(unit)?.transition).toContain("从正面、右侧和上方观察");
  });

  it("构图保留两张画例，明暗在理论页对照三大面，结构双图保留口沿和书脊细节", () => {
    const composition = findUnit("composition")!;
    expect(learnPages(composition).slice(1)).toEqual([
      { step: "learn", kind: "question" },
      { step: "learn", kind: "reference", title: "观察留白与视觉落点", ids: ["CMP-01", "CMP-02"] },
    ]);
    expect(composition.steps.learn.question.explain).toContain("两幅名作");
    const light = learnPages(findUnit("light")!);
    expect(light.at(-2)).toMatchObject({
      item: { title: "三大面与投影" },
      references: ["LGT-04", "LGT-03"],
    });
    expect(light.at(-1)).toEqual({ step: "learn", kind: "question" });
    const structure = learnPages(findUnit("structure")!);
    expect(structure[2]).toMatchObject({
      item: {
        examples: [
          { image: "structure-jar-rim-close.svg" },
          { image: "structure-book-detail-close.svg" },
        ],
      },
    });
  });

  it("只开放已编入实练的关卡", () => {
    expect(openLessonIds).toEqual(exercisePlans.map((plan) => plan.lessonId));
    expect(openLessonIds).not.toContain("light-02-rembrandt-key");
  });
});
