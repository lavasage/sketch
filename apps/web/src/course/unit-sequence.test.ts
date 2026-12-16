import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { coverOf } from "./collection";
import { describe, expect, it } from "vitest";
import { exercisePlans } from "../exercises/plan";
import { sketchLecture } from "../i18n/sketch-lecture-zh-CN";
import { isReferenceId, referencePlate } from "./classroom-references";
import { imageForCourseImage, findUnit, openLessonIds, units } from "./course-data";
import { adjacentPage, learnPages, pagePosition, pagesForUnit, predictOf, stepIds } from "./unit-sequence";

describe("八个单元的课程页序", () => {
  it("课程固定八个单元和三个环节", () => {
    expect(units).toHaveLength(8);
    expect(stepIds).toEqual(["learn", "practice", "gain"]);
  });

  it.each(units)("$id 有二至四页完整图文与互动，接入单页实练和收获", (unit) => {
    const learn = learnPages(unit);
    expect(learn.length).toBeGreaterThanOrEqual(2);
    expect(learn.length).toBeLessThanOrEqual(4);
    const { readings, question, predict } = unit.steps.learn;
    expect(learn.flatMap((page) => page.kind === "reading" ? [page.item] : [])).toEqual(readings);
    for (const item of readings) {
      expect([item.title, item.lead, item.tip].every((text) => text.trim())).toBe(true);
      expect(item.sections.length).toBeGreaterThanOrEqual(2);
      expect(item.sections.every(({ title, body }) => title.trim() && body.trim())).toBe(true);
      expect(item.plates.length).toBeGreaterThan(0);
      for (const plate of item.plates) {
        expect(plate.caption.trim()).not.toBe("");
        expect("reference" in plate ? isReferenceId(plate.reference!) : Boolean(plate.image)).toBe(true);
      }
    }
    const interactive = learn.slice(readings.length).map((page) => page.kind);
    const observation = ["perspective", "material"].includes(unit.id) ? ["observation"] : [];
    expect(interactive).toEqual(["question", ...observation, ...(predict ? ["predict"] : [])]);
    expect([question.prompt, question.explain, ...question.options].every((text) => text.trim())).toBe(true);
    expect(pagesForUnit(unit)).toEqual([...learn, { step: "practice" }, { step: "gain" }]);
    expect(Object.keys(unit.steps)).toEqual(["learn", "practice", "gain"]);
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

  it("走进画室从素描分类读到观察位置，作答后记下预测再练习", () => {
    const unit = findUnit("studio")!;
    const pages = learnPages(unit);
    expect(pages.map((p) => p.kind)).toEqual(["reading", "reading", "question", "predict"]);
    expect(unit.steps.learn.question.explain).toContain("先猜");
    expect(predictOf(unit)?.transition).toContain("从正面、右侧和上方观察");
  });

  it("每张原有名作和结构细节都能在对应单元的讲义中打开", () => {
    const references: Record<string, string[]> = {
      studio: ["VIEW-01"], composition: ["CMP-01", "CMP-02"], perspective: ["PER-01", "PER-02", "PER-03"],
      structure: ["structure-axis.svg"], light: ["LGT-04", "LGT-03"], space: ["SPC-01", "SPC-02"], creation: ["PRC-01"],
    };
    for (const [id, required] of Object.entries(references)) {
      const plates = findUnit(id)!.steps.learn.readings.flatMap((item) => item.plates.map(p => "reference" in p ? p.reference : p.image));
      expect(plates).toEqual(expect.arrayContaining(required));
      if (id === "structure") {
        expect(plates).toEqual(expect.arrayContaining(["structure-jar-rim-close.svg", "structure-book-detail-close.svg"]));
      }
    }
  });

  it("课件、观察题和切换图不重复使用同一幅作品", () => {
    const images = units.flatMap(({steps: {learn}}) => [
      ...learn.readings.flatMap(reading => reading.plates.map(plate => "reference" in plate ? plate.reference : plate.image)),
      ...("images" in learn.question ? learn.question.images ?? [] : [learn.question.image]),
      learn.predict?.image,
    ]).filter(Boolean);
    for (const lecture of [sketchLecture.material, sketchLecture.perspective]) {
      images.push(...lecture.observations.map(item => item.image));
    }
    const sources = units.map(coverOf);
    for (const name of images) {
      if (name) sources.push(isReferenceId(name) ? referencePlate(name).src : imageForCourseImage(name)!);
    }
    const seen = new Map<string, string>();
    for (const src of sources) {
      const file = new URL("../../public/" + src.slice(import.meta.env.BASE_URL.length), import.meta.url);
      const hash = createHash("sha256").update(readFileSync(file)).digest("hex");
      expect(seen.get(hash), src).toBeUndefined();
      seen.set(hash, src);
    }
  });

  it("只开放已编入实练的关卡", () => {
    expect(openLessonIds).toEqual(exercisePlans.map((plan) => plan.lessonId));
    expect(openLessonIds).not.toContain("light-02-rembrandt-key");
  });
});
