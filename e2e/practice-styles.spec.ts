import { expect, test, type Page } from "@playwright/test";
import type { HomeworkEntry } from "../apps/web/src/blender-classroom-live";

const cards = [
  { unit: "composition", lesson: "composition-01-how-big", step: 1, initial: "balanced", caption: "均衡取景 · 75 mm", choices: [["open", "42", "疏朗取景 · 42 mm"], ["full", "94", "饱满取景 · 94 mm"]] },
  { unit: "composition", lesson: "composition-02-where", step: 2, initial: "center", caption: null, choices: [["left", "-6°", "静物偏左 · 右侧留白"], ["right", "11°", "静物偏右 · 左侧留白"]] },
  { unit: "light", lesson: "light-06-real-source", step: 4, initial: "window", caption: "侧窗面光 40 W", choices: [["desk-lamp", "80 瓦", "暖光台灯 · 点光 80 W"]] },
  { unit: "light", lesson: "light-07-contrast", step: 5, initial: "soft", caption: "辅光 5 W / 20 W", choices: [["strong", "6 瓦", "主光 40 W · 辅光 6 W"]] },
] as const;

function original(lessonId: string, n: number, fields: Partial<HomeworkEntry> = {}): HomeworkEntry {
  return { lessonId, stepId: lessonId, homeworkId: String(n), commandId: String(n), attemptId: "my-work",
    passed: true, score: 1, stars: 3, savedAt: new Date(n * 1000).toISOString(), imageState: "ready",
    image: null, frameUrl: `/local-blender/v1/frames/${n}`, ...fields };
}

async function archive(page: Page, rows: HomeworkEntry[]) {
  await page.route("**/local-blender/v1/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/homework")) return route.fulfill({ json: {
      homework: rows.filter(row => row.lessonId === url.searchParams.get("lessonId")),
    } });
    if (url.pathname.includes("/frames/")) return route.fulfill({
      contentType: "image/svg+xml", body: `<svg xmlns="http://www.w3.org/2000/svg" width="${400 + Number(url.pathname.split("/").at(-1))}" height="300"/>`,
    });
    return route.fulfill({ json: { answers: [], submissions: [], capabilities: [] } });
  });
}

async function fits(page: Page) {
  const clipped = await page.locator(".udo-root").evaluate(root => {
    const controls = root.querySelectorAll<HTMLElement>(".udo-guide-actions, .udo-demo-caption, .udo-answer-slot, .udo-actions, .udo-style-choice, .udo-notebook, .udo-note-prompt, select, input, button");
    return [...controls].filter(el => {
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1 || r.left < -1 || r.top < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1) return true;
      if (el.matches(".udo-demo-caption")) {
        const guide = el.closest(".udo-guide")!;
        const bounds = guide.getBoundingClientRect();
        const copy = guide.querySelector(".udo-guide-copy")!.getBoundingClientRect();
        if (r.bottom > copy.top + 1 || r.top < bounds.top - 1 || r.right > bounds.right + 1) return true;
      }
      if (!el.matches("select, input, button")) return el.scrollHeight > el.clientHeight + 2;
      return !el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    }).map(el => el.className || el.tagName);
  });
  expect(clipped).toEqual([]);
}

