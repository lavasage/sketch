import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const read = (...parts: string[]) => readFileSync(join(here, ...parts), "utf8");

const stageCss = read("..", "slide-stage.css");
const unitPageTsx = read("unit-page.tsx");

function block(source: string, selector: string): string {
  const start = source.indexOf(`${selector} {`);
  expect(start, `missing selector ${selector}`).toBeGreaterThan(-1);
  return source.slice(start, source.indexOf("}", start));
}

describe("REQ-008/009 独立窗口减法与体验护栏", () => {
  it("实练页的下一页使用次按钮", () => {
    expect(unitPageTsx).toContain('effectiveStep === "do" ? "course-secondary" : "course-primary"');
  });

  it("P1-5：页脚焦点环统一为蓝铅 2px 虚线，支持 ←/→ 方向键翻页", () => {
    const footerFocus = block(stageCss, ".slide-stage .unit-slide-footer button:focus-visible");
    expect(footerFocus).toContain("outline: 2px dashed var(--blue-pencil)");
    expect(footerFocus).toContain("outline-offset: 3px");
    expect(footerFocus).not.toContain("--vermilion");

    expect(unitPageTsx).toContain('event.key === "ArrowLeft"');
    expect(unitPageTsx).toContain('event.key === "ArrowRight"');
  });

  it("P1-6：多范例比对页改为左右并排大画框与具名页签，方位文案与布局一致", () => {
    const dual = block(stageCss, ".slide-stage .unit-compare-dual");
    expect(dual).toContain("grid-template-columns: repeat(2, minmax(0, 1fr))");
    expect(unitPageTsx).toContain("unit-compare-dual");
    expect(unitPageTsx).toContain("unit-ref-tabs");
    expect(unitPageTsx).toContain("structure-lamp-contact-close.svg");
    expect(unitPageTsx).toContain("对照上方画面");
    expect(unitPageTsx).not.toContain("对照左侧画面");
  });

  it("看页选择题使用整块选项卡（≥ 52px、隐藏原生圆圈）", () => {
    const lookLabel = block(stageCss, ".slide-stage .unit-choices label");
    expect(lookLabel).toContain("min-height: 52px");
    const lookInput = block(stageCss, ".slide-stage .unit-choices input");
    expect(lookInput).toContain("opacity: 0");

  });
});
