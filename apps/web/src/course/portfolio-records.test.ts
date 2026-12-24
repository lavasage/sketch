import { describe, expect, it } from "vitest";
import type { HomeworkEntry } from "../blender-classroom-live";
import { practiceStyleGroup, styleFromRecord } from "./practice-styles";
import { findUnit } from "./course-data";
import {
  checkFrame,
  earlierFrame,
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
  it("透视重试按最后一次检查恢复勾选和续练位置", () => {
    const lessonId = "perspective-03-pitch";
    const pass = { ...base, lessonId, stepId: lessonId };
    const fail = { ...pass, passed: false };
    expect(lessonPassed(lessonId, [fail, pass])).toBe(false);
    expect(lessonPassed(lessonId, [pass, fail, pass])).toBe(true);
    expect(nextPracticeStep(findUnit("perspective")!, ["perspective-01-face", "perspective-02-corner"], [fail, pass])?.index).toBe(2);
  });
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
      title: "环绕观察，再切到前视图",
    });
    expect(nextPracticeStep(studio, [base.lessonId], [base])).toBeUndefined();
  });
  it("缺少可读结业作品时可重新进入提交步", () => {
    const creation = findUnit("creation")!;
    const rows = ["submit"].map((stepId) => ({
      ...base,
      lessonId: "creation-01",
      stepId,
    }));
    expect(nextPracticeStep(creation, [], rows)?.index).toBe(0);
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

it("点光对照只取同次记录的基准图，不拿失败的面光或其他副本替代", () => {
  const base = {lessonId:"light-04-kinds", stepId:"light-04-kinds", attemptId:"a", passed:false,
    commandId:"point", pointShadowCommandId:"point", at:"2026-01-01", homeworkId:"1", frameUrl:"hard"};
  const wrong = {...base, commandId:"wrong", at:"2026-01-02", homeworkId:"2", frameUrl:"wrong"};
  const final = {...base, commandId:"soft", at:"2026-01-03", homeworkId:"3", frameUrl:"soft", passed:true};
  expect(earlierFrame(final,[wrong,base])).toBe(base);
  expect(earlierFrame(final,[wrong,{...base,attemptId:"b"}])).toBeUndefined();
});
