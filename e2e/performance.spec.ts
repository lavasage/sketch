import { expect, test } from "@playwright/test";
import { openClassroom, mockConnector, homeworkRow } from "./helpers";

test("空画册默认 01，仅核实结业文件，不扫描空章节", async ({ page }) => {
  const requests: string[] = [];
  await mockConnector(page, (_, { pathname, searchParams }, _route, json) => {
    if (pathname.endsWith("/homework")) requests.push(searchParams.get("lessonId")!);
    return json({ album: [], homework: [], answers: [], submissions: [] });
  });
  await openClassroom(page, "#/portfolio");
  const chapters = page.locator(".album-index button");
  await expect(page.getByText("这一页等你的作品")).toBeVisible();
  await expect(chapters.first()).toHaveAttribute("aria-pressed", "true");
  await chapters.last().click();
  await expect(chapters.last()).toHaveAttribute("aria-pressed", "true");
  await chapters.first().click();
  await expect(chapters.first()).toHaveAttribute("aria-pressed", "true");
  expect(requests).toEqual(["creation-01"]);
});

test("画册仅请求索引中本章有记录的关卡，回看复用详情", async ({ page }) => {
  const row = homeworkRow(1, "studio-02-identify", "select", { frameUrl: null });
  const requests: string[] = [];
  await mockConnector(page, (_, { pathname, searchParams }, _route, json) => {
    const lesson = searchParams.get("lessonId");
    if (pathname.endsWith("/homework")) requests.push(lesson!);
    return json({ album: [row], homework: lesson === row.lessonId ? [row] : [], answers: [], submissions: [] });
  });
  await openClassroom(page, "#/portfolio");
  const chapters = page.locator(".album-index button");
  await expect(page.getByText("练习已记录，未找到原图")).toBeVisible();
  await chapters.last().click();
  await chapters.first().click();
  await expect(page.getByText("练习已记录，未找到原图")).toBeVisible();
  expect(requests).toEqual(["creation-01", "studio-02-identify"]);
});

test("预览缺失时直接显示原图", async ({ page }) => {
  let missed = 0;
  await page.route("**/previews/**", route => { missed++; return route.abort(); });
  await mockConnector(page, (_, _url, _route, json) => json({ capabilities: [], cleared: ["studio"], passedSteps: [], homework: [], submissions: [] }));
  await openClassroom(page, "#/unit/composition/learn");
  const image = page.locator("figure button img").first();
  await expect.poll(() => image.evaluate((el: HTMLImageElement) =>
    el.naturalWidth > 0 && el.currentSrc === el.src)).toBe(true);
  expect(missed).toBeGreaterThan(0);
});
