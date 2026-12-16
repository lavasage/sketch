import { readFile } from "node:fs/promises";
import { currentAddonVersion, openClassroom } from "./helpers";
import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";

const filename = "3D 光影画室-学生自学使用手册.md";
const manualUrl = `/downloads/${encodeURIComponent(filename)}`;
const statuses = [
  { label: "待启动", state: "offline", selection: { state: "waiting" } },
  {
    label: "需要更新",
    state: "offline",
    selection: { state: "selected_offline", sessionId: "classroom", addonVersion: "0.2.35" },
  },
  {
    label: "已连接",
    state: "online",
    selection: {
      state: "selected_online",
      sessionId: "classroom",
      addonVersion: currentAddonVersion,
    },
  },
];

async function openPrepare(page: Page, status = statuses[0]!) {
  // Ensure every browser test exercises the local site with external networking blocked.
  await page.route("**/*", (route) =>
    new URL(route.request().url()).hostname === "127.0.0.1" ? route.fallback() : route.abort(),
  );
  await page.route("**/local-blender/v1/status", (route) =>
    route.fulfill({
      json: {
        protocolVersion: "0.2",
        blender: { state: "ready", version: "4.5.16" },
        extension: { ...status, protectsPersonalWork: true },
      },
    }),
  );
  await openClassroom(page, "#prepare");
  const card = page.getByRole("region", { name: "连接 Blender" });
  await expect(card.getByText(status.label, { exact: true })).toBeVisible();
  await expect(card.locator("#prepare-help")).toBeHidden();
  return card;
}

async function expectUnclippedPrepare(page: Page) {
  const trigger = page.getByRole("button", { name: "学生自学手册", exact: true });
  await expect(trigger).toHaveCount(1);
  await expect(page.locator(".course-header").getByRole("button", { name: "学生自学手册" })).toBeVisible();

  expect(
    await page.locator(".game-main").evaluate((main) => {
      const scrollBoxes = [
        document.documentElement,
        document.body,
        main,
        ...main.querySelectorAll(".game-prepare, .game-sheet"),
      ];
      const overflow = scrollBoxes
        .filter(
          (box) =>
            box.scrollTop !== 0 ||
            box.scrollLeft !== 0 ||
            box.scrollHeight > box.clientHeight ||
            box.scrollWidth > box.clientWidth,
        )
        .map((box) => box.className || box.tagName);
      const clipped = [...main.querySelectorAll("button, a[href], summary")]
        .filter(control => !control.closest("[hidden]"))
        .filter((control) => !control.closest("details:not([open])") || control.matches("summary"))
        .filter((control) => {
          const rect = control.getBoundingClientRect();
          const points = [
            [rect.left + 1, rect.top + 1],
            [rect.right - 1, rect.bottom - 1],
          ];
          return (
            rect.width === 0 ||
            rect.left < 0 ||
            rect.right > innerWidth ||
            rect.top < 0 ||
            rect.bottom > innerHeight ||
            points.some(([x, y]) => !control.contains(document.elementFromPoint(x!, y!)))
          );
        })
        .map((control) => control.textContent?.trim());
      return { overflow, clipped };
    }),
  ).toEqual({ overflow: [], clipped: [] });
}

for (const viewport of [
  { width: 1920, height: 1080 },
  { width: 1440, height: 900 },
  { width: 1366, height: 768 },
]) {
  for (const status of statuses) {
    test(`准备页手册入口与互斥展开态零裁切 · ${viewport.width}×${viewport.height} · ${status.label}`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize(viewport);
      const card = await openPrepare(page, status);
      await expectUnclippedPrepare(page);
      await card.getByRole("button", { name: "连接帮助" }).click();
      const summaries = card.locator("details > summary");
      for (const summary of [...(await summaries.all()), summaries.first()]) {
        await summary.click();
        await expect(card.locator("details[open]")).toHaveCount(1);
        await expect(summary.locator("..")).toHaveAttribute("open", "");
        await expectUnclippedPrepare(page);
      }
      const trigger = page.getByRole("button", { name: "学生自学手册", exact: true });
      await trigger.click();
      const dialog = page.getByRole("dialog", { name: "3D 光影画室 · 学生自学手册" });
      await expect(dialog.getByRole("heading", { name: /二、课前准备/ })).toBeVisible();
      await expect(dialog.getByRole("button", { name: "关闭", exact: true })).toBeInViewport();
      await page.keyboard.press("Escape");
      await expect(trigger).toBeFocused();
      await expect(card.locator("details[open]")).toHaveCount(1);
      await expectUnclippedPrepare(page);
      if (status.label === "需要更新") {
        await page.screenshot({ path: testInfo.outputPath(`manual-entry-${viewport.width}.png`) });
      }
    });
  }
}

