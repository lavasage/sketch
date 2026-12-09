import { expect, test, type Locator } from "@playwright/test";
import { openClassroom } from "./helpers";
import manifest from "../docs/design/course/course.manifest.json" with { type: "json" };

async function displayedImageSize(image: Locator) {
  return image.evaluate(async (node: HTMLImageElement) => {
    await node.decode();
    const { width, height } = node.getBoundingClientRect();
    const scale = Math.min(width / node.naturalWidth, height / node.naturalHeight);
    return { width: node.naturalWidth * scale, height: node.naturalHeight * scale };
  });
}

test("构图名作可用键盘放大，保持原图与焦点，弹窗内方向键不会翻页", async ({ page }) => {
  await openClassroom(page, "#/unit/composition/learn");
  const plate = page.locator("figure button:has(img)").first();
  const image = plate.getByRole("img");
  const source = await image.getAttribute("src");
  const thumbnail = await displayedImageSize(image);
  await plate.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog");
  const fullImage = dialog.getByRole("img");
  await expect(fullImage).toBeVisible();
  await expect(fullImage).toHaveAttribute("src", source!);
  expect((await displayedImageSize(fullImage)).width).toBeGreaterThan(thumbnail.width);
  const close = dialog.getByRole("button", { name: "关闭大图" });
  await expect(close).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(dialog.getByRole("button", { name: "放大看细节" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(close).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(page).toHaveURL(/#\/unit\/composition\/learn$/);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(plate).toBeFocused();
});

for (const [unit, caption] of [
  ["space", "图 40"],
  ["creation", "克罗斯教材图版 I"],
] as const) {
  test(`1366×768 下${caption}默认放大细节，可滚动、适应整图及返回原图`, async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await openClassroom(page, `#/unit/${unit}/learn/sheet-2`);
    const plate = page.getByRole("button", { name: new RegExp(`放大查看：${caption}`) });
    const thumbnail = await displayedImageSize(plate.getByRole("img"));
    await plate.click();
    const dialog = page.getByRole("dialog");
    const image = dialog.getByRole("img");
    await expect
      .poll(async () => (await displayedImageSize(image)).height / thumbnail.height)
      .toBeGreaterThanOrEqual(1.5);
    const detail = await displayedImageSize(image);
    expect(detail.width / thumbnail.width).toBeGreaterThanOrEqual(1.5);

    const viewport = dialog.getByRole("region", { name: "图版浏览区" });
    await page.keyboard.press("Shift+Tab");
    await expect(viewport).toBeFocused();
    await viewport.hover();
    await page.mouse.wheel(0, 450);
    await expect.poll(() => viewport.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
    await viewport.press("End");
    await expect
      .poll(() =>
        viewport.evaluate((node) => node.scrollHeight - node.clientHeight - node.scrollTop),
      )
      .toBeLessThanOrEqual(1);
    await page.mouse.wheel(0, 450);
    expect(await page.evaluate(() => [window.scrollX, window.scrollY])).toEqual([0, 0]);
    const fit = dialog.getByRole("button", { name: "适应整图" });
    await expect(fit).toBeInViewport({ ratio: 1 });
    await expect(dialog.getByRole("button", { name: "关闭大图" })).toBeInViewport({ ratio: 1 });
    await expect(dialog.getByRole("paragraph").filter({ hasText: caption })).toBeInViewport({
      ratio: 1,
    });
    await fit.click();
    const whole = await displayedImageSize(image);
    expect(whole.height).toBeLessThan(detail.height);
    expect(await viewport.evaluate((node) => node.scrollHeight - node.clientHeight)).toBe(0);
    await dialog.getByRole("button", { name: "放大看细节" }).press("Enter");
    expect((await displayedImageSize(image)).height).toBeCloseTo(detail.height, 0);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(plate).toBeFocused();
  });
}

test("从旧观察书签进入仍可留存首答和预测，减弱动效时选项即时反馈", async ({ page }) => {
  const studio = manifest.units.find((unit) => unit.id === "studio")!;
  const { question, predict } = studio.steps.learn;
  const answers: unknown[] = [];
  await page.route("**/local-blender/v1/answers", (route) => {
    answers.push(route.request().postDataJSON());
    return route.fulfill({ json: {} });
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openClassroom(page, "#/unit/studio/look");
  await expect(page.getByRole("heading", { name: question.prompt })).toBeVisible();
  const wrongIndex = (question.answer + 1) % question.options.length;
  const answer = page.getByRole("radio", { name: question.options[wrongIndex] });
  const correct = page.getByRole("radio", { name: question.options[question.answer] });
  const label = answer.locator("..");
  await label.click();
  await expect(answer).toBeChecked();
  await expect(label).toHaveAttribute("data-selected", "true");
  await expect(label).toHaveCSS("transition-duration", "0s");
  await page.getByRole("button", { name: "看解释" }).click();
  await expect(label).toContainText("你的选择");
  await expect(correct.locator("..")).toContainText("正确答案");
  await expect(page.getByRole("status").filter({ hasText: question.explain })).toBeVisible();
  await expect.poll(() => answers.length).toBe(1);
  await page.reload();
  await expect(answer).toBeChecked();
  await expect(answer).toBeDisabled();
  await page.getByRole("link", { name: "下一页", exact: true }).click();
  await expect(page.getByRole("heading", { name: predict!.prompt })).toBeVisible();
  const guess = page.getByRole("radio", { name: predict!.options[1] });
  await guess.locator("..").click();
  await page.reload();
  await expect(guess).toBeChecked();
  await expect(guess).toBeDisabled();
  await expect(page.getByRole("status").filter({ hasText: predict!.saved })).toBeVisible();
  await page.getByRole("link", { name: "下一页", exact: true }).click();
  await expect(page).toHaveURL(/#\/unit\/studio\/practice$/);
  expect(answers).toHaveLength(1);
});
