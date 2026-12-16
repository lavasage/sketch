import { expect, test, type Locator } from "@playwright/test";
import { openRecords, openClassroom, homeworkRow as row, mockArchive, viewports } from "./helpers";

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

for (const [width, height] of viewports) {
  test(`${width}×${height} 画册按步骤切换本人原图，回看独立创作过程`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const studio = "studio-02-identify";
    const space = "space-05-finish";
    const creation = "creation-01";
    const archive = [
      row(1, studio, "select", { passed: false, score: 0, stars: 0 }),
      row(2, studio, "select"),
      row(3, studio, "side"),
      row(4, space, space, { passed: false, score: 0, stars: 0 }),
      row(5, creation, "contrast"),
      row(6, creation, "submit", { frameUrl: null, creation: {
        theme: "午后", reflection: "我转动前景，让后面的瓶肩露出来。",
        renderUrl: "/local-blender/v1/frames/10", projectUrl: "/project.blend",
      } }),
      row(8, "space-03-depth-of-field", "space-03-depth-of-field"),
      row(9, space, space),
    ];
    await mockArchive(page, archive);

    const dialog = page.getByRole("dialog");
    const widths = () => dialog.getByRole("img").evaluateAll((els) => els.map((el) => (el as HTMLImageElement).naturalWidth));
    await openClassroom(page, "#/unit/studio/gain");
    await expect(page.getByRole("heading", { name: "本课知识清单" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "本课工具清单" })).toBeVisible();
    await expect(page.locator(".gain-practice-heading, .gain-heading")).toHaveCount(0);
    await expect(page.locator(".gain-tools:visible li")).toHaveCount(10);
    await expect(page.getByRole("button", { name: "回看我的前后原图" })).toHaveCount(0);
    await openRecords(page, "空间");
    await page.getByRole("button", { name: "按步骤回看原图" }).click();
    await dialog.getByLabel("选择步骤").selectOption("4");
    await expect.poll(widths).toEqual([404, 409]);
    await fits(dialog);
    await dialog.getByRole("button", { name: "只看前图" }).click();
    await expect.poll(widths).toEqual([404]);
    await dialog.getByRole("button", { name: "只看后图" }).click();
    await expect.poll(widths).toEqual([409]);
    await dialog.getByLabel("选择步骤").selectOption("2");
    await expect.poll(widths).toEqual([408]);
    await expect(dialog.getByRole("link", { name: "回练这一步补拍" })).toHaveAttribute("href", /step=2$/);
    await dialog.getByLabel("选择步骤").selectOption("1");
    await expect(dialog).toContainText("尚未留下这一步的实练记录");
    await page.keyboard.press("Escape");

    await page.getByRole("button", {name:"返回作品"}).click();
    const chapters = page.getByRole("navigation", { name: "作品集单元" });
    await expect(chapters.getByRole("button", { name: /空间/ })).toHaveAttribute("aria-pressed", "true");
    await chapters.getByRole("button").last().click();
    await expect(page.locator(".album-final")).toContainText("我转动前景，让后面的瓶肩露出来。");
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
