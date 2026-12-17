import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { unifiedDoSteps } from "../course/unified-do-steps";
import { resolveLevel, scoreLevel } from "../course/score-reference.js";
import modeling from "../../../../curriculum/levels/modeling.levels.json";
import lighting from "../../../../curriculum/levels/light-unit.levels.json";
describe("REQ-024 零基础纠偏", () => {
  it("空台先提示添加两件静物", () => {
    const level = modeling.levels.find(level => level.id === "composition-00-place")!;
    const feedback = new Set(scoreLevel(level, { objects: {} }).terms.map(item => item.advice));
    expect([...feedback]).toEqual([expect.stringMatching(/立方体.*Shift\+A/), expect.stringMatching(/经纬球.*Shift\+A/)]);
  });

  it("已有越界立方体时优先调整现有尺寸", () => {
    const level = modeling.levels.find(level => level.id === "composition-00-place")!;
    const gap = scoreLevel(level, { outside: [{ primitive: "cube", dimensions: [2, 2, 2] }] })
      .terms.find(item => item.id === "cube-shape");
    expect(gap?.advice).toContain("太大或偏出了台面，按 S 缩小或用 G 移回");
    expect(gap?.advice).not.toContain("Shift+A");
  });

  it("从大纲和相机画框都能照字切换视角", () => {
    for (const card of unifiedDoSteps("composition").slice(1)) {
      expect(card.walkthrough[0]?.before).toMatch(/主相机.*移回.*三维视口.*未见相机画框/);
    }
    const ortho = unifiedDoSteps("perspective").at(-1)!;
    expect(JSON.stringify(ortho.walkthrough)).toMatch(/摄像机透视.*0.*用户透视.*5.*用户正交/);
  });

  it("材质操作卡和自由创作台的工具回顾沿用中文面板的糙度字段", () => {
    const studio = readFileSync(resolve(import.meta.dirname, "../course/creation-sheet.tsx"), "utf8");
    for (const cards of [JSON.stringify(unifiedDoSteps("material")), studio]) {
      expect(cards).toContain("糙度");
      expect(cards).not.toContain("粗糙度");
    }
  });

  it("05 初始灯位的失败回执包含方向与红格、黄线参照", () => {
    const level = lighting.levels.find(level => level.id === "light-01-shadow-tile")!;
    const resolved = resolveLevel(lighting, level);
    const objects = Object.fromEntries(Object.entries(level.scene.overrides).map(([role, patch]) => [
      role, { rotationQuaternion: [1, 0, 0, 0], ...patch },
    ]));
    const report = scoreLevel(resolved, { objects });
    expect(report.passed).toBe(false);
    expect(report.terms.find(term => term.id === "cover")?.advice).toContain("按 G 再按 Y");
    expect(report.terms.find(term => term.id === "tip-band")?.advice).toContain("黄线");
  });
});

describe("REQ-010 前端教学交互修复", () => {
  it("彻底移除网页端叠加在截图上的 2D 透视虚线 SVG 与串台图例", () => {
    const pageSource = readFileSync(resolve(import.meta.dirname, "../course/unified-do-workspace.tsx"), "utf8");
    const backendSource = readFileSync(resolve(import.meta.dirname, "backend.ts"), "utf8");

    const start = pageSource.indexOf('<figure className="udo-answer">');
    const answer = pageSource.slice(start, pageSource.indexOf("</figure>", start));
    expect(answer).toContain("udo-answer-image");
    expect(answer).not.toContain("strokeDasharray");
    expect(pageSource).not.toContain("ex-legend");
    expect(pageSource).not.toContain("image.overlay");
    expect(backendSource).not.toContain("vanishingOverlay");
    expect(backendSource).not.toContain("sampleOverlay");
  });

  it("03 透视从建筑方盒的一点透视开练，共四步", () => {
    const steps = unifiedDoSteps("perspective");
    expect(steps.map((step) => step.lessonId)).toEqual([
      "perspective-01-face", "perspective-02-corner", "perspective-03-pitch", "perspective-04-ortho",
    ]);
    expect(JSON.stringify(steps)).not.toMatch(/立方体|承接了自己的构图|Shift\s*\+\s*A/);
    const face = steps.slice(0, 1);
    expect(face).toHaveLength(1);
    expect(face[0]?.thumbnail).toBe("03-1.jpg");
  });

  it("PQA 阻断 2：04 结构四关紧凑布局护栏与 route-audit 全关卡零裁切硬断言", () => {
    const css = readFileSync(
      resolve(import.meta.dirname, "../course/unified-do-workspace.css"),
      "utf8",
    );
    const audit = readFileSync(
      resolve(import.meta.dirname, "../../scripts/route-audit.mjs"),
      "utf8",
    );
    expect(css).toContain(".udo-step-card");
    expect(css).toContain(".udo-status[data-error]");
    expect(audit).toContain(".udo-step-copy");
    expect(audit).toContain(".udo-answer-slot");
    expect(audit).toContain(".udo-actions");
  });

});
