import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * 零内滚的静态回归护栏。
 *
 * 2026-11-24 共测里 04 台灯步骤栏靠 `overflow-y: auto` 收纳必要步骤，标题还被压成
 * 40 多像素宽。行为断言在 `scripts/route-audit.mjs`（真浏览器量 scrollHeight），
 * 这里再钉住样式本身：左栏不许再出现纵向滚动，步骤条不许再用会截断标题的写法。
 */
const css = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "blender-viewport.css"),
  "utf8",
);
const stageCss = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "..", "slide-stage.css"),
  "utf8",
);

function block(source: string, selector: string): string {
  const start = source.indexOf(`${selector} {`);
  expect(start).toBeGreaterThan(-1);
  return source.slice(start, source.indexOf("}", start));
}

describe("练习左栏零内滚", () => {
  it("左栏任务纸不再用纵向滚动收纳内容", () => {
    const rules = block(css, ".practice-guide-column");
    expect(rules).toContain("overflow: hidden");
    expect(rules).not.toContain("overflow-y: auto");
    expect(rules).not.toContain("overflow-y: scroll");
  });

  it("步骤卡不再被 slide-stage 的通用规则改成可滚区域", () => {
    // 通用规则仍给别处的 .practice-guide 留滚动；左栏内的必须由更高优先级改回可见。
    const override = css.indexOf(".slide-stage .practice-guide-column .practice-guide");
    expect(override).toBeGreaterThan(-1);
    expect(css.slice(override, css.indexOf("}", override))).toContain("overflow: visible");
  });

  it("步次指示用序号点，步骤标题整行显示不截断", () => {
    expect(css).not.toContain(".practice-step-rail");
    expect(css).not.toContain(".practice-step-name");
    expect(css).toContain(".practice-step-dot");
    expect(css).toContain(".practice-step-count");
    const title = block(css, ".practice-step-card h2");
    expect(title).not.toContain("nowrap");
    expect(title).not.toContain("ellipsis");
  });

  it("画布尺寸固定在 1920×1080，交互不改舞台尺寸", () => {
    const stage = block(stageCss, ".slide-stage");
    expect(stage).toContain("width: 1920px");
    expect(stage).toContain("height: 1080px");
    expect(stage).toContain("overflow: hidden");
  });
});
