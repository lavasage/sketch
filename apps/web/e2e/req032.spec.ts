import { expect, test, type Page } from "@playwright/test";
import { CLASSROOM_ADDON_VERSION } from "../../../services/local-connector/src/protocol";
import type { ConnectionStatus } from "../src/connection-diagnosis";
import type { HomeworkEntry } from "../src/blender-classroom-live";

const version = CLASSROOM_ADDON_VERSION;
const offline: ConnectionStatus = {
  protocolVersion: "0.2",
  blender: { state: "unconfigured" },
  extension: { state: "unpaired", selection: { state: "waiting" } },
};
const running: ConnectionStatus = {
  ...offline,
  blender: { state: "running", version: "4.5.16" },
  extension: {
    state: "online",
    protectsPersonalWork: true,
    selection: { state: "selected_online", sessionId: "classroom", addonVersion: version },
  },
  viewport: { state: "connected" },
};
const external: ConnectionStatus = {
  ...running,
  blender: offline.blender,
};
const outdated: ConnectionStatus = {
  ...offline,
  blender: { state: "ready", version: "4.5.16" },
  extension: {
    state: "offline",
    selection: { state: "selected_offline", sessionId: "classroom", addonVersion: "0.2.44" },
  },
};
const screens = [
  { width: 1920, height: 1080 },
  { width: 1440, height: 900 },
  { width: 1366, height: 768 },
];
const prepare = (page: Page) => page.getByRole("region", { name: "连接 Blender", exact: true });

async function expectPrepareFits(page: Page) {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const main = page.locator(".game-main");
  expect(await main.evaluate((element) => {
    const boxes = [
      document.documentElement,
      document.body,
      element,
      ...element.querySelectorAll(".game-prepare, .game-sheet, .game-plugin-guide"),
    ];
    const overflowing = boxes.filter((box) =>
      box.scrollWidth > box.clientWidth || box.scrollHeight > box.clientHeight ||
      box.scrollLeft !== 0 || box.scrollTop !== 0,
    ).map((box) => ({
      box: box.className || box.tagName,
      extraWidth: box.scrollWidth - box.clientWidth,
      extraHeight: box.scrollHeight - box.clientHeight,
      scrollTop: box.scrollTop,
    }));

    const clipped = Array.from(element.querySelectorAll("h1, h2, h3, p, li, a[href], button, summary, dt, dd"))
      .filter((node) => !node.closest("details:not([open])") || node.matches("summary"))
      .filter((node) => {
        const card = node.closest(".game-sheet") ?? element;
        const bounds = card.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(node);
        const rects = [node.getBoundingClientRect(), ...range.getClientRects()];
        return rects.some((rect) =>
          rect.width > 0 && rect.height > 0 &&
          (rect.left < Math.max(0, bounds.left) - 1 || rect.right > Math.min(innerWidth, bounds.right) + 1 ||
           rect.top < Math.max(0, bounds.top) - 1 || rect.bottom > Math.min(innerHeight, bounds.bottom) + 1),
        );
      }).map((node) => node.textContent?.trim());
    return { overflowing, clipped };
  })).toEqual({ overflowing: [], clipped: [] });
}

