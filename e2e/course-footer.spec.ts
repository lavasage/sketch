import { expect, test, type Locator } from "@playwright/test";
import { mockConnector, openClassroom } from "./helpers";

async function expectPage(track: Locator, current: number, total: number) {
  await expect(track).toHaveAttribute("aria-valuenow", String(current));
  const label =
    current <= total - 2
      ? `学 · 第 ${current} / ${total - 2} 页`
      : current === total
        ? "得 · 本课收获"
        : "练 · 本课实操";
  await expect(track).toHaveAttribute(
    "aria-valuetext",
    `${label}，本课第 ${current} / ${total} 页`,
  );
  await expect(track.locator("..").getByText(label, { exact: true })).toBeVisible();
  await expect(track).toHaveCSS("height", "2px");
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
  await page.route("**/capabilities?include=progress", route => route.fulfill({ json: { capabilities: [], passedSteps: [] } }));
  await page.route("**/homework?lessonId=studio-02-identify", (route) =>
    route.fulfill({ json: { homework: [] } }),
  );
  await openClassroom(page, "#/unit/studio/learn");
  const footer = page.getByRole("navigation", { name: "课件导航" });
  const track = footer.getByRole("progressbar", { name: "本课位置" });
  const stages = page.getByRole("navigation", { name: "课程环节" });
  const learn = stages.getByRole("link", { name: /^学/ });
  const practice = stages.getByRole("link", { name: /^练/ });
  const gain = stages.getByRole("link", { name: /^得/ });
  const next = footer.getByRole("link", { name: "下一页", exact: true });
  const previous = footer.getByRole("link", { name: "上一页", exact: true });

  await expect(learn).toHaveAttribute("aria-current", "step");
  await expect(stages.getByRole("link")).toHaveCount(3);
  await expect(stages).toContainText("走进画室");
  await expect(footer.locator("a, button")).toHaveCount(2);
  await expect(learn).toHaveCSS("border-bottom", "2px solid rgb(54, 89, 140)");
  await expect(learn).toHaveCSS("color", "rgb(35, 32, 29)");
  await expect(learn).toHaveCSS("font-weight", "700");
  await expect(learn).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(practice).toHaveCSS("color", "rgb(110, 104, 95)");
  await practice.hover();
  await expect(practice).toHaveCSS("color", "rgb(54, 89, 140)");
  const trackBox = (await track.boundingBox())!;
  const footerBox = (await footer.boundingBox())!;
  expect([trackBox.x, trackBox.y, trackBox.width]).toEqual([footerBox.x, footerBox.y, footerBox.width]);
  const total = Number(await track.getAttribute("aria-valuemax"));
  const learnCount = total - 2;
  expect(learnCount).toBeGreaterThanOrEqual(2);
  expect(learnCount).toBeLessThanOrEqual(4);
  const label = footer.getByText(`学 · 第 1 / ${learnCount} 页`, { exact: true });
  await expect(label).toHaveCSS("font-variant-numeric", "tabular-nums");
  await expect(label).toHaveCSS("border-top-width", "0px");
  const row = await Promise.all([footer.getByRole("button"), label, next].map(async (item) => {
    const box = (await item.boundingBox())!;
    return box.y + box.height / 2;
  }));
  expect(Math.max(...row) - Math.min(...row)).toBeLessThan(1);
  const content = page.locator(".slide-content");
  const initialBoxes = await Promise.all([stages.boundingBox(), content.boundingBox()]);
  expect(initialBoxes[0]!.y + initialBoxes[0]!.height).toBeLessThan(initialBoxes[1]!.y);
  const leftEdges = await Promise.all([
    page.getByRole("link", { name: "返回素描工作室" }), stages, content, footer.getByRole("button"),
  ].map(async (element) => (await element.boundingBox())!.x));
  expect(Math.max(...leftEdges) - Math.min(...leftEdges)).toBeLessThan(1);
  await expect(footer.getByRole("button", { name: "上一页" })).toBeDisabled();
  await expectPage(track, 1, total);

  await next.click();
  await expect(page).toHaveURL(/#\/unit\/studio\/learn\/sheet-2$/);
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
  await expect(page).toHaveURL(/#\/unit\/studio\/practice\?step=0$/);
  await expect(practice).toHaveAttribute("aria-current", "step");
  expect(await Promise.all([stages.boundingBox(), content.boundingBox()])).toEqual(initialBoxes);
  await expect(learn).not.toHaveAccessibleName(/已完成/);
  await expect(learn).not.toContainText("/");
  await expect(next).toHaveClass(/course-secondary/);
  await expectPage(track, total - 1, total);

  await page.locator(".udo-step-copy").nth(1).click();
  await expect(page).toHaveURL(/practice\?step=1$/);
  await practice.click();
  await expect(page).toHaveURL(/practice\?step=0$/);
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
  expect(await Promise.all([stages.boundingBox(), content.boundingBox()])).toEqual(initialBoxes);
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
  await mockConnector(page, (_request, { pathname, searchParams }, _route, reply) => {
    const lessonId = searchParams.get("lessonId");
    if (pathname.endsWith("/homework")) {
      return reply({
        homework:
          lessonId === "studio-02-identify"
            ? [{ homeworkId: "studio-pass", lessonId, passed: true }]
            : [],
      });
    }
    return reply({});
  });
  await openClassroom(page, "#/unit/studio/gain");
  const stages = page.getByRole("navigation", { name: "课程环节" });
  await expect(stages.getByRole("img", { name: "已完成" })).toHaveCSS("color", "rgb(46, 113, 100)");
  await expect(stages.getByRole("link", { name: /^练/ })).toHaveAccessibleName(/练.*已完成/);
  await expect(stages.getByRole("link", { name: /^学/ })).not.toHaveAccessibleName(/已完成/);
});

test("最后一课的得页进入作品集，减少动态效果时即时更新进度", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openClassroom(page, "#/unit/creation/gain");
  const footer = page.getByRole("navigation", { name: "课件导航" });
  await expect(footer.getByRole("progressbar").locator("span")).toHaveCSS(
    "transition-duration",
    "0s",
  );
  await footer.getByRole("link", { name: "打开我的画册" }).click();
  await expect(page).toHaveURL(/#\/portfolio$/);
});
test("首次跳到第三单元的得，再回学的第二页，掌握数始终为零", async ({ page }) => {
  const writes: string[] = [];
  await mockConnector(page, (request, { pathname }, _route, reply) => {
    if (request.method() !== "GET" && !pathname.endsWith("/browser/session")) writes.push(pathname);
    return reply({ homework: [], answers: [], capabilities: [], submissions: [] });
  });
  await openClassroom(page, "#/unit/perspective/learn");
  const directory = page.getByRole("navigation", { name: "课程单元目录" });
  await expect(directory.locator("[aria-current=page]")).toContainText("03");
  await expect(directory.locator("[aria-current=page]")).toContainText("透视");
  const footer = page.getByRole("navigation", { name: "课件导航" });
  const stages = page.getByRole("navigation", { name: "课程环节" });
  const gain = stages.getByRole("link", { name: "得", exact: true });
  await gain.click();
  const summary = page.locator(".gain-review");
  await expect(summary).toContainText("本课知识清单");
  await expect(summary.locator("button,a")).toHaveCount(0);
  const track = footer.getByRole("progressbar");
  const total = Number(await track.getAttribute("aria-valuemax"));
  await expectPage(track, total, total);
  await stages.getByRole("link", { name: "学", exact: true }).click();
  await footer.getByRole("link", { name: "下一页" }).click();
  await expectPage(track, 2, total);
  await gain.click();
  await expect(summary).toContainText("本课知识清单");
  await expect(summary.locator("button,a")).toHaveCount(0);
  await stages.getByRole("link", { name: "练", exact: true }).click();
  await expect(page.locator(".udo-progress-row")).toContainText("已完成 0 /");
  await expect(directory.locator(".unit-progress-tick")).toHaveCount(0);
  expect(writes).toEqual([]);
});

test("只完成透视与结业创作时，画册逐课呈现真实进度并可直达待练的一步", async ({ page }) => {
  await mockConnector(page, (_request, { pathname, searchParams }, _route, reply) => {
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
    return reply(
      pathname.endsWith("/homework")
        ? { homework }
        : { answers: [], submissions: [], capabilities: [] },
    );
  });
  await openClassroom(page, "#/unit/composition/learn");
  const directory = page.getByRole("navigation", { name: "课程单元目录" });
  await expect(directory.locator(".unit-progress-tick")).toHaveCount(2);
  await expect(directory.getByRole("link", { name: /03 透视/ })).toContainText("✓");
  await expect(directory.getByRole("link", { name: /08 创作/ })).toContainText("✓");
  await openClassroom(page, "#/portfolio");
  await expect(page.getByText("已完成 2 / 8 个单元")).toBeVisible();
  const index = page.getByRole("navigation", { name: "作品集单元" });
  await expect(index.getByRole("button", { name: /03.*透视/ })).toContainText("4 / 4");
  await expect(index.getByRole("button", { name: /08.*创作/ })).toContainText("4 / 4 步");
  await expect(index.getByRole("button").filter({ hasText: /0 \/ [1-9]/ })).toHaveCount(6);
  await expect(index.getByRole("button", { name: /待练习/ })).toHaveCount(6);
  await expect(index.getByRole("button", { name: /已完成/ })).toHaveCount(2);
  const next = page.getByRole("link", { name: /下一项练习.*走进画室.*点选一件静物/ });
  await next.click();
  await expect(page).toHaveURL(/#\/unit\/studio\/practice\?step=0$/);
  await expect(page.getByRole("heading", { name: "点选一件静物并核对名称" })).toBeVisible();
});

test("看完全部课件才标记学，支持补看和刷新", async ({ page }) => {
  await openClassroom(page, "#/unit/studio/learn");
  const check = page.locator('[data-stage="learn"] .slide-stage-check');
  const track = page.getByRole("progressbar", {name:"本课位置"});
  const count = Number(await track.getAttribute("aria-valuemax")) - 2;
  await openClassroom(page, "#/unit/studio/learn/sheet-" + count);
  await expect(check).toHaveCount(0);
  for(let i=2;i<count;i++) {
    await openClassroom(page, "#/unit/studio/learn/sheet-" + i);
    await expect(track).toHaveAttribute("aria-valuenow", String(i));
  }
  await expect(check).toBeVisible();
  await page.reload();
  await expect(check).toBeVisible();
  await openClassroom(page, "#/unit/composition/learn");
  await expect(check).toHaveCount(0);
});