for (const [width, height] of [[1920, 1080], [1440, 900], [1366, 768]] as const) {
  test(`${width}×${height} 旧作续练、六种风格切换回退与创作手记`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await archive(page, cards.map((card, i) => original(card.lesson, i + 1)));
    for (const card of cards) {
      await page.goto(`/blender#/unit/${card.unit}/practice?step=${card.step}`);
      const select = page.locator(".udo-style-choice select");
      await expect(select).toHaveValue(card.initial);
      await expect(page.locator(".udo-eval-title")).toContainText("已到位");
      const reference = page.locator(".udo-step-card.is-active img");
      const before = await reference.getAttribute("src");
      const caption = page.locator(".udo-demo-caption");
      for (const [choice, target, variantCaption] of card.choices) {
        await select.selectOption(choice);
        await expect(page.locator(".udo-guide-actions")).toContainText(target);
        await expect(caption).toContainText(variantCaption);
        await expect(reference).not.toHaveAttribute("src", before!);
        await expect.poll(() => reference.evaluate(el => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
        await expect(page.locator(".udo-eval-title")).toContainText("待完成");
        await expect(page.locator(".udo-answer-slot img")).toHaveCount(0);
        await fits(page);
      }
      await select.selectOption(card.initial);
      await expect(page.locator(".udo-eval-title")).toContainText("已到位");
      await expect(reference).toHaveAttribute("src", before!);
      if (card.caption) await expect(caption).toContainText(card.caption);
      else await expect(caption).toHaveCount(0);
      await expect(page.locator(".udo-answer-slot img")).toBeVisible();
    }
    await page.goto("/blender#/unit/creation/practice?step=0");
    await page.getByLabel("创作主题").selectOption("custom");
    await page.getByLabel("作品题目").fill("窗边的静物");
    await page.getByLabel("手记灵感").selectOption("构图重心");
    await expect(page.locator(".udo-note-prompt")).toContainText("第一眼");
    const note = "我把辅光调弱，方盒背光面暗下来。";
    await page.getByLabel("观察手记（选填）").fill(note);
    await fits(page);
    await page.locator(".udo-step-copy").nth(2).click();
    await expect(page.getByLabel("观察手记（选填）")).toHaveValue(note);
    await page.getByLabel("手记灵感").selectOption("糙度对比");
    await expect(page.locator(".udo-note-prompt")).toContainText("亮斑");
    await fits(page);
    await page.locator(".udo-step-copy").nth(3).click();
    await expect(page.getByRole("textbox", { name: "创作手记" })).toHaveValue(note);
    await page.getByLabel("手记灵感").selectOption("");
    await expect(page.locator(".udo-note-prompt")).toHaveCount(0);
    await fits(page);
  });
}

test("得页保存两种光源的原图，避开换机位的历史检查", async ({ page }) => {
  const lesson = "light-06-real-source";
  await archive(page, [
    original(lesson, 1, { intentId: "window", cameraView: "front" }),
    original(lesson, 2, { intentId: "window", cameraView: "side" }),
    original(lesson, 3, { intentId: "desk-lamp", cameraView: "front" }),
  ]);
  await page.goto("/blender#/unit/light/gain");
  await page.getByRole("button", { name: "回看我的前后原图" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("选择步骤").selectOption("4");
  await expect(dialog).toContainText("同一机位");
  await expect(dialog).toContainText("侧窗冷光");
  await expect(dialog).toContainText("台灯暖光");
  await expect.poll(() => dialog.getByRole("img").evaluateAll(images =>
    images.map(el => (el as HTMLImageElement).naturalWidth),
  )).toEqual([401, 403]);
  await dialog.getByRole("button", { name: "只看前图" }).click();
  await expect(dialog.getByRole("img")).toHaveCount(1);
  await dialog.getByRole("button", { name: "前后并看" }).click();
  await expect(dialog.getByRole("img")).toHaveCount(2);
});

test("分包首次打开期间保留课程首页，页面标题随导航更新", async ({ page }) => {
  let unblock!: () => void;
  const gate = new Promise<void>(resolve => { unblock = resolve; });
  await page.route("**/assets/portfolio-*.js", async route => { await gate; await route.continue(); });
  await page.goto("/blender");
  await expect(page).toHaveTitle("3D 光影画室 · 课程主页");
  const portfolio = page.getByRole("link", { name: "我的画册" }).first();
  if (!await page.locator('script[src*="/assets/"]').count()) {
    await portfolio.click();
    await expect(page).toHaveTitle("我的画册 · 3D 光影画室");
    return;
  }
  const requested = page.waitForRequest("**/assets/portfolio-*.js");
  await portfolio.click();
  await requested;
  try { await expect(portfolio).toBeVisible(); } finally { unblock(); }
  await expect(page).toHaveTitle(/3D 光影画室.*我的画册|我的画册.*3D 光影画室/);
});
