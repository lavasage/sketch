import { resumeThrough, returningStudent } from "./helpers";
import { exercisePlans, unitTitles, type UnitId } from "../services/local-connector/src/practice/plan";
import { expect, test } from "@playwright/test";
import { homeworkRow, mockArchive, onlineStatus, openClassroom } from "./helpers";

function priorWork(unit: UnitId) {
  const order = Object.keys(unitTitles);
  return exercisePlans.filter(plan => order.indexOf(plan.unit) < order.indexOf(unit))
    .flatMap(plan => (plan.stepIds ?? [plan.lessonId]).map(step => homeworkRow(0, plan.lessonId, step)));
}

test("画室首页单一入口，顶栏图标可由键盘访问并续练", async ({ page }) => {
  await mockArchive(page, []);
  await returningStudent(page);
  await openClassroom(page,"#/");
  const actions = page.locator(".print-link[aria-current]");
  await expect(actions).toHaveCount(1);
  await expect(actions).toContainText("走进画室");
  await expect(page.getByText("学素描，顺手学会 Blender")).toHaveCount(0);
  const logo = page.getByRole("img", { name: "光辉城市" });
  await logo.evaluate((img: HTMLImageElement) => img.decode());
  for (const name of ["我的画册", "课堂练习", "准备 Blender"]) {
    const icon = page.getByRole("link", { name });
    await icon.focus();
    await expect.poll(() => icon.evaluate(el => getComputedStyle(el, "::after").opacity)).toBe("1");
  }
  await mockArchive(page, priorWork("space"));
  await resumeThrough(page,"space",1);
  await openClassroom(page, "#/unit/space/practice?step=1");
  await expect(page.locator('[data-chapter="space"]')).toBeVisible();
  await page.getByRole("link", { name: "返回素描工作室" }).click();
  await expect(actions).toContainText("继续学习");
  await actions.click();
  await expect(page).toHaveURL(/space\/practice\?step=1$/);
});

test("保存的空间标记不会再催学生重新读取画面", async ({ page }) => {
  await mockArchive(page, [homeworkRow(1, "space-04-mark-layers"), ...priorWork("space")]);
  await resumeThrough(page,"space",4);
  await openClassroom(page, "#/unit/space/practice?step=3");
  await expect(page.locator(".udo-answer-image img")).toBeVisible();
  await expect(page.locator(".udo-marks-bar")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "重新标记" })).toBeDisabled();
  await page.getByRole("button", { name: "下一步", exact: true }).click();
  await expect(page).toHaveURL(/space\/practice\?step=4$/);
});

