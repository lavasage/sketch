import { test, expect, type Page, type Route } from "@playwright/test";

async function classroom(page: Page, initiallyOnline = false, protectsPersonalWork = true) {
  let online = initiallyOnline;
  let unsaved = false;
  let rejectOpen = false;
  let holdReceipt = false;
  let releaseReceipt: (() => void) | undefined;
  let openLesson = "";
  let focused = 0;
  const opens: string[] = [];
  await page.route("**/local-blender/v1/**", async (route: Route) => {
    const { pathname, searchParams } = new URL(route.request().url());
    const lesson = searchParams.get("lessonId");
    const send = (json: unknown) => route.fulfill({ json });
    if (pathname.endsWith("/status")) return send({
      protocolVersion: "0.2", blender: { state: "ready" },
      extension: { protectsPersonalWork, state: online ? "online" : "offline", selection: {
        state: online ? "selected_online" : "waiting", sessionId: online ? "window" : null, addonVersion: "0.2.38",
      } },
      attempt: openLesson && openLesson === lesson ? { state: "connected", attemptId: openLesson } : null,
    });
    if (pathname.endsWith("/blender-launch")) return send({ blender: { state: "starting" } });
    if (pathname.endsWith("/attempts")) return send({ attemptId: route.request().postDataJSON().lessonId });
    if (pathname.endsWith("/commands")) {
      const { type, lessonId } = route.request().postDataJSON();
      expect(type).toBe("open_exercise");
      opens.push(lessonId);
      if (rejectOpen) return route.fulfill({ status: 409, json: { error: { code: "unsaved_changes" } } });
      return send({});
    }
    if (pathname.includes("/commands/")) {
      if (holdReceipt) await new Promise<void>((resolve) => { releaseReceipt = resolve; });
      if (unsaved) return send({ state: "failed", error: { code: "unsaved_changes", message: "raw diagnostic" } });
      openLesson = opens.at(-1)!;
      return send({ state: "succeeded" });
    }
    if (pathname.endsWith("/viewport")) { focused++; return send({ desktopReady: true, desktop: { foreground: true } }); }
    if (pathname.endsWith("/homework")) return send({ homework: [] });
    if (pathname.endsWith("/frames")) return send({ frames: [] });
    return send({});
  });
  return {
    connect: () => { online = true; }, block: () => { unsaved = true; },
    rejectRequest: () => { rejectOpen = true; },
    resumeLesson: (lesson: string) => { openLesson = lesson; },
    resolveChanges: () => { unsaved = false; }, hold: () => { holdReceipt = true; },
    waiting: () => Boolean(releaseReceipt),
    release: () => { holdReceipt = false; releaseReceipt?.(); },
    opens, focuses: () => focused,
  };
}

test("创作首步的操作详解、缩略图和放大示范都教绕 Y 轴侧倾 15°", async ({ page }) => {
  await classroom(page);
  await page.goto("/blender#/unit/creation/practice");
  const guide = page.locator(".udo-guide-actions");
  const lift = ["G", "Z", "0.04", "回车"];
  const tilt = ["R", "Y", "15", "回车"];
  await expect(guide.locator("kbd")).toHaveText([...lift, ...tilt]);
  const actions = [lift, tilt].map(keys => keys.join(" → "));
  const thumbnail = page.getByRole("button", { name: "放大第 1 步参考示范图" });
  await expect(thumbnail.locator("svg text")).toContainText(actions);
  await thumbnail.click();
  const expanded = page.getByRole("dialog", { name: /第 1 步 · 给这组静物取个题目/ });
  await expect(expanded.locator("svg text")).toContainText(actions);
  await expect(guide).toContainText("绕 Y 轴侧倾 15°");
});

