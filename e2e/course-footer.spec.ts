import { expect, test, type Locator } from "@playwright/test";

async function expectPage(track: Locator, current: number, total: number) {
  await expect(track).toHaveAttribute("aria-valuenow", String(current));
  const label =
    current <= total - 2
      ? `学 · 第 ${current} / ${total - 2} 页`
      : current === total
        ? "得 · 第 3 / 3 环节"
        : "练 · 第 2 / 3 环节";
  await expect(track).toHaveAttribute(
    "aria-valuetext",
    `${label}，本课第 ${current} / ${total} 页`,
  );
  await expect(track.locator("..").getByText(label, { exact: true })).toBeVisible();
  await expect(track).toHaveCSS("height", "4px");
  await expect
    .poll(() =>
      track.evaluate(
        (bar) =>
          bar.firstElementChild!.getBoundingClientRect().width / bar.getBoundingClientRect().width,
      ),
    )
    .toBeCloseTo(current / total, 2);
}

test("学、练、得共用真实页序，可跳段并用鼠标或方向键往返", async ({ page }) => {
  await page.route("**/homework?lessonId=studio-02-identify", (route) =>
    route.fulfill({ json: { homework: [] } }),
  );
  await page.goto("/blender#/unit/studio/learn");
  const footer = page.getByRole("navigation", { name: "课件导航" });
  const track = footer.getByRole("progressbar", { name: "本课位置" });
  const learn = footer.getByRole("link", { name: /^学/ });
  const practice = footer.getByRole("link", { name: /^练/ });
  const gain = footer.getByRole("link", { name: /^得/ });
  const next = footer.getByRole("link", { name: "下一页", exact: true });
  const previous = footer.getByRole("link", { name: "上一页", exact: true });

  await expect(learn).toHaveAttribute("aria-current", "step");
  const stageBox = await practice.boundingBox();
  const trackBox = await track.boundingBox();
  expect(stageBox!.y + stageBox!.height).toBeLessThan(trackBox!.y);
  const total = Number(await track.getAttribute("aria-valuemax"));
  const learnCount = total - 2;
  await expect(footer.getByRole("button", { name: "上一页" })).toBeDisabled();
  await expectPage(track, 1, total);

  await next.click();
  await expect(page).toHaveURL(/#\/unit\/studio\/learn\/1$/);
  await expectPage(track, 2, total);
  await previous.click();
  await expectPage(track, 1, total);

  await practice.focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+Tab");
  await expect(practice).toBeFocused();
  await expect(practice).toHaveCSS("outline-style", "dashed");
  await expect(practice).toHaveCSS("outline-width", "2px");
  await expect(practice).toHaveCSS("outline-color", "rgb(54, 89, 140)");
  await expect(practice).toHaveCSS("outline-offset", "3px");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#\/unit\/studio\/practice$/);
  await expect(practice).toHaveAttribute("aria-current", "step");
  await expect(learn).not.toHaveAccessibleName(/已完成/);
  await expect(learn).not.toContainText("/");
  await expect(next).toHaveClass(/course-secondary/);
  await expectPage(track, total - 1, total);

  await previous.click();
  await expectPage(track, learnCount, total);
  await page.keyboard.press("ArrowRight");
  await expect(practice).toHaveAttribute("aria-current", "step");
  await expect(learn).not.toHaveAccessibleName(/已完成/);
  await page.keyboard.press("ArrowLeft");
  await expect(learn).toHaveAttribute("aria-current", "step");

  await gain.click();
  await expect(practice).not.toHaveAccessibleName(/已完成/);
  await expect(gain).toHaveAttribute("aria-current", "step");
  await expectPage(track, total, total);
  await page.reload();
  await expect(learn).not.toHaveAccessibleName(/已完成/);
  await expect(practice).not.toHaveAccessibleName(/已完成/);
  await learn.click();
  await expectPage(track, 1, total);
  await gain.click();
  await footer.getByRole("link", { name: "下一课" }).click();
  await expect(page).toHaveURL(/#\/unit\/composition\/learn$/);
  await expect(learn).not.toHaveAccessibleName(/已完成/);
  await page.goBack();
  await expect(gain).not.toHaveAccessibleName(/已完成/);
});

test("实练勾选采用作业记录，直达得页不会补记学习", async ({ page }) => {
  await page.route("**/local-blender/v1/**", (route) => {
    const { pathname, searchParams } = new URL(route.request().url());
    const lessonId = searchParams.get("lessonId");
    if (pathname.endsWith("/homework")) {
      return route.fulfill({
        json: {
          homework:
            lessonId === "studio-02-identify"
              ? [{ homeworkId: "studio-pass", lessonId, passed: true }]
              : [],
        },
      });
    }
    return route.fulfill({ json: {} });
  });
  await page.goto("/blender#/unit/studio/gain");
  const footer = page.getByRole("navigation", { name: "课件导航" });
  await expect(footer.getByRole("link", { name: /^练/ })).toHaveAccessibleName(/练.*已完成/);
  await expect(footer.getByRole("link", { name: /^学/ })).not.toHaveAccessibleName(/已完成/);
});

test("最后一课的得页进入作品集，减少动态效果时即时更新进度", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/blender#/unit/creation/gain");
  const footer = page.getByRole("navigation", { name: "课件导航" });
  await expect(footer.getByRole("progressbar").locator("span")).toHaveCSS(
    "transition-duration",
    "0s",
  );
  await footer.getByRole("link", { name: "打开我的作品集" }).click();
  await expect(page).toHaveURL(/#\/portfolio$/);
});
test("首次跳到第三单元的得，再回学的第二页，掌握数始终为零", async ({ page }) => {
  const writes: string[] = [];
  await page.route("**/local-blender/v1/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() !== "GET" && !path.endsWith("/browser/session")) writes.push(path);
    return route.fulfill({
      json: { homework: [], answers: [], capabilities: [], submissions: [] },
    });
  });
  await page.goto("/blender#/unit/perspective/learn");
  const directory = page.getByRole("navigation", { name: "课程单元目录" });
  await expect(directory.locator("[aria-current=page]")).toContainText("03");
  await expect(directory.locator("[aria-current=page]")).toContainText("透视");
  const footer = page.getByRole("navigation", { name: "课件导航" });
  const gain = footer.getByRole("link", { name: "得", exact: true });
  await gain.click();
  const summary = page.locator(".knowledge-summary header p");
  await expect(summary).toContainText(/0 \/ \d+ 个知识点/);
  const track = footer.getByRole("progressbar");
  const total = Number(await track.getAttribute("aria-valuemax"));
  await expectPage(track, total, total);
  await footer.getByRole("link", { name: "学", exact: true }).click();
  await footer.getByRole("link", { name: "下一页" }).click();
  await expectPage(track, 2, total);
  await gain.click();
  await expect(summary).toContainText(/0 \/ \d+ 个知识点/);
  await footer.getByRole("link", { name: "练", exact: true }).click();
  await expect(page.locator(".udo-progress-fill")).toHaveCSS("width", "0px");
  await expect(directory.locator(".unit-progress-tick")).toHaveCount(0);
  expect(writes).toEqual([]);
});

test("只完成透视与结业创作时，画册逐课呈现真实进度并可直达待练的一步", async ({ page }) => {
  await page.route("**/local-blender/v1/**", (route) => {
    const { pathname, searchParams } = new URL(route.request().url());
    const lessonId = searchParams.get("lessonId") ?? "";
    const row = {
      lessonId,
      passed: true,
      score: 1,
      stars: 3,
      attemptId: lessonId,
      savedAt: "2026-11-26T08:00:00Z",
      homeworkId: lessonId,
      commandId: lessonId,
    };
    const homework = lessonId.startsWith("perspective-")
      ? [row]
      : lessonId === "creation-01"
        ? [
            {
              ...row,
              stepId: "submit",
              creation: { theme: "方盒", renderUrl: "/final.png", projectUrl: "/final.blend" },
            },
          ]
        : [];
    return route.fulfill({
      json: pathname.endsWith("/homework")
        ? { homework }
        : { answers: [], submissions: [], capabilities: [] },
    });
  });
  await page.goto("/blender#/unit/composition/learn");
  const directory = page.getByRole("navigation", { name: "课程单元目录" });
  await expect(directory.locator(".unit-progress-tick")).toHaveCount(2);
  await expect(directory.getByRole("link", { name: /03 透视/ })).toContainText("✓");
  await expect(directory.getByRole("link", { name: /08 创作/ })).toContainText("✓");
  await page.goto("/blender#/portfolio");
  await expect(page.getByText("已完成 2 / 8 个单元")).toBeVisible();
  const index = page.getByRole("navigation", { name: "作品集单元" });
  await expect(index.getByRole("button", { name: /03.*透视/ })).toContainText("5 / 5");
  await expect(index.getByRole("button", { name: /08.*创作/ })).toContainText("1 / 1");
  await expect(index.getByRole("button").filter({ hasText: /0 \/ [1-9]/ })).toHaveCount(6);
  await expect(index.getByRole("button", { name: /待练习/ })).toHaveCount(6);
  await expect(index.getByRole("button", { name: /已完成/ })).toHaveCount(2);
  const next = page.getByRole("link", { name: /下一项练习.*走进画室.*点选一件静物/ });
  await next.click();
  await expect(page).toHaveURL(/#\/unit\/studio\/practice\?step=0$/);
  await expect(page.getByRole("heading", { name: "点选一件静物并核对名称" })).toBeVisible();
});
