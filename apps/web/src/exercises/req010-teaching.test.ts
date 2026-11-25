import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { evaluateAnnotateStatus, humanizeFeedback } from "./exercise-page";
import { findPlan } from "./plan";
import type { CheckResult } from "./contracts";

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
});
