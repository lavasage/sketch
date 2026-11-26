import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { unifiedDoSteps } from "../course/unified-do-steps";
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

  it("03 透视一点透视合并冗余步为单步", () => {
    const face = unifiedDoSteps("perspective").filter((step) => step.lessonId === "perspective-01-face");
    expect(face).toHaveLength(1);
    expect(face[0]?.diagram).toBe("box-angle");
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