test("首次连接后回到原来的两点透视步骤，回执到达才显示场景就绪", async ({ page }) => {
  const mock = await classroom(page);
  await page.goto("/blender#/unit/perspective/practice");
  await page.getByRole("button", { name: /第 \d+ 步 · 转到两点透视/ }).click();
  const original = await page.locator(".udo-title").innerText();
  await page.getByRole("button", { name: "连接本地 Blender", exact: true }).click();
  await expect(page).toHaveURL(/#prepare$/);
  await page.getByRole("button", { name: "启动并连接 Blender", exact: true }).click();
  await expect(page.getByText("正在连接…", { exact: true }).first()).toBeVisible();
  expect(mock.opens).toEqual([]);
  mock.connect();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  mock.hold();
  await page.getByRole("link", { name: /返回.*第 \d+ 步/ }).click();
  await expect(page.locator(".udo-title")).toHaveText(original);
  await expect(page.getByText("正在准备本步场景…", { exact: true })).toBeVisible();
  await expect.poll(mock.waiting).toBe(true);
  expect(mock.opens).toEqual(["perspective-02-corner"]);
  mock.release();
  await expect(page.getByText("场景已就绪", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "在 Blender 中练习", exact: true }).click();
  await expect.poll(mock.focuses).toBe(1);
  expect(mock.opens).toEqual(["perspective-02-corner"]);
});

test("同版本旧插件缺少个人工程保护时，回到准备页覆盖安装", async ({ page }) => {
  const mock = await classroom(page, true, false);
  await page.goto("/blender#/unit/perspective/practice?step=3");
  await page.getByRole("button", { name: "连接本地 Blender", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: /插件 ZIP 覆盖安装/ })).toBeVisible();
  await expect(page.getByRole("link", { name: "下载课堂插件 ZIP" })).toBeVisible();
  expect(mock.opens).toEqual([]);
});

test("设备在线且当前工程已经是本步时，直接续练并保持原场景", async ({ page }) => {
  const mock = await classroom(page, true);
  mock.resumeLesson("perspective-02-corner");
  await page.goto("/blender#/unit/perspective/practice?step=3");
  await expect(page.locator(".udo-title")).toHaveText("转到两点透视");
  await expect(page.getByText("场景已就绪", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "在 Blender 中练习", exact: true }).click();
  await expect.poll(mock.focuses).toBe(1);
  expect(mock.opens).toEqual([]);
});

test("连接器直接拒绝未保存的个人工程也停留在本步", async ({ page }) => {
  const mock = await classroom(page, true);
  mock.rejectRequest();
  await page.goto("/blender#/unit/perspective/practice?step=3");
  await expect(page.locator(".udo-status")).toContainText(/保存.*放弃/);
  await expect(page.getByRole("button", { name: "检查这一步", exact: true })).toBeDisabled();
  expect(mock.focuses()).toBe(0);
  expect(mock.opens).toEqual(["perspective-02-corner"]);
});

test("保存后重试立即清除红字，第二次开练回执挂起时只显示准备状态", async ({ page }) => {
  const mock = await classroom(page, true);
  mock.block();
  await page.goto("/blender#/unit/perspective/practice?step=3");
  const warning = page.locator('.udo-status[data-error="true"]');
  await expect(warning).toContainText(/保存.*放弃/);

  mock.resolveChanges();
  mock.hold();
  try {
    await page.getByRole("button", { name: "在 Blender 中练习", exact: true }).click();
    expect(await warning.count()).toBe(0);
    await expect.poll(mock.waiting).toBe(true);
    expect(mock.opens).toEqual(["perspective-02-corner", "perspective-02-corner"]);
    await expect(page.locator(".udo-root [role=status]").filter({ hasText: /\S/ }))
      .toHaveText(["正在准备本步场景…"]);
  } finally {
    mock.release();
  }
  await expect(page.getByText("场景已就绪", { exact: true })).toBeVisible();
});

test("在线个人工程拒绝切换时显示保存或放弃指引，仅在学生手动重试后打开", async ({ page }) => {
  const mock = await classroom(page, true);
  mock.block();
  await page.goto("/blender#/unit/perspective/practice?step=3");
  await expect(page.locator(".udo-status")).toContainText(/保存.*放弃/);
  await expect(page.getByText("场景已就绪", { exact: true })).toHaveCount(0);
  const target = page.getByRole("button", { name: "在 Blender 中练习", exact: true });
  await expect(target).toBeEnabled();
  expect(mock.opens).toEqual(["perspective-02-corner"]);
  mock.resolveChanges();
  await target.click();
  await expect.poll(mock.focuses).toBe(1);
  expect(mock.opens).toEqual(["perspective-02-corner", "perspective-02-corner"]);
});
