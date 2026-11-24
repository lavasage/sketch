import { describe, expect, it } from "vitest";
import { findUnit, openLessonIds } from "./course-data";
import { lookPages, pagesForUnit, plannedDoLessons, predictOf, readPages } from "./unit-sequence";

function titles(unitId: string) {
  return pagesForUnit(findUnit(unitId)!).map((page) => {
    if (page.step === "read") return `读:${page.title}`;
    if (page.step === "look")
      return `看:${page.kind}${page.kind === "reference" ? ":" + page.ids.join(",") : ""}`;
    if (page.step === "compare") return `比:${page.kind}`;
    if (page.step === "gain") return `得:${page.kind}`;
    return page.step;
  });
}

describe("前三单元页序", () => {
  it("走进画室：速写是纯文字，观察位置用参考图，预测夹在观察题和实练之间", () => {
    const unit = findUnit("studio")!;
    const read = readPages(unit);
    const sketch = read.find((page) => page.title === "素描与速写");
    expect(sketch).toMatchObject({ hasSlideImage: false, references: [] });
    expect(read.at(-1)).toMatchObject({
      title: "在画室里找一个观察位置",
      references: ["VIEW-01"],
      hasSlideImage: false,
    });
    expect(read[0]?.title).toBe("素描的定义");
    expect(titles("studio")).toEqual([
      "读:素描的定义",
      "读:素描的分类",
      "读:素描与速写",
      "读:为什么学素描",
      "读:在画室里找一个观察位置",
      "看:question",
      "看:predict",
      "do",
      "比:images",
      "得:tools",
      "得:knowledge",
    ]);
    expect(lookPages(unit).some((page) => page.kind === "observation")).toBe(false);
    expect(unit.steps?.look.explain).toContain("先猜");
    expect(predictOf(unit)?.transition).toContain("拍下三个位置");
  });

  it("构图：观察题后面是 CMP-01 与 CMP-02，没有 CMP-03，再进实练", () => {
    const unit = findUnit("composition")!;
    const look = lookPages(unit);
    expect(
      look.map((page) => (page.kind === "reference" ? page.ids.join(",") : page.kind)),
    ).toEqual(["question", "CMP-01,CMP-02"]);
    expect(unit.steps?.look.explain).toContain("两幅名作");
    expect(titles("composition").filter((item) => item.startsWith("看") || item === "do")).toEqual([
      "看:question",
      "看:reference:CMP-01,CMP-02",
      "do",
    ]);
  });

  it("明暗：三大面在读页，看里没有参考组和材质观察，观察题下一页就是实练", () => {
    const unit = findUnit("light")!;
    expect(readPages(unit).at(-1)).toMatchObject({
      title: "三大面与投影",
      references: ["LGT-04", "LGT-03"],
    });
    expect(lookPages(unit)).toEqual([{ step: "look", kind: "question" }]);
    expect(unit.steps?.look.explain).toContain("Blender");
    const order = titles("light");
    const lookAt = order.indexOf("看:question");
    expect(order[lookAt + 1]).toBe("do");
  });
});

describe("第四批练习页", () => {
  it("走进画室合为单页连贯实练，空间五关都能进", () => {
    expect(plannedDoLessons(findUnit("studio")!)).toEqual([]);
    expect(plannedDoLessons(findUnit("space")!)).toEqual([
      "space-01-layers",
      "space-02-overlap",
      "space-03-depth-of-field",
      "space-04-mark-layers",
      "space-05-finish",
    ]);
  });
});

describe("开放名单", () => {
  it("只从 steps.do 派生，doLater 的两关不算", () => {
    expect([...openLessonIds]).toEqual([
      "studio-01-walk-around",
      "composition-00-place",
      "composition-01-how-big",
      "composition-02-where",
      "structure-01-lamp-frame",
      "structure-02-jar",
      "structure-03-book",
      "structure-04-bull",
      "light-01-shadow-tile",
    ]);
  });
});
