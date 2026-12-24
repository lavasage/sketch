import { resumeThrough } from "./helpers";
import { expect, test } from "@playwright/test";
import type { HomeworkEntry } from "../apps/web/src/blender-classroom-live";
import { openRecords, openClassroom, mockConnector, onlineStatus } from "./helpers";

test("两点透视从未达成回到对应练步，失败、修正和重做均保留本次图证", async ({ page }) => {
  const lessonId = "perspective-02-corner";
  const rows: HomeworkEntry[] = [];
  const status = onlineStatus(lessonId, "box");
  await mockConnector(page, (req, { pathname: path, searchParams }, route, json) => {
    if (path.endsWith("/status")) return json(status);
    if (path.endsWith("/homework") && req.method() === "POST") {
      const posted = req.postDataJSON();
      expect(posted.lessonId).toBe(lessonId);
      const n = rows.length + 1;
      const row: HomeworkEntry = {
        ...posted,
        attemptId: "box",
        savedAt: new Date(n * 1000).toISOString(),
        available: true,
        imageState: "ready",
        image: null,
        frameUrl: `/local-blender/v1/frames/proof-${n}`,
      };
      rows.unshift(row);
      return json(row);
    }
    if (path.endsWith("/homework")) {
      if (page.url().includes("/practice") && searchParams.get("lessonId") === lessonId) {
        // The archive POST succeeded, but the background list cannot supply the badge or its image.
        return route.fulfill({ status: 503, json: { error: { code: "unavailable" } } });
      }
      return route.fulfill({
        json: { homework: searchParams.get("lessonId") === lessonId ? rows : [] },
      });
    }
    if (path.includes("/frames/proof-")) {
      const n = Number(path.split("-").at(-1));
      return route.fulfill({
        contentType: "image/svg+xml",
        body: `<svg xmlns="http://www.w3.org/2000/svg" width="${100 + n}" height="100"><rect width="100%" height="100%" fill="gray"/></svg>`,
      });
    }
    if (path.includes("/commands/")) {
      const angle = rows.length === 0 ? 0 : Math.PI / 4;
      const objects = {
        "camera-main": { location: [0, -2, 1] },
        "perspective-box": {
          location: [0, 0, 0],
          rotationQuaternion: [Math.cos(angle / 2), 0, 0, Math.sin(angle / 2)],
        },
      };
      return json({ state: "succeeded", result: { snapshot: { objects } } });
    }
    if (path.endsWith("/frames")) return json({ frames: [] });
    if (path.endsWith("/answers")) return json({ answers: [] });
    return json({});
  });
  await resumeThrough(page,"perspective",1);
  await openRecords(page, "透视");
  const point = page.getByRole("listitem").filter({ hasText: "两点透视与转角" });
  await point.getByRole("link", { name: "去练这一步" }).click();
  await expect(page.locator(".udo-step-copy[aria-current=step]")).toContainText("转到两点透视");
  const check = page.getByRole("button", { name: "检查这一步", exact: true });
  const badge = page.getByRole("button", { name: "✓ 两点透视与转角", exact: true });
  await check.click();
  await expect(page.locator(".udo-eval-title")).toContainText("1 项待调整");
  expect(rows[0]?.terms).toEqual([{ id: "corner", label: "看两个侧面", hit: 0.25,
    advice: expect.stringContaining("两面墙") }]);
  await expect(badge).toHaveCount(0);
  await check.click();
  await expect(page.locator(".udo-step-card.is-active")).toHaveClass(/is-done/);
  await expect(badge).toHaveCount(0);
  await resumeThrough(page,"perspective",1);
  await openRecords(page, "透视");
  await expect(badge).toHaveCount(1);
  await badge.click();
  const dialog = page.getByRole("dialog", { name: "两点透视与转角 · 学习凭据" });
  const imageWidth = (alt: string) =>
    dialog.getByRole("img", { name: alt }).evaluate((el) => (el as HTMLImageElement).naturalWidth);
  await expect.poll(() => imageWidth("此前未达标的实机作答图")).toBe(101);
  await expect.poll(() => imageWidth("修正通过的实机作答图")).toBe(102);
  await expect(dialog).toContainText("看两个侧面");
  await expect(dialog).toContainText("待调整");
  await expect(dialog).toContainText(/建筑方盒.*两面墙/);
  await expect(dialog).toContainText("✓ 达标");
  await dialog.getByRole("button", { name: /关闭/ }).click();
  await expect(badge).toBeFocused();
  await openClassroom(page, "#/unit/perspective/practice?step=1");
  await check.click();
  await expect.poll(() => rows.length).toBe(3);
  await resumeThrough(page,"perspective",1);
  await openRecords(page, "透视");
  await expect(page.locator(".knowledge-summary")).toContainText("1 / 3 个知识点");
  await badge.click();
  await expect.poll(() => imageWidth("修正通过的实机作答图")).toBe(103);
  await expect.poll(() => imageWidth("此前未达标的实机作答图")).toBe(101);
  await dialog.getByRole("button", { name: "只看前图" }).click();
  await expect(dialog.getByRole("img")).toHaveCount(1);
  await expect.poll(() => imageWidth("此前未达标的实机作答图")).toBe(101);
  await dialog.getByRole("button", { name: "只看后图" }).click();
  await expect.poll(() => imageWidth("修正通过的实机作答图")).toBe(103);
  await dialog.getByRole("button", { name: "前后并看" }).click();
  await expect(dialog.getByRole("img")).toHaveCount(2);
});

