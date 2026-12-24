import { resumeThrough } from "./helpers";
import { expect, test } from "@playwright/test";
import { openClassroom, viewports } from "./helpers";

const cards = [
  { file: "03-2", unit: "perspective", step: 1, caption: "建筑方盒转 45° · 两组水平棱分向左右" },
  { file: "05-3", unit: "light", step: 2, caption: "图例：● 亮面 · ◆ 灰面 · □ 暗面 · △ 投影" },
] as const;

for (const [width, height] of viewports) {
  test(`${width}×${height} 列表态图注字号足够、文字完整且无需内滚`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height });
    await page.route("**/local-blender/v1/**", r => r.fulfill({json:{homework:[],answers:[],capabilities:[]}}));
    for (const { file, unit, step, caption } of cards) {
      await resumeThrough(page, "light", 2);
      await openClassroom(page, `#/unit/${unit}/practice?step=${step}`);
      const text = page.locator(unit === "light" ? ".udo-demo-caption" : ".udo-guide-eyebrow");
      await expect(text).toBeVisible();
      if(unit === "light") await expect(text).toContainText(caption);
      else await expect(page.locator(".udo-demo-caption")).toHaveCount(0);
      await expect(page.getByRole("button", { name: "放大本步示范图" })).toHaveCount(0);
      await expect(page.locator(".udo-answer-head strong")).toHaveText("我的画面");
      await expect(page.locator(".udo-answer-slot")).toBeEmpty();
      const thumbnail = page.locator(".udo-step-card.is-active .udo-step-thumb");
      const preview = thumbnail.locator("img");
      // Vite 开发页使用根路径，静态站必须保留子目录相对路径。
      const base = await page.locator('script[src="/@vite/client"]').count() ? "/" : "./";
      await expect(preview).toHaveAttribute("src", `${base}blender-lessons/levels/practice/${file}.jpg`);
      await preview.evaluate((img: HTMLImageElement) => img.decode());

      const layout = await text.evaluate(async element => {
        await document.fonts.ready;
        const stage = element.closest<HTMLElement>(".slide-stage")!;
        const canvas = stage.getBoundingClientRect();
        const guide = element.closest(".udo-guide")!.getBoundingClientRect();
        const copy = stage.querySelector(".udo-guide-copy")!.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(element);
        const inside = (inner: DOMRect, outer: DOMRect) =>
          inner.left >= outer.left - 1 && inner.top >= outer.top - 1 &&
          inner.right <= outer.right + 1 && inner.bottom <= outer.bottom + 1;
        const clipped = [...range.getClientRects()].some(rect => !inside(rect, guide) || !inside(rect, canvas));
        const scrolling = [document.documentElement, stage, ...stage.querySelectorAll<HTMLElement>(".udo-root, .udo-root *")]
          .filter(node => {
            if (!node.clientWidth || !node.clientHeight) return false;
            const style = getComputedStyle(node);
            return (style.overflowX !== "visible" && node.scrollWidth > node.clientWidth + 1) ||
              (style.overflowY !== "visible" && node.scrollHeight > node.clientHeight + 1);
          })
          .map(node => node.getAttribute("class") ?? node.tagName);
        return {
          renderedFontSize: parseFloat(getComputedStyle(element).fontSize) * canvas.width / stage.clientWidth,
          canvasSize: [stage.clientWidth, stage.clientHeight],
          textFits: !clipped && element.getBoundingClientRect().bottom <= copy.top + 1,
          scrolling,
        };
      });
      expect(layout.renderedFontSize).toBeGreaterThanOrEqual(12);
      expect(layout.canvasSize).toEqual([1920, 1080]);
      expect(layout.textFits).toBe(true);
      expect(layout.scrolling).toEqual([]);
      await page.screenshot({ path: testInfo.outputPath(`${width}x${height}-${file}-list.png`) });

      await thumbnail.click();
      const dialog = page.getByRole("dialog");
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText(caption);
      await expect(dialog.getByRole("img")).toHaveAttribute("src", (await preview.getAttribute("src"))!);
      await dialog.getByRole("img").evaluate((img: HTMLImageElement) => img.decode());
      await page.screenshot({ path: testInfo.outputPath(`${width}x${height}-${file}-lightbox.png`) });
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect(thumbnail).toBeFocused();
    }
  });
}
