import { readFile } from "node:fs/promises";
import { currentAddonVersion, openClassroom } from "./helpers";
import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";

const filename = "3D 光影画室-学生自学使用手册.md";
const manualUrl = `/downloads/${encodeURIComponent(filename)}`;
const statuses = [
  { label: "未连接", state: "offline", selection: { state: "waiting" } },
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
  if (status.state === "offline") {
    await expect(card.getByRole("link", { name: "下载课堂插件 ZIP" })).toBeVisible();
  }
  return card;
}

async function expectUnclippedPrepare(page: Page) {
  const heading = page.locator(".game-page-heading");
  const title = heading.getByRole("heading", { name: "准备工具", exact: true });
  const trigger = heading.getByRole("button", { name: "学生自学手册", exact: true });
  await expect(trigger).toBeVisible();
  const titleBox = (await title.boundingBox())!;
  const buttonBox = (await trigger.boundingBox())!;
  expect(buttonBox.x).toBeGreaterThanOrEqual(titleBox.x + titleBox.width);
  expect(buttonBox.y).toBeGreaterThanOrEqual(titleBox.y - 1);
  expect(buttonBox.y + buttonBox.height).toBeLessThanOrEqual(titleBox.y + titleBox.height + 1);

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
      await expect(dialog.getByRole("heading", { name: /课前 5 分钟准备/ })).toBeVisible();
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
  await expect(panel.getByRole("heading", { name: /课前 5 分钟准备/ })).toBeVisible();
  await expect(panel.getByText("网页课堂界面分工", { exact: false })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("manual-1366-prepare.png") });
  const reader = panel.locator(".student-manual-reader");
  await reader.press("PageDown");
  await expect.poll(() => reader.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
  await expect(page.locator(".game-main")).toHaveJSProperty("scrollTop", 0);

  const firstTab = dialog.getByRole("tab", { name: "课前准备与界面" });
  await firstTab.focus();
  await firstTab.press("ArrowRight");
  await expect(dialog.getByRole("tab", { name: "必背快捷键" })).toBeFocused();
  await expect(panel.getByRole("columnheader", { name: "没有小键盘的替代方式" })).toBeVisible();
  await expect(
    panel.getByText("务必先把鼠标移回中间的三维视口区域", { exact: false }),
  ).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("manual-1366-shortcuts.png") });

  await dialog.getByRole("tab", { name: "八单元 35 步指南" }).click();
  const contents = panel.getByRole("navigation", { name: "八单元目录" });
  await expect(contents.getByRole("button")).toHaveCount(8);
  await contents.getByRole("button", { name: "单元 08｜赏析与创作" }).click();
  await expect(
    panel.locator("section:focus").getByRole("heading", { name: /^单元 08｜/ }),
  ).toBeInViewport();
  await expect(panel.getByText("为作品落款", { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/#prepare$/);
  await expect(page.locator(".game-main")).toHaveJSProperty("scrollTop", 0);
  await page.screenshot({ path: testInfo.outputPath("manual-1366-unit-08.png") });
  await contents.getByRole("button", { name: "单元 01｜走进画室" }).click();
  await expect(
    panel.locator("section:focus").getByRole("heading", { name: /^单元 01｜/ }),
  ).toBeInViewport();

  const album = dialog.getByRole("tab", { name: "画册与常见问题" });
  await album.click();
  await expect(album).toHaveAttribute("aria-selected", "true");
  await expect(panel.getByText("保存作品文件", { exact: false })).toBeVisible();
  await expect(panel.getByText("能离线使用吗？", { exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("manual-1366-album.png") });

  const link = dialog.getByRole("link", { name: "下载完整手册 (.md)" });
  await expect(link).toHaveAttribute("href", manualUrl);
  await link.press("Shift+Tab");
  await expect(reader).toBeFocused();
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
  await expect(dialog.getByRole("heading", { name: /课前 5 分钟准备/ })).toBeVisible();
});
