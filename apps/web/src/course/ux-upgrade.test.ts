import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const read = (...parts: string[]) => readFileSync(join(here, ...parts), "utf8");

const bvCss = read("blender-viewport.css");
const bvTsx = read("blender-viewport.tsx");
const stageCss = read("..", "slide-stage.css");
const unitPageTsx = read("unit-page.tsx");
const shadowGuideTsx = read("..", "classroom", "shadow-guide-panel.tsx");

function block(source: string, selector: string): string {
  const start = source.indexOf(`${selector} {`);
  expect(start, `missing selector ${selector}`).toBeGreaterThan(-1);
  return source.slice(start, source.indexOf("}", start));
}

describe("REQ-008 阶段二体验升级护栏（P1-1～P1-8）", () => {
  it("P1-3：舞台未贴合／独立窗口态采用暖纸底与虚线框，配画架线稿与 44px 等高按钮", () => {
    const frame = block(bvCss, ".bv-canvas-frame");
    expect(frame).toContain("background: var(--paper-shade)");
    expect(frame).toContain("dashed");
    expect(bvCss).toContain('.bv-canvas-frame[data-docked="true"]');
    expect(bvTsx).toContain("EaselSketch");
    expect(bvCss).toContain("min-height: 44px");
    expect(bvCss).toContain("500 16px");
  });

  it("P1-4：舞台下方固定高度实机状态与反馈条含原图缩略、红笔批注与重新截图入口", () => {
    const strip = block(bvCss, ".bv-feedback-strip");
    expect(strip).toContain("flex: 0 0 118px");
    expect(strip).toContain("height: 118px");
    expect(bvTsx).toContain("bv-feedback-strip");
    expect(bvTsx).toContain('aria-live="polite"');
    expect(bvTsx).toContain("重新截图");
  });

  it("P1-2：分段控件激活态改用纸签盖前效果，做页页脚「下一页」降为次按钮", () => {
    const bvTabActive = block(bvCss, '.bv-tab[aria-selected="true"],\n.blender-course .bv-tab[aria-selected="true"]:hover:not(:disabled)');
    expect(bvTabActive).toContain("background: var(--paper)");
    expect(bvTabActive).toContain("border-color: var(--pencil-8b)");

    const mediaTabActive = block(bvCss, '.studio-media-tabs .studio-media-tab[aria-selected="true"]');
    expect(mediaTabActive).toContain("background: var(--paper)");

    const shadowFlipActive = block(bvCss, '.shadow-page-flip button[aria-selected="true"]');
    expect(shadowFlipActive).toContain("background: var(--paper)");

    expect(unitPageTsx).toContain('step === "do" ? "course-secondary" : "course-primary"');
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

  it("P1-7：04 看页与 05 做页选择题改为整块选项卡（≥ 52px、隐藏原生圆圈、蓝铅勾）", () => {
    const lookLabel = block(stageCss, ".slide-stage .unit-choices label");
    expect(lookLabel).toContain("min-height: 52px");
    const lookInput = block(stageCss, ".slide-stage .unit-choices input");
    expect(lookInput).toContain("opacity: 0");

    const shadowLabel = block(stageCss, ".slide-stage .game-live-prediction label");
    expect(shadowLabel).toContain("min-height: 52px");
    const shadowInput = block(stageCss, ".slide-stage .game-live-prediction input");
    expect(shadowInput).toContain("opacity: 0");
  });

  it("P1-8：05 做页按钮行等高 44px、16px Medium，禁用按钮配 aria-describedby 可见原因", () => {
    const actionsBtn = block(stageCss, ".slide-stage .game-actions :is(button, a)");
    expect(actionsBtn).toContain("min-height: 44px");
    expect(actionsBtn).toContain("500 16px");
    expect(shadowGuideTsx).toContain('aria-describedby={disabledReason ? "shadow-action-reason" : undefined}');
    expect(shadowGuideTsx).toContain('id="shadow-action-reason"');
  });
});