test("光影对比自动并排显示同次练习的点光和面光", async ({ page }) => {
  const lesson = "light-04-kinds";
  await mockArchive(page, [homeworkRow(3, lesson, lesson, {pointShadowCommandId: "check-1"}), homeworkRow(2, lesson, lesson, {attemptId: "other"}),
    homeworkRow(1, lesson, lesson, {passed: false}), ...priorWork("light")]);
  await page.route("**/capabilities?include=progress", route => route.fulfill({json: {
    capabilities: [], cleared: ["studio","composition","perspective","structure"], limits: { light: 3 }, passedSteps: [],
  }}));
  await openClassroom(page, "#/unit/light/practice?step=3");
  const pair = page.locator(".udo-shadow-pair img");
  await expect.poll(() => pair.evaluateAll(images => images.map(img => (img as HTMLImageElement).naturalWidth))).toEqual([401, 403]);
  await expect(page.getByRole("button", { name: "对比上次" })).toHaveCount(0);
});
test("封面未收藏时隐藏署名、居中且仅首章可进入，当前课只有一枚书签", async ({ page }) => {
  await page.route("**/local-blender/v1/**", route => route.abort());
  await returningStudent(page);
  await openClassroom(page,"#/");
  const cards = page.locator(".print-link");
  await expect(cards).toHaveCount(8);
  await expect(page.locator(".print-link[aria-current]")).toHaveCount(1);
  await expect(page.locator(".topbar-setup")).toHaveText("未连接");
  await expect(page.locator(".print-link[href]")).toHaveCount(1);
  for (const [width, height] of [[1920,1080],[1914,952],[1024,768],[1366,768],[1280,720]] as const) {
    await page.setViewportSize({ width, height });
    await page.mouse.move(1, 1);
    await expect.poll(() => page.locator(".slide-stage").evaluate(el => {
      const box = el.getBoundingClientRect();
      return Math.max(Math.abs(box.left + box.right - innerWidth), Math.abs(box.top + box.bottom - innerHeight),
        Math.abs(box.width - Math.min(innerWidth, innerHeight * 16 / 9)));
    })).toBeLessThan(1);
    const failures = await cards.evaluateAll(async links => {
      await document.fonts.ready;
      await Promise.all(links.map(link => link.querySelector("img")!.decode()));
      return links.filter(link => {
        if (link.querySelector(".print-credit")) return true;
        const key = link.parentElement!.dataset.unit;
        const image = link.querySelector("img")!;
        const rect = link.getBoundingClientRect();
        const title = link.querySelector("strong")!.getBoundingClientRect();
        return link.hasAttribute("href") !== (key === "studio") ||
          !image.currentSrc.endsWith("/levels/covers/" + key + ".jpg") ||
          rect.left < 0 || rect.right > innerWidth || rect.top < 0 || rect.bottom > innerHeight ||
          !link.contains(document.elementFromPoint(title.x + title.width/2, title.y + title.height/2));
      }).map(link => link.textContent);
    });
    expect(failures).toEqual([]);
  }
  await expect(cards.nth(3)).toHaveAttribute("aria-disabled", "true");
  await openClassroom(page, "#/unit/structure/practice?step=0");
  await expect(page).toHaveURL(/#\/$/);
  await cards.first().click();
  await expect(page.locator(".unit-progress-item[aria-disabled=true]")).toHaveCount(7);
  await page.locator(".topbar-setup").click();
  await expect(page).toHaveURL(/#prepare$/);
});

test("通过后重练失败，首页保留首次通关印章、次章和下一课入口，不显示单课进度", async ({ page }) => {
  const rows = priorWork("composition");
  await mockArchive(page, [homeworkRow(1, "studio-02-identify", "front", { passed: false }), ...rows]);
  await resumeThrough(page,"composition",0);
  await returningStudent(page);
  await openClassroom(page,"#/");
  await expect(page.locator(".print-link[href]")).toHaveCount(2);
  await expect(page.locator('[data-unit="studio"] .print-seal')).toHaveCount(1);
  await expect(page.locator(".print-progress,.print-hatching")).toHaveCount(0);
  await page.locator('[data-unit="composition"] .print-link').click();
  await expect(page.locator('[data-chapter="composition"]')).toBeVisible();
  await page.reload();
  await expect(page.locator('[data-chapter="composition"]')).toBeVisible();
  await openClassroom(page, "#/unit/studio/gain");
  await expect(page.getByRole("link", { name: "下一课" })).toHaveAttribute("href", /composition/);
});

test("连接入口常驻首页和课内页，无需悬停即可识别", async ({ page }) => {
  let online = false;
  let old = false;
  await page.route("**/local-blender/v1/**", route => {
    const path = new URL(route.request().url()).pathname;
    return route.fulfill({ json: path.endsWith("/status")
      ? online ? onlineStatus("studio-02-identify", "one", old ? "0.2.48" : undefined)
        : { protocolVersion: "0.3", blender: { state: "ready" }, extension: { state: "offline", selection: old ? { state: "selected_offline", addonVersion: "0.2.48" } : undefined } }
      : { capabilities: [], homework: [], submissions: [], answers: [] } });
  });
  await returningStudent(page);
  await openClassroom(page,"#/");
  const setup = page.locator(".topbar-setup");
  await expect(setup).toHaveText("未连接");
  await expect(setup).toBeVisible();
  const dot = setup.locator(".topbar-conn-dot");
  await expect(dot).toHaveCSS("background-color", "rgb(200, 64, 43)");
  await expect(setup).toHaveCSS("border-top-width", "0px");
  online = true;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(setup).toHaveText("已连接");
  await page.locator(".print-link").first().click();
  await expect(page.locator(".unit-progress")).toBeVisible();
  await expect(setup).toHaveText("已连接");
  await expect(setup).toBeInViewport();
  await expect(dot).toHaveCSS("background-color", "rgb(54, 89, 140)");
  await expect(setup.locator("img")).toHaveCSS("width", "24px");
  await expect(dot).toHaveCSS("width", "8px");
  await expect(setup.locator(".topbar-action-label")).toHaveCSS("color", "rgb(54, 89, 140)");
  old = true;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(setup).toHaveText("未连接");
  await expect(dot).toHaveCSS("background-color", "rgb(200, 64, 43)");
  await setup.click();
  await expect(page.locator(".game-connection strong")).toHaveText("需要更新");
  await page.mouse.move(1, 1);
  online = false;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(setup).toHaveText("未连接");
  await expect(dot).toHaveCSS("background-color", "rgb(200, 64, 43)");
  await expect(setup).toHaveCSS("border-top-width", "0px");
  await expect(setup).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
});
