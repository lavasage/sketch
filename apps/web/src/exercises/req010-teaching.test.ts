import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  describeTermGuidance,
  evaluateAnnotateStatus,
  hasMissingObjectFailure,
  humanizeFeedback,
  validateAnnotateMarks,
} from "./exercise-page";
import { findPlan } from "./plan";
import type { CheckResult, ImageMark } from "./contracts";

describe("REQ-010 前端教学交互修复", () => {
  it("彻底移除网页端叠加在截图上的 2D 透视虚线 SVG 与串台图例", () => {
    const pageSource = readFileSync(resolve(import.meta.dirname, "exercise-page.tsx"), "utf8");
    const backendSource = readFileSync(resolve(import.meta.dirname, "backend.ts"), "utf8");

    expect(pageSource).not.toContain("strokeDasharray");
    expect(pageSource).not.toContain("ex-legend");
    expect(pageSource).not.toContain("image.overlay");
    expect(backendSource).not.toContain("vanishingOverlay");
    expect(backendSource).not.toContain("sampleOverlay");
  });

  it("03 透视一点透视补齐实机指引，并把 subject-cube 等开发术语转译为老师人话", () => {
    const plan = findPlan("perspective-01-face");
    expect(plan?.steps?.length).toBeGreaterThanOrEqual(2);
    expect(plan?.steps?.map((s) => `${s.title} ${s.goal}`).join(" ")).toContain("R Z");
    expect(plan?.steps?.map((s) => `${s.title} ${s.goal}`).join(" ")).toContain("蓝色纵深辅助线");

    const humanized = humanizeFeedback("快照缺少对象 subject-cube");
    expect(humanized).toContain("方盒");
    expect(humanized).not.toContain("subject-cube");
  });

  it("05 光影三大面未标完 4 处绝不能判通过或显示 100%，全部标完且主光到位才过关", () => {
    const plan = findPlan("light-04-three-planes");
    if (!plan) throw new Error("缺少 light-04-three-planes");

    const lightReadyResult: CheckResult = {
      homeworkId: "hw-1",
      checkedAt: "2026-11-25T00:00:00Z",
      score: {
        score: 1,
        passed: false,
        stars: 0,
        terms: [{ id: "side", label: "主光在侧面", hit: 1 }],
      },
      image: { state: "ready", url: "/mock.png" },
    };

    const atZero = evaluateAnnotateStatus(plan, lightReadyResult, 0);
    expect(atZero.passed).toBe(false);
    expect(atZero.verdict).toContain("已标 0/4");
    expect(atZero.verdict).toContain("亮面");
    expect(atZero.verdict).not.toContain("达到要求");
    expect(atZero.verdict).not.toContain("100%");

    const atOne = evaluateAnnotateStatus(plan, lightReadyResult, 1);
    expect(atOne.passed).toBe(false);
    expect(atOne.verdict).toContain("已标 1/4");
    expect(atOne.verdict).toContain("灰面");
    expect(atOne.verdict).not.toContain("达到要求");

    const atFour = evaluateAnnotateStatus(plan, lightReadyResult, 4);
    expect(atFour.passed).toBe(true);
    expect(atFour.verdict).toContain("达到要求");
    expect(atFour.verdict).toContain("4/4");
  });

  it("PQA 阻断 1：05 三大面无实机回图不催标亮面，四次错标在背景绝不判 100% 或通过", () => {
    const plan = findPlan("light-04-three-planes");
    if (!plan) throw new Error("缺少 light-04-three-planes");

    const noFrameResult: CheckResult = {
      homeworkId: "hw-no-frame",
      checkedAt: "2026-11-25T00:00:00Z",
      score: {
        score: 1,
        passed: false,
        stars: 0,
        terms: [{ id: "side", label: "主光在侧面", hit: 1 }],
      },
      image: { state: "missing" },
    };
    const noFrameStatus = evaluateAnnotateStatus(plan, noFrameResult, [], noFrameResult.image);
    expect(noFrameStatus.passed).toBe(false);
    expect(noFrameStatus.hasFrame).toBe(false);
    expect(noFrameStatus.verdict).toContain("还没拿到实机画面");
    expect(noFrameStatus.verdict).not.toContain("点出「亮面」");

    const readyResult: CheckResult = {
      ...noFrameResult,
      image: { state: "ready", url: "/mock.png" },
    };

    const backgroundMarks: ImageMark[] = [
      { label: "亮面", kind: "point", at: [0.08, 0.08] },
      { label: "灰面", kind: "point", at: [0.12, 0.1] },
      { label: "暗面", kind: "point", at: [0.15, 0.14] },
      { label: "投影", kind: "rect", at: [0.02, 0.04], size: [0.16, 0.1] },
    ];
    expect(validateAnnotateMarks(plan, backgroundMarks).valid).toBe(false);
    const badStatus = evaluateAnnotateStatus(plan, readyResult, backgroundMarks, readyResult.image);
    expect(badStatus.passed).toBe(false);
    expect(badStatus.marksValid).toBe(false);
    expect(badStatus.verdict).not.toContain("100%");
    expect(badStatus.verdict).not.toContain("达到要求");
    expect(badStatus.verdict).toContain("亮面、灰面、暗面应在中间静物表面");

    const clusteredMarks: ImageMark[] = [
      { label: "亮面", kind: "point", at: [0.5, 0.5] },
      { label: "灰面", kind: "point", at: [0.505, 0.505] },
      { label: "暗面", kind: "point", at: [0.51, 0.51] },
      { label: "投影", kind: "rect", at: [0.52, 0.6], size: [0.16, 0.1] },
    ];
    expect(validateAnnotateMarks(plan, clusteredMarks).valid).toBe(false);

    const validMarks: ImageMark[] = [
      { label: "亮面", kind: "point", at: [0.42, 0.44] },
      { label: "灰面", kind: "point", at: [0.52, 0.48] },
      { label: "暗面", kind: "point", at: [0.6, 0.54] },
      { label: "投影", kind: "rect", at: [0.54, 0.62], size: [0.16, 0.1] },
    ];
    expect(validateAnnotateMarks(plan, validMarks).valid).toBe(true);
    const goodStatus = evaluateAnnotateStatus(plan, readyResult, validMarks, readyResult.image);
    expect(goodStatus.passed).toBe(true);
    expect(goodStatus.verdict).toContain("达到要求");
    expect(goodStatus.verdict).toContain("100%");
  });

  it("PQA 阻断 2：04 结构四关紧凑布局护栏与 route-audit 全关卡零裁切硬断言", () => {
    const css = readFileSync(
      resolve(import.meta.dirname, "../course/blender-viewport.css"),
      "utf8",
    );
    const audit = readFileSync(
      resolve(import.meta.dirname, "../../scripts/route-audit.mjs"),
      "utf8",
    );
    expect(css).toContain('[data-lesson^="structure-"] .practice-guide-column');
    expect(css).toContain(".practice-guide-column .course-diagnosis");
    expect(audit).toContain(".studio-level-levels button");
    expect(audit).toContain(".studio-guide-notes");
    expect(audit).toContain(".practice-step-actions");
  });

  it("PQA 阻断 3：03 一点透视缺方盒或带 reason/note 时展示人话恢复指引而非冷冰冰 0%", () => {
    const missingResult: CheckResult = {
      homeworkId: "hw-missing",
      checkedAt: "2026-11-25T00:00:00Z",
      score: {
        score: 0,
        passed: false,
        stars: 0,
        terms: [
          {
            id: "face",
            label: "正面与相机的夹角小于 5°",
            hit: 0,
            reasons: [{ role: "subject-cube", code: "object_missing" }],
          },
        ],
      },
      image: { state: "missing" },
    };

    expect(hasMissingObjectFailure(missingResult)).toBe(true);
    const guidance = describeTermGuidance(missingResult.score!.terms[0]!);
    expect(guidance).toContain("找不到练习方盒");
    expect(guidance).toContain("Ctrl+Z");
    expect(guidance).toContain("重新开始这个练习");
    expect(guidance).not.toContain("subject-cube");

    const noteGuidance = describeTermGuidance({
      reason: "快照缺少对象 subject-cube",
      note: "请确认方盒已放回台面",
    });
    expect(noteGuidance).toContain("找不到练习方盒");
    expect(noteGuidance).toContain("请确认方盒已放回台面");
    expect(noteGuidance).not.toContain("subject-cube");
  });
});
