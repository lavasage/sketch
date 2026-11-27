import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const read = (...parts: string[]) => readFileSync(join(here, ...parts), "utf8");

const stageCss = read("..", "slide-stage.css");

function block(source: string, selector: string): string {
  const start = source.indexOf(`${selector} {`);
  expect(start, `missing selector ${selector}`).toBeGreaterThan(-1);
  return source.slice(start, source.indexOf("}", start));
}

describe("REQ-008/009 独立窗口减法与体验护栏", () => {
  it("学习阶段的选择题使用整块选项卡（≥ 52px、隐藏原生圆圈）", () => {
    const lookLabel = block(stageCss, ".slide-stage .unit-choices label");
    expect(lookLabel).toContain("min-height: 52px");
    const lookInput = block(stageCss, ".slide-stage .unit-choices input");
    expect(lookInput).toContain("opacity: 0");
  });
});
