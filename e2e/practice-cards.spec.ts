import { expect, test } from "@playwright/test";
import { cards } from "../services/local-connector/src/practice/catalog";
import { mockConnector, openClassroom } from "./helpers";

test("1366×768 全部练习卡可读，未连接时给出下一步", async ({ page }) => {
  test.setTimeout(60000);
  await page.setViewportSize({ width: 1366, height: 768 });
  const limits = Object.fromEntries(cards.map(({ step, totalSteps }) => [step.unit, totalSteps - 1]));
  await mockConnector(page, (_, url, route, json) => url.pathname.endsWith("/status") ? route.abort()
    : json({ capabilities: [], cleared: Object.keys(limits), limits, homework: [], passedSteps: [], submissions: [] }));
  const errors: string[] = [];
  const positions = new Map<string, number[]>();
  page.on("pageerror", error => errors.push(error.message));
  await openClassroom(page, "#/unit/studio/practice?step=0");
  for (const { step, stepNumber } of cards) {
    await page.evaluate(hash => { location.hash = hash; }, "/unit/" + step.unit + "/practice?step=" + (stepNumber - 1));
    if (step.unit === "creation") {
      await expect(page.getByRole("region", { name: "自由创作台" })).toBeVisible();
      await expect(page.locator(".udo-step-card")).toHaveCount(0);
      continue;
    }
    await expect(page.locator(".udo-step-card.is-active")).toContainText(step.title);
    if (step.unit === "studio") {
      await expect(page.locator(".udo-demo-caption")).toHaveCount(0);
      await expect(page.locator(".udo-step-card.is-active .udo-step-thumb")).toBeVisible();
    }
    const launch = page.locator(".topbar-setup");
    await expect(page.locator(".udo-guide .udo-primary")).toHaveCount(0);
    await expect(launch).toBeEnabled();
    // 缩放后的 IntersectionObserver 会将完整可见的按钮报告为 0.9999997。
    const button = (await launch.boundingBox())!;
    expect(button.x).toBeGreaterThanOrEqual(0);
    expect(button.y).toBeGreaterThanOrEqual(0);
    expect(button.x + button.width).toBeLessThanOrEqual(1366);
    expect(button.y + button.height).toBeLessThanOrEqual(768);
    await expect(launch).toBeInViewport({ ratio: 0.999999 });
    expect(await page.locator(".udo-answer-slot").evaluate(el => el.clientHeight)).toBeGreaterThan(340);
    const overflow = await page.locator(".udo-guide-copy").evaluate(async element => {
      await document.fonts.ready;
      const guide = element.closest(".udo-guide")!.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(element);
      return Array.from(range.getClientRects()).some(rect => rect.left < guide.left - 1 ||
        rect.right > guide.right + 1 || rect.bottom > guide.bottom + 1 || rect.top < guide.top - 1);
    });
    if (overflow) errors.push(step.title);
    const layout = await page.locator(".udo-root").evaluate(root => {
      const fixed = root.querySelectorAll(".udo-title,.udo-goal,.udo-step-card,.udo-step-thumb,.udo-progress-row,.udo-eval-title,.udo-guide-copy,.udo-answer-slot,.udo-actions");
      const clipped = [...root.querySelectorAll(".udo-task-head,.udo-step-card,.udo-steps,.udo-progress,.udo-answer,.udo-guide")]
        .filter(el => el.scrollHeight > el.clientHeight + 2 || el.scrollWidth > el.clientWidth + 2);
      return {
        positions: [...fixed].flatMap(el => {
          const rect = el.getBoundingClientRect();
          return [rect.left, rect.top, ...(el.matches(".udo-answer-slot") ? [rect.height] : [])];
        }),
        clipped: clipped.map(el => el.className),
      };
    });
    expect(layout.clipped, step.title).toEqual([]);
    const baseline = positions.get(step.unit);
    if (baseline) expect(layout.positions, step.title).toEqual(baseline);
    else positions.set(step.unit, layout.positions);
  }
  expect(errors).toEqual([]);
});
