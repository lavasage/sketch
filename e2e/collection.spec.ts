import { expect, test } from "@playwright/test";
import { returningStudent, homeworkRow, mockArchive, openClassroom } from "./helpers";
import { readFileSync } from "node:fs";
const manifest: typeof import("../curriculum/course/course.manifest.json") = JSON.parse(
  readFileSync("curriculum/course/course.manifest.json", "utf8"),
);

test("未完成章节不能领取画作", async ({ page }) => {
  await mockArchive(page, []);
  await openClassroom(page, "#/unit/studio/gain");
  await expect(page.locator(".gain-print")).toBeDisabled();
  await expect(page.locator(".gain-art")).not.toContainText("珀蒂让");
  await page.locator(".gain-art-label a").click();
  await expect(page.locator(".empty-print")).toHaveCount(8);
  await page.locator(".empty-print").first().click();
  await expect(page).toHaveURL(/studio\/gain$/);
});

test("完成、领取、回看、刷新与集齐导出", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const rows = manifest.units
    .flatMap((unit) => unit.steps.practice)
    .map(({ level }, i) => {
      const row = homeworkRow(i + 1, level);
      if (level === "creation-01") {
        row.stepId = "submit";
        row.creation = {
          renderUrl: "/local-blender/v1/frames/10",
          projectUrl: "/project.blend",
          selfAssessment: ["构图"],
        };
      } else delete row.stepId;
      return row;
    });
  await mockArchive(page, rows);
  await returningStudent(page);
  await openClassroom(page,"#/");
  await expect(page.locator(".print-seal")).toHaveCount(8);
  await expect(page.locator(".print-credit")).toHaveCount(0);
  for (const unit of manifest.units) {
    await openClassroom(page, "#/unit/" + unit.id + "/gain");
    const check = page.locator('[data-stage="gain"] .slide-stage-check');
    await expect(check).toHaveCount(0);
    await page.getByRole("button", { name: "收入我的画册" }).click();
    await expect(check).toBeVisible();
    await expect(page.locator(".art-owned")).toBeVisible();
    await expect(page.locator(".filing-print")).toHaveCount(0);
    if (unit.id === "studio") {
      await expect(page.locator(".gain-print .print-seal")).toBeVisible();
      await expect(page.locator(".art-detail")).toHaveCount(0);
    }
    await page.getByRole("button", { name: "放大鉴赏", exact: true }).click();
    await page.locator(".study-caption button").click();
    if (unit.id === "creation") await expect(page.getByAltText("我的结业作品")).toBeVisible();
    await page.keyboard.press("Escape");
  }
  await page.reload();
  await expect(page.locator(".art-owned")).toBeVisible();
  await expect(page.getByRole("button", { name: "收入我的画册" })).toHaveCount(0);
  await page.locator(".gain-art-label a").click();
  await expect(page.locator(".album-print")).toHaveCount(8);
  await page.locator(".album-print").first().click();
  await expect(page.getByRole("dialog")).toContainText("珀蒂让");
  await page.keyboard.press("Escape");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "保存纪念藏页" }).click();
  expect((await download).suggestedFilename()).toMatch(/纪念藏页\.png$/);
  await page.getByRole("link", { name: "返回素描工作室" }).click();
  await expect(page.locator(".print-credit")).toHaveCount(8);
});
