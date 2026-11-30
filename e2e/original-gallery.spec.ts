import { expect, test, type Locator } from "@playwright/test";
import type { HomeworkEntry } from "../apps/web/src/blender-classroom-live";

function row(
  n: number, lessonId: string, stepId: string,
  fields: Partial<HomeworkEntry> = {},
): HomeworkEntry {
  return {
    homeworkId: `hw-${n}`, commandId: `check-${n}`, attemptId: lessonId,
    lessonId, stepId, passed: true, score: 1, stars: 3,
    savedAt: new Date(n * 1000).toISOString(), imageState: "ready", image: null,
    frameUrl: `/local-blender/v1/frames/${n}`, ...fields,
  };
}

async function fits(dialog: Locator) {
  const hidden = await dialog.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const inside = (r: DOMRect) => r.top >= rect.top - 1 && r.bottom <= rect.bottom + 1 &&
      r.left >= rect.left - 1 && r.right <= rect.right + 1;
    return Array.from(element.querySelectorAll("button,a,select,img,figcaption")).filter((el) => {
      const r = el.getBoundingClientRect();
      return !inside(r) || r.bottom > innerHeight + 1 || r.right > innerWidth + 1;
    }).map((el) => el.textContent || el.tagName);
  });
  expect(hidden).toEqual([]);
  expect(await dialog.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
}

for (const [width, height] of [[1920, 1080], [1440, 900], [1366, 768]] as const) {
  test(`${width}×${height} 得页与画册切换本人原图，结业成图并看锁定的空间来源`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const studio = "studio-02-identify";
    const space = "space-05-finish";
    const creation = "creation-01";
    const archive = [
      row(1, studio, "select", { passed: false, score: 0, stars: 0 }),
      row(2, studio, "select"),
      row(3, studio, "side"),
      row(4, space, space),
      row(5, creation, "contrast"),
      row(6, creation, "submit", { frameUrl: null, creation: {
        theme: "午后", reflection: "我转动前景，让后面的瓶肩露出来。",
        renderUrl: "/local-blender/v1/frames/10", projectUrl: "/project.blend", sourceHomeworkId: "hw-4",
      } }),
      row(7, space, space),
    ];
    await page.route("**/local-blender/v1/**", async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith("/homework")) return route.fulfill({
        json: { homework: archive.filter((item) => item.lessonId === url.searchParams.get("lessonId")) },
      });
      if (url.pathname.includes("/frames/")) return route.fulfill({
        contentType: "image/svg+xml",
        body: `<svg xmlns="http://www.w3.org/2000/svg" width="${400 + Number(url.pathname.split("/").at(-1))}" height="300"/>`,
      });
      return route.fulfill({ json: { answers: [], submissions: [], capabilities: [] } });
    });

    const dialog = page.getByRole("dialog");
    const widths = () => dialog.getByRole("img").evaluateAll((els) => els.map((el) => (el as HTMLImageElement).naturalWidth));
    await page.goto("/blender#/unit/studio/gain");
    await page.getByRole("button", { name: "回看我的前后原图" }).click();
    await expect.poll(widths).toEqual([401, 402]);
    await fits(dialog);
    await dialog.getByRole("button", { name: "只看前图" }).click();
    await expect.poll(widths).toEqual([401]);
    await dialog.getByRole("button", { name: "只看后图" }).click();
    await expect.poll(widths).toEqual([402]);
    await dialog.getByLabel("选择步骤").selectOption("2");
    await expect.poll(widths).toEqual([403]);
    await expect(dialog.getByRole("link", { name: "回练这一步补拍" })).toHaveAttribute("href", /step=2$/);
    await dialog.getByLabel("选择步骤").selectOption("1");
    await expect(dialog).toContainText("尚未留下这一步的实练记录");
    await page.keyboard.press("Escape");

    await page.goto("/blender#/portfolio");
    await page.getByRole("button", { name: "并看 07 来源作品与成图" }).click();
    await expect.poll(widths).toEqual([404, 410]);
    await fits(dialog);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "回看创作过程原图" }).click();
    await expect.poll(widths).toEqual([405]);
    await expect(dialog.getByRole("link", { name: "回练这一步补拍" })).toHaveAttribute("href", /step=2$/);
    await page.keyboard.press("Escape");
    await page.getByRole("navigation", { name: "作品集单元" }).getByRole("button", { name: /走进画室/ }).click();
    await page.getByLabel("回看作业").selectOption("hw-2");
    await page.getByRole("button", { name: "回看前后原图" }).click();
    await expect.poll(widths).toEqual([401, 402]);
    await dialog.getByRole("button", { name: "只看后图" }).click();
    await expect.poll(widths).toEqual([402]);
    await fits(dialog);
  });
}
