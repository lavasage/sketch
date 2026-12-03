import { describe, expect, it } from "vitest";
import type { HomeworkEntry } from "../blender-classroom-live";
import { practiceStyleGroup, styleFromRecord } from "./practice-styles";
import { findUnit } from "./course-data";
import {
  checkFrame,
  earlierFrame,
  graduationSource,
  coverOf,
  lessonPassed,
  nextPracticeStep,
  orderedWork,
} from "./portfolio-records";

const base: HomeworkEntry = {
  homeworkId: "whole",
  attemptId: "original",
  lessonId: "studio-02-identify",
  commandId: "whole",
  score: 1,
  stars: 3,
  passed: true,
  savedAt: "2026-11-01",
  imageState: "ready",
  image: { url: "/archived.png", width: 800, height: 600, bytes: 50000 },
};

describe("画册按本课原始作业归属取证", () => {
  it("旧整关成绩可回看，跨尝试的单步记录不能拼成整关", () => {
    const steps = ["select", "front", "side", "top"].map((stepId) => ({ ...base, stepId }));
    expect(lessonPassed(base.lessonId, [base])).toBe(true);
    expect(lessonPassed(base.lessonId, steps.slice(1))).toBe(false);
    expect(lessonPassed(base.lessonId, steps)).toBe(true);
    expect(
      lessonPassed(base.lessonId, [{ ...steps[0]!, attemptId: "other" }, ...steps.slice(1)]),
    ).toBe(false);
  });
  it("最新缺图或损坏时保留旧作业的日期和成绩，拒绝其他单元", () => {
    const latest = { ...base, homeworkId: "newest", savedAt: "2026-11-05", image: null };
    const broken = { ...base, homeworkId: "broken", savedAt: "2026-11-03", frameUrl: "/lost.png" };
    const wrong = { ...base, lessonId: "space-05-finish" };
    const rows = orderedWork(findUnit("studio")!, [wrong, base, latest, broken]);
    expect(rows).toEqual([latest, broken, base]);
    expect(coverOf(rows, new Set())).toBe(broken);
    expect(coverOf(rows, new Set(["/lost.png"]))).toBe(base);
    expect(coverOf([], new Set())).toBeUndefined();
  });
  it("结业要有同次提交的两份成品，预览或过程成绩都不能计为毕业", () => {
    const final = {
      ...base,
      lessonId: "creation-01",
      stepId: "submit",
      creation: { theme: "午后", renderUrl: "/final.png", projectUrl: "/final.blend" },
    };
    expect(lessonPassed(final.lessonId, [{ ...final, stepId: "compose" }])).toBe(false);
    expect(
      lessonPassed(final.lessonId, [
        { ...final, creation: { theme: "午后", renderUrl: "/final.png" } },
      ]),
    ).toBe(false);
    expect(lessonPassed(final.lessonId, [final])).toBe(true);
    expect(coverOf([{ ...final, stepId: "compose" }, final], new Set())).toBe(final);
  });
});

describe("下一项练习来自实际成绩", () => {
  const studio = findUnit("studio")!;
  it("只继承本次尝试，优先回到其缺少的步骤", () => {
    const latest = { ...base, attemptId: "latest", stepId: "select", savedAt: "2026-11-05" };
    expect(nextPracticeStep(studio, [], [latest, { ...base, stepId: "front" }])).toMatchObject({
      index: 1,
      title: "切到前视图",
    });
    expect(nextPracticeStep(studio, [base.lessonId], [base])).toBeUndefined();
  });
  it("缺少可读结业作品时可重新进入提交步", () => {
    const creation = findUnit("creation")!;
    const rows = ["theme", "compose", "contrast", "submit"].map((stepId) => ({
      ...base,
      lessonId: "creation-01",
      stepId,
    }));
    expect(nextPracticeStep(creation, [], rows)?.index).toBe(3);
  });
});

it("前后只取同一关同步骤的本人原图，优先同一工程的失败修正", () => {
  const row = (n: number, passed: boolean, fields: Partial<HomeworkEntry> = {}) =>
    checkFrame({
      ...base,
      homeworkId: String(n),
      stepId: "side",
      passed,
      frameUrl: `/photo/${n}`,
      savedAt: new Date(n * 1000).toISOString(),
      ...fields,
    });
  const current = row(10, true);
  const earlier = row(2, false);
  const wrong = [
    row(9, false, { stepId: "top" }),
    row(8, false, { lessonId: "another" }),
    row(7, false, { available: false }),
    row(6, false, { frameUrl: null }),
    current,
  ];
  expect(earlierFrame(current, wrong)).toBeUndefined();
  expect(earlierFrame(current, [...wrong, row(4, true), earlier])).toBe(earlier);
  expect(earlierFrame(current, [row(4, true)])?.frameUrl).toBe("/photo/4");
  expect(earlierFrame(current, [row(5, true, { attemptId: "redone" })])?.frameUrl).toBe("/photo/5");
});

it.each([
  ["composition-01-how-big", "balanced", ["open", "full"]],
  ["composition-02-where", "center", ["left", "right"]],
  ["light-06-real-source", "window", ["desk-lamp"]],
  ["light-07-contrast", "soft", ["strong"]],
] as const)("%s 只配对同作同机位下的两种风格，换回后仍可对照", (lessonId, initial, choices) => {
  const group = practiceStyleGroup(lessonId)!;
  expect(group.options[0]?.id).toBe(initial);
  const record = (id: string, n: number, fields: Partial<HomeworkEntry> = {}) => checkFrame({
    ...base, lessonId, stepId: lessonId, intentId: group.options.find(o => o.id === id)!.intent,
    homeworkId: String(n), frameUrl: `/photo/${n}`, cameraView: "fixed", savedAt: new Date(n * 1000).toISOString(), ...fields,
  });
  for (const id of choices) {
    const first = record(initial, 1);
    const alternative = record(id, 5);
    const again = record(initial, 10);
    const mismatched = [record(id, 4, { cameraView: "moved" }), record(id, 3, { attemptId: "other" })];
    expect(earlierFrame(alternative, mismatched)).toBeUndefined();
    expect(earlierFrame(alternative, [first, ...mismatched])).toBe(first);
    expect(earlierFrame(again, [alternative, record(initial, 9)])).toBe(alternative);
    expect(styleFromRecord(lessonId, alternative.intentId)?.id).toBe(id);
    const legacy = checkFrame({ ...base, lessonId, frameUrl: "/old-original.png" });
    expect(legacy.frameUrl).toBe("/old-original.png");
    expect(earlierFrame(alternative, [legacy])).toBeUndefined();
  }
  expect(styleFromRecord(lessonId, "unknown")).toBeUndefined();
  expect(styleFromRecord(lessonId, undefined)).toBeUndefined();
});

it("结业来源仅认创建该副本时固定的空间收尾作业编号", () => {
  const source = {
    ...base,
    homeworkId: "older",
    lessonId: "space-05-finish",
    stepId: "space-05-finish",
  };
  const final = {
    ...base,
    lessonId: "creation-01",
    stepId: "submit",
    creation: {
      sourceHomeworkId: source.homeworkId,
      renderUrl: "/final.png",
      projectUrl: "/final.blend",
    },
  };
  expect(graduationSource(final, [{ ...source, homeworkId: "latest" }, source])).toBe(source);
  expect(
    graduationSource(final, [
      { ...source, passed: false },
      { ...source, stepId: "partial" },
    ]),
  ).toBeUndefined();
  expect(
    graduationSource(
      { ...final, creation: { renderUrl: "/final.png", projectUrl: "/final.blend" } },
      [source],
    ),
  ).toBeUndefined();
});