test("第一章总结只展示清单，不查询作答或打开凭据", async ({ page }) => {
  const answers: string[] = [];
  page.on("request", req => {
    if (new URL(req.url()).pathname.endsWith("/answers")) answers.push(req.url());
  });
  await openClassroom(page, "#/unit/studio/gain");
  const summary = page.locator(".gain-review");
  await expect(summary.locator("li")).toHaveCount(10);
  await expect(summary.locator("a, button, [role=button]")).toHaveCount(0);
  await expect(summary.locator("strong")).toHaveCount(10);
  expect(answers).toEqual([]);
});

for (const [unitId, title, lessonId, stepId, termId, choice, answerText] of [
  [
    "light",
    "明暗如何交代结构",
    "light-04-three-planes",
    "mark-planes",
    "side",
    1,
    "布料沿手臂起伏的转折",
  ],
  [
    "creation",
    "用亮点与暗部的对照赏析作品",
    "creation-01",
    "submit",
    "lighting",
    1,
    "让浅色花紧挨深色背景，减弱周围的对比",
  ],
] as const) {
  test(`${unitId} 观察题凭据只展开对应实练的原图，结业创作不点评`, async ({ page }) => {
    let showMatch = false;
    const wrongFrame = "/local-blender/v1/frames/unrelated";
    let wrongImageReads = 0;
    await page.route("**/local-blender/v1/**", async (route) => {
      const url = new URL(route.request().url());
      const row = {
        lessonId: lessonId,
        attemptId: "practice",
        passed: false,
        terms: [{ id: termId, hit: 0 }],
        commandId: "check",
        homeworkId: "hw",
        savedAt: "2026-11-01T00:00:00Z",
      };
      if (url.pathname.endsWith("/homework")) {
        const homework =
          url.searchParams.get("lessonId") === lessonId
            ? [
                {
                  ...row,
                  stepId: "other",
                  homeworkId: "other",
                  savedAt: "2026-11-05T00:00:00Z",
                  frameUrl: wrongFrame,
                },
                ...(showMatch
                  ? [{ ...row, stepId: stepId, frameUrl: "/local-blender/v1/frames/own" }]
                  : []),
              ]
            : [];
        return route.fulfill({ json: { homework } });
      }
      if (url.pathname.endsWith("/answers"))
        return route.fulfill({
          json: {
            answers: [
              {
                unitId,
                questionId: unitId === "light" ? "light:candle-study" : "creation:bouquet",
                answeredAt: row.savedAt,
                choice: choice,
                answer: choice,
                passed: true,
              },
            ],
          },
        });
      if (url.pathname.includes("/frames/")) {
        if (url.pathname === wrongFrame) wrongImageReads++;
        return route.fulfill({
          contentType: "image/svg+xml",
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="99" height="64"/>',
        });
      }
      return route.fulfill({ json: {} });
    });
    await openRecords(page, unitId === "creation" ? "创作" : "光影");
    // 画册可以显示当前作品封面，仅凭据内禁止请求其他步骤的原图。
    const coverReads = wrongImageReads;
    const badge = page.getByRole("button", { name: `✓ ${title}`, exact: true });
    await badge.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText(`我的首答 · ${answerText}`);
    const practice = dialog.getByRole("link", { name: "去练这一步" });
    await expect(practice).toBeVisible();
    await expect(dialog.getByRole("img")).toHaveCount(0);
    await page.keyboard.press("Tab");
    await expect(practice).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(dialog.getByRole("button", { name: "关闭凭据" })).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(practice).toBeFocused();
    await dialog.getByRole("button", { name: "关闭凭据" }).click();
    showMatch = true;
    await badge.click();
    const label = unitId === "creation" ? "本次创作" : "关联实练 · 未达标";
    await expect(dialog).toContainText(label);
    if (unitId === "creation") {
      await expect(dialog).not.toContainText(/未达标|完成 0%|逐项评分/);
    } else {
      await expect(dialog).toContainText("待调整");
    }
    await expect(dialog.getByRole("img", { name: label + "的实机作答图" })).toBeVisible();
    await expect(dialog).toContainText(`正确选项 · ${answerText}`);
    expect(wrongImageReads).toBe(coverReads);
  });
}