test("离线阅读四区、定位八单元、下载原文并关闭回焦", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await openPrepare(page);
  const trigger = page.getByRole("button", { name: "学生自学手册", exact: true });
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "3D 光影画室 · 学生自学手册" });
  const panel = dialog.getByRole("tabpanel");
  const close = dialog.getByRole("button", { name: "关闭", exact: true });
  await expect(dialog).toBeVisible();
  await expect(close).toBeFocused();
  await expect(panel.getByRole("heading", { name: /二、课前准备/ })).toBeVisible();
  await expect(panel.getByText("网页和 Blender 各看哪里", { exact: false })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("manual-1366-prepare.png") });
  const reader = panel.locator(".paper-pages");
  await reader.press("PageDown");
  await expect(reader.locator(".paper-turn span")).toContainText("2 /");
  await expect(page.locator(".game-main")).toHaveJSProperty("scrollTop", 0);

  const firstTab = dialog.getByRole("tab", { name: "课前准备与界面" });
  await firstTab.focus();
  await firstTab.press("ArrowRight");
  await expect(dialog.getByRole("tab", { name: "常用操作" })).toBeFocused();
  await expect(panel.getByText("没有小键盘的替代方式")).toBeVisible();
  await expect(
    panel.getByText("把鼠标移到三维视口再按键", { exact: false }),
  ).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("manual-1366-shortcuts.png") });

  await dialog.getByRole("tab", { name: "八单元练习指南" }).click();
  const contents = panel.getByRole("navigation", { name: "八单元目录" });
  await expect(contents.getByRole("button")).toHaveCount(8);
  expect(await contents.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await contents.getByRole("button", { name: "单元 08｜创作" }).click();
  await expect(
    panel.locator("section").getByRole("heading", { name: /^单元 08｜/ }),
  ).toBeInViewport();
  await expect(panel.getByText("作品名称留到入册时再取", { exact: false })).toBeVisible();
  await expect(page).toHaveURL(/#prepare$/);
  await expect(page.locator(".game-main")).toHaveJSProperty("scrollTop", 0);
  await page.screenshot({ path: testInfo.outputPath("manual-1366-unit-08.png") });
  await contents.getByRole("button", { name: "单元 01｜走进画室" }).click();
  await expect(
    panel.locator("section").getByRole("heading", { name: /^单元 01｜/ }),
  ).toBeInViewport();

  const album = dialog.getByRole("tab", { name: "画册与常见问题" });
  await album.click();
  await expect(album).toHaveAttribute("aria-selected", "true");
  await expect(panel.getByText("下载 .blend", { exact: false })).toBeVisible();
  await expect(panel.getByText("换电脑前需要保存什么？", { exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("manual-1366-album.png") });

  const link = dialog.getByRole("link", { name: "下载完整手册 (.md)" });
  await expect(link).toHaveAttribute("href", `.${manualUrl}`);
  await link.press("Shift+Tab");
  await expect(panel.getByRole("button", { name: "下一页" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(link).toBeFocused();
  const source = await readFile(resolve("apps/web/public/downloads", filename));
  const response = await page.request.get(manualUrl);
  expect(response.status()).toBe(200);
  expect(source.length).toBeGreaterThan(0);
  expect(await response.body()).toEqual(source);
  const [download] = await Promise.all([page.waitForEvent("download"), link.click()]);
  expect(download.suggestedFilename()).toBe(filename);
  expect(await readFile(await download.path())).toEqual(source);

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
  await trigger.press("Enter");
  await expect(firstTab).toHaveAttribute("aria-selected", "true");
  await page.mouse.click(5, 5);
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
  await trigger.press("Enter");
  await close.click();
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
  await expectUnclippedPrepare(page);
});

test("手册资源暂时不可读时能原地重试", async ({ page }) => {
  await openPrepare(page);
  const trigger = page.getByRole("button", { name: "学生自学手册", exact: true });
  await page.route(`**${manualUrl}`, (route) => route.fulfill({ status: 503 }), { times: 1 });
  await trigger.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("alert")).toHaveText("手册暂时无法读取。");
  await dialog.getByRole("button", { name: "重试读取" }).click();
  await expect(dialog.getByRole("heading", { name: /二、课前准备/ })).toBeVisible();
});
