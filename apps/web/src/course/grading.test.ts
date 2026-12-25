import { describe, expect, it } from "vitest";
import type { HomeworkEntry } from "../blender-classroom-live";
import { bandForScore100, bandLabel, computeThreeMetrics, resolveEffectiveStepGrade } from "./grading";

function row(id: string, savedAt: string, overrides: Partial<HomeworkEntry> = {}): HomeworkEntry {
  return {
    homeworkId: id,
    commandId: `cmd-${id}`,
    attemptId: "att-1",
    lessonId: "composition-00-place",
    stepId: "place",
    score: 0.8,
    score100: 80,
    stars: 0,
    gradeStatus: "graded",
    passed: true,
    savedAt,
    imageState: "ready",
    image: null,
    ...overrides,
  };
}

describe("百分制五档等级、三独立指标与成绩生效规则", () => {
  it("按 60 分为界划分五档等级名称", () => {
    expect(bandLabel(bandForScore100(95))).toBe("充分达成");
    expect(bandLabel(bandForScore100(82))).toBe("较好达成");
    expect(bandLabel(bandForScore100(65))).toBe("基本达成");
    expect(bandLabel(bandForScore100(48))).toBe("尚未达成");
    expect(bandLabel(bandForScore100(null))).toBe("暂无法评价");
  });

  it("教师复核覆盖该次自动评分；学生随后重新修改提交后以新提交生效并保留历史复核", () => {
    const first = row("hw-1", "2026-12-25T01:00:00Z", {
      score: 0.4,
      score100: 40,
      passed: false,
      teacherReview: { score100: 88, comment: "替代建模方式合理，比例准确", reviewedAt: "2026-12-25T01:10:00Z" },
    });
    const reviewed = resolveEffectiveStepGrade([first]);
    expect(reviewed?.score100).toBe(88);
    expect(reviewed?.source).toBe("teacher");
    expect(reviewed?.label).toBe("较好达成");

    const revised = row("hw-2", "2026-12-25T02:00:00Z", { score: 0.94, score100: 94, passed: true });
    const afterRevision = resolveEffectiveStepGrade([first, revised]);
    expect(afterRevision?.score100).toBe(94);
    expect(afterRevision?.source).toBe("auto");
    expect(afterRevision?.priorTeacherReview?.score100).toBe(88);
  });

  it("最新提交暂无法评价时，不覆盖此前已有有效成绩", () => {
    const first = row("hw-1", "2026-12-25T01:00:00Z", { score: 0.78, score100: 78 });
    const ungraded = row("hw-2", "2026-12-25T02:00:00Z", {
      score: 0,
      score100: null,
      gradeStatus: "ungraded",
      ungradedReason: "自定义网格暂无法自动测量",
    });
    const resolved = resolveEffectiveStepGrade([first, ungraded]);
    expect(resolved?.score100).toBe(78);
    expect(resolved?.latestUngraded).toBe(true);
    expect(resolved?.ungradedReason).toContain("自定义网格");
  });

  it("独立计算学习进度、教学目标达成度与评价覆盖率，避免局部高分误导", () => {
    const entries = [
      row("hw-1", "2026-12-25T01:00:00Z", { lessonId: "u1", stepId: "s1", score100: 96 }),
      row("hw-2", "2026-12-25T01:05:00Z", {
        lessonId: "u1",
        stepId: "s2",
        score: 0,
        score100: null,
        gradeStatus: "ungraded",
      }),
    ];
    const m = computeThreeMetrics(entries, 10);
    expect(m.progressPct).toBe(20);
    expect(m.attemptedSteps).toBe(2);
    expect(m.attainmentScore).toBe(96);
    expect(m.attainmentLabel).toBe("充分达成");
    expect(m.coveragePct).toBe(10);
    expect(m.gradedSteps).toBe(1);
  });
});
