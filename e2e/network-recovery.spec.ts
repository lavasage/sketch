import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.route("http://127.0.0.1:47821/**", route => route.abort());
});

test("慢网下离开正在加载的单元，迟到的模块不会覆盖首页", async ({ page }) => {
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/unit-page-*.js", async route => {
    await waiting;
    await route.continue();
  });
  await page.goto("/#/unit/studio/learn", { waitUntil: "domcontentloaded" });
  try {
    await expect(page.locator(".route-state")).toBeVisible();
    await page.evaluate(() => { location.hash = "/"; });
    await expect(page.getByRole("navigation", { name: "课程目录" })).toBeVisible();
  } finally {
    release();
  }
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("navigation", { name: "课程目录" })).toBeVisible();
});

test("课件模块失败时可返回首页", async ({ page }) => {
  await page.route("**/unit-page-*.js", route => route.abort());
  await page.goto("/#/unit/studio/learn");
  await expect(page.getByRole("alert")).toContainText("页面加载失败");
  await page.getByText("返回画室", { exact: true }).click();
  await expect(page.getByRole("navigation", { name: "课程目录" })).toBeVisible();
});

test("课件图片失败后原位重试并放大", async ({ page }) => {
  await page.route("**/blender-lessons/**", route =>
    route.request().resourceType() === "image" ? route.abort() : route.continue());
  await page.goto("/#/unit/studio/learn");
  const retry = page.getByRole("button", { name: /^重新加载：/ }).first();
  await expect(retry).toBeVisible();
  await page.unroute("**/blender-lessons/**");
  await retry.click();
  const zoom = page.getByRole("button", { name: /^放大查看：/ }).first();
  await expect(zoom).toHaveAttribute("aria-busy", "false");
  await zoom.click();
  await expect(page.getByRole("dialog")).toBeVisible();
});

test("HTTPS 唤醒失败时引导手动启动", async ({ page, baseURL }) => {
  await page.route("https://classroom.example/sketch/**", async route => {
    const url = new URL(route.request().url());
    const response = await page.request.get(new URL(url.pathname.slice("/sketch".length), baseURL).href);
    await route.fulfill({ response });
  });
  await page.goto("https://classroom.example/sketch/#prepare");
  await expect(page.getByRole("link", { name: "下载本机助手" })).toHaveJSProperty(
    "href", "https://classroom.example/sketch/downloads/sketch-companion-win64.zip",
  );
  // Keep the host protocol handler out of the simulated offline case.
  const wake = page.getByRole("link", { name: "唤醒已装助手" });
  await wake.evaluate(link => link.addEventListener("click", event => event.preventDefault()));
  await wake.click();
  await expect(page.getByText(/正在唤醒助手/)).toBeVisible();
  await expect(page.getByRole("link", { name: "正在唤醒…" })).toBeDisabled();
  await page.getByRole("button", { name: "检测连接" }).click();
  await expect(page.getByText(/允许浏览器访问本地网络/)).toBeVisible();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.unrouteAll({ behavior: "wait" });
});