for (const viewport of screens) {
  for (const { label, status, connected } of [
    { label: "未连接", status: offline, connected: false },
    { label: "需要更新", status: outdated, connected: false },
    { label: "已连接", status: running, connected: true },
    { label: "外部已接入", status: external, connected: true },
  ]) {
    test(`D-03 / D-06 准备页 ${viewport.width}×${viewport.height} · ${label}`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport);
      await page.route("**/local-blender/v1/status", (route) => route.fulfill({ json: status }));
      if (status === offline) {
        await page.route("**/downloads/sketch_classroom.zip", (route) => route.fulfill({ status: 404 }));
      }
      await page.goto("/blender#prepare");
      const card = prepare(page);
      const connectionLabel = connected ? "已连接" : "未连接";
      await expect(page.getByRole("link", { name: `准备 Blender（${connectionLabel}）` })).toBeVisible();
      await expect(card.getByText(connected ? "已连接" : label, { exact: true })).toBeVisible();

      if (connected) await expect(page.getByText(`已检测到课堂插件 v${version}。`)).toBeVisible();
      if (status === external) {
        await expect(card.getByText("已接入当前 Blender 窗口（手动打开），可以直接去上课。")).toBeVisible();
        await expect(card.getByRole("link", { name: "进入第一课" })).toBeVisible();
        await expect(card).not.toContainText(/未连接|请双击离线课堂文件夹/);
        await expect(page.getByText("已检测到当前使用的 Blender。")).toBeVisible();
      }

      const guide = card.getByRole("list", { name: /装课堂插件/ });
      await expect(guide.getByRole("listitem")).toHaveText([
        status === offline ? /extension.*sketch_classroom\.zip/ : /下载.*sketch_classroom\.zip/,
        /编辑 → 偏好设置 → 获取扩展.*从磁盘安装.*安装后启用/,
        /按 N 打开侧栏.*课堂.*接入此窗口/,
      ]);
      if (status === outdated) await expect(guide).toContainText("确认覆盖安装");
      await expectPrepareFits(page);
      await page.screenshot({ path: testInfo.outputPath("prepare.png") });

      for (const summary of await card.locator("details > summary").all()) {
        await summary.click();
        await expect(card.locator("details[open]")).toHaveCount(1);
        await expectPrepareFits(page);
      }
    });
  }
}

test("D-03 首次加载检测安装路径，随后切回准备页仍沿用同一检测结果", async ({ page }) => {
  const status = { ...outdated, extension: offline.extension };
  let release = () => {};
  const firstProbe = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/local-blender/v1/status", async (route) => {
    await firstProbe;
    await route.fulfill({ json: status });
  });
  try {
    await page.goto("/blender#prepare");
    await expect(page.getByText("正在检测 Blender…")).toBeVisible();
  } finally {
    release();
  }
  const detected = page.getByText("已找到可用的 Blender。", { exact: true });
  await expect(detected).toBeVisible();
  const revisitProbe = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/local-blender/v1/status", async (route) => {
    await revisitProbe;
    await route.fulfill({ json: status });
  });
  try {
    await page.getByRole("link", { name: "返回素描工作室" }).click();
    await page.getByRole("link", { name: "准备 Blender（未连接）" }).click();
    await expect(detected).toBeVisible({ timeout: 3_000 });
    await expect(page.getByText("已装好时，请在右侧选择 Blender 的安装路径。")).toHaveCount(0);
  } finally {
    release();
  }
});

const studioHomework: HomeworkEntry = {
  homeworkId: "studio-work",
  attemptId: "studio-attempt",
  lessonId: "studio-02-identify",
  commandId: "studio-command",
  score: 1,
  stars: 3,
  passed: true,
  savedAt: "2026-12-01T12:00:00Z",
  imageState: "missing",
  image: null,
};

for (const hasHomework of [false, true]) {
  test(`D-05 画册按课程目录从 01 到 08 排列 · ${hasHomework ? "有作业" : "空画册"}`, async ({ page }) => {
    await page.route("**/local-blender/v1/**", (route) => {
      const { pathname, searchParams } = new URL(route.request().url());
      if (pathname.endsWith("/status")) return route.fulfill({ json: offline });
      if (pathname.endsWith("/homework")) {
        const matches = searchParams.get("lessonId") === studioHomework.lessonId;
        return route.fulfill({ json: { homework: hasHomework && matches ? [studioHomework] : [] } });
      }
      return route.fulfill({ json: { answers: [], submissions: [], capabilities: [] } });
    });
    await page.goto("/blender#/portfolio");
    await expect(page.getByText(`已完成 ${hasHomework ? 1 : 0} / 8 个单元`)).toBeVisible();
    const index = page.getByRole("navigation", { name: "作品集单元" });
    await expect(index.locator("button > small")).toHaveText(["01", "02", "03", "04", "05", "06", "07", "08"]);
    await expect(index.getByRole("button", { name: /01.*走进画室/ })).toContainText(hasHomework ? "已完成" : "待练习");
  });
}
