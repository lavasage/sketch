import { resumeThrough } from "./helpers";
import { test, expect, type Locator, type Page } from "@playwright/test";
import { currentAddonVersion, mockConnector, openClassroom, viewports } from "./helpers";

async function classroom(page: Page, initiallyOnline = false, protectsPersonalWork = true, cachedAddonVersion?: string) {
  let online = initiallyOnline;
  let selected = initiallyOnline || cachedAddonVersion !== undefined;
  let unsaved = false;
  let rejectOpen = false;
  let holdReceipt = false;
  let releaseReceipt: (() => void) | undefined;
  let openLesson = "";
  let nativeStep: { revision: string; lessonId: string; stepId: string } | undefined;
  let focused = 0;
  const opens: string[] = [];
  await mockConnector(page, async (request, { pathname, searchParams }, route, send) => {
    const lesson = searchParams.get("lessonId");
    if (pathname.endsWith("/status"))
      return send({
        protocolVersion: "0.2",
        blender: { state: "ready" },
        extension: {
          nativePractice: !!nativeStep, nativeStep,
          protectsPersonalWork,
          state: online ? "online" : "offline",
          selection: {
            state: online ? "selected_online" : selected ? "selected_offline" : "waiting",
            sessionId: selected ? "window" : null,
            addonVersion: online
              ? protectsPersonalWork
                ? currentAddonVersion
                : "0.2.36"
              : selected
                ? cachedAddonVersion
                : null,
          },
        },
        attempt:
          openLesson && openLesson === lesson
            ? { state: "connected", attemptId: openLesson }
            : null,
      });
    if (pathname.endsWith("/blender-launch")) {
      selected = false;
      return send({ blender: { state: "starting" } });
    }
    if (pathname.endsWith("/blender-picker")) return route.fulfill({ status: 202, json: {} });
    if (pathname.endsWith("/attempts")) return send({ attemptId: request.postDataJSON().lessonId });
    if (pathname.endsWith("/commands")) {
      const { type, lessonId } = request.postDataJSON();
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
    native: (lessonId: string) => {
      openLesson = lessonId;
      nativeStep = { revision: lessonId, lessonId, stepId: lessonId };
    },
    connect: () => { online = true; selected = true; }, block: () => { unsaved = true; },
    installPlugin: () => { protectsPersonalWork = true; },
    rejectRequest: () => { rejectOpen = true; },
    resumeLesson: (lesson: string) => { openLesson = lesson; },
    resolveChanges: () => { unsaved = false; }, hold: () => { holdReceipt = true; },
    waiting: () => Boolean(releaseReceipt),
    release: () => { holdReceipt = false; releaseReceipt?.(); },
    opens, focuses: () => focused,
  };
}

async function expectPrepareActionInView(action: Locator, card: Locator, scrollport: Locator) {
  expect(await card.evaluate((element) => element.scrollHeight - element.clientHeight)).toBe(0);
  expect(await scrollport.evaluate((element) => element.scrollHeight - element.clientHeight)).toBe(0);
  await expect(scrollport).toHaveJSProperty("scrollTop", 0);
  await expect(action).toBeVisible();
  const button = (await action.boundingBox())!;
  const viewport = { x: 0, y: 0, ...action.page().viewportSize()! };
  for (const area of [viewport, (await card.boundingBox())!, (await scrollport.boundingBox())!]) {
    expect(button.x).toBeGreaterThanOrEqual(area.x);
    expect(button.y).toBeGreaterThanOrEqual(area.y);
    expect(button.x + button.width).toBeLessThanOrEqual(area.x + area.width);
    expect(button.y + button.height).toBeLessThanOrEqual(area.y + area.height);
  }
  const labelFits = await action.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const label = range.getBoundingClientRect();
    const bounds = element.getBoundingClientRect();
    return label.width > 0 && label.height > 0 &&
      label.left >= bounds.left && label.right <= bounds.right &&
      label.top >= bounds.top && label.bottom <= bounds.bottom;
  });
  expect(labelFits).toBe(true);
  return button;
}

test("首次连接后回到原来的两点透视步骤，回执到达才显示场景就绪", async ({ page }) => {
  const mock = await classroom(page);
  await resumeThrough(page,"perspective",1);
  await openClassroom(page, "#/unit/perspective/practice");
  await page.getByRole("button", { name: /第 \d+ 步 · 转到两点透视/ }).click();
  const original = await page.locator(".udo-title").innerText();
  await page.locator(".topbar-setup").click();
  await expect(page).toHaveURL(/#prepare$/);
  await page.getByRole("button", { name: "启动并连接 Blender", exact: true }).click();
  await expect(page.getByText("正在连接…", { exact: true }).first()).toBeVisible();
  expect(mock.opens).toEqual([]);
  mock.connect();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  mock.hold();
  await page.getByRole("link", { name: "已连接，进入画室" }).click();
  await expect(page.locator(".udo-title")).toHaveText(original);
  await expect(page.getByText("正在准备本步场景…", { exact: true })).toBeVisible();
  await expect.poll(mock.waiting).toBe(true);
  expect(mock.opens).toEqual(["perspective-02-corner"]);
  mock.release();
  await expect(page.getByText("场景已就绪", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "切到 Blender", exact: true }).click();
  await expect.poll(mock.focuses).toBe(1);
  expect(mock.opens).toEqual(["perspective-02-corner"]);
});

test("空间遮挡直接检查同一目标，缩略图与放大图同步", async ({ page }) => {
  const mock = await classroom(page, true);
  mock.resumeLesson("space-02-overlap");
  await page.route("**/attempts/space-02-overlap/commands/*", route => route.fulfill({
    json: { state: "succeeded", result: { snapshot: { added: [
      { role: "back", name: "后景圆柱" }, { role: "front", name: "数学课本" }, { role: "middle", name: "手捏小罐" },
    ] } } },
  }));
  const intents: string[] = [];
  await page.route("**/commands", async route => {
    const request = route.request().postDataJSON();
    if (request.type !== "read_scene") return route.fallback();
    intents.push(request.intentId);
    return route.fulfill({ json: {} });
  });
  await page.route("**/capabilities?include=progress", route => route.fulfill({json: {
    capabilities: [], cleared: ["studio","composition","perspective","structure","light","material"], limits: {space: 1}, passedSteps: [],
  }}));
  await openClassroom(page, "#/unit/space/practice?step=1");
  const choice = page.getByRole("combobox", { name: "我要保留的画面" });
  const thumbnail = page.getByRole("button", { name: "放大第 2 步参考示范图" });
  const submit = page.getByRole("button", { name: "检查这一步" });
  await expect.poll(() => mock.opens).toEqual(["space-02-overlap"]);
  await expect(choice).toHaveCount(0);
  await expect(page.locator(".udo-layer-names")).toHaveText("大纲：前景「数学课本」 · 中景「手捏小罐」 · 后景「后景圆柱」");
  await thumbnail.click();
  await expect(page.getByRole("dialog").getByRole("img")).toHaveAttribute("src", /07-2\.jpg$/);
  await page.keyboard.press("Escape");
  await submit.click();
  await expect.poll(() => intents).toEqual([undefined]);
});

for (const [width, height] of viewports) {
  test(`旧插件缓存且 Blender 已关闭时，从练习经准备页直接启动并连接 · ${width}×${height}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height });
    const mock = await classroom(page, false, false, "0.2.35");
    await resumeThrough(page, "perspective", 1);
  await openClassroom(page, "#/unit/perspective/practice?step=1");
    await page.locator(".topbar-setup").click();
    await expect(page).toHaveURL(/#prepare$/);

    const card = page.getByRole("region", { name: "连接 Blender" });
    const scrollport = page.locator(".game-main");
    await expect(card.getByText("需要更新", { exact: true })).toBeVisible();
    const launch = card.getByRole("button", { name: "重新启动 Blender", exact: true });
    await expect(launch).toBeEnabled();
    await expectPrepareActionInView(launch, card, scrollport);
    await expect(card.locator("#prepare-help")).toBeHidden();
    await expect(card.locator(".game-primary")).toHaveCount(1);
    await page.route("**/downloads/sketch_classroom-update.json", route => route.fulfill({json:{version:currentAddonVersion}}));
    await card.getByRole("button",{name:"连接帮助"}).click();
    await card.getByText("覆盖安装课堂插件",{exact:true}).click();
    const download = card.getByRole("link", { name: "下载课堂插件 ZIP" });
    await expect(download).toHaveAttribute("href", "./downloads/sketch_classroom.zip");
    await expect(page.getByRole("link", { name: "下载课堂插件 ZIP" })).toHaveCount(1);
    const guide = card.getByRole("list", { name: "覆盖安装课堂插件" });
    await expect(guide).toBeVisible();
    await expect(guide.getByRole("listitem")).toHaveText([
      /sketch_classroom\.zip.*下载.*文件夹/,
      /编辑 \/ 偏好设置 \/ 获取扩展.*右上角.*从磁盘安装….*sketch_classroom\.zip.*覆盖安装.*Edit \/ Preferences \/ Get Extensions \/ Install from Disk\.\.\./,
      /回到本页.*重新启动 Blender.*重新连接/,
    ]);
    const bounds = await card.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      const doc = document.documentElement;
      const visible = [...element.querySelectorAll("ol, li, a, button")]
        .filter((node) => !node.closest("details:not([open])"));
      return {
        noScroll: doc.scrollWidth === doc.clientWidth && doc.scrollHeight === doc.clientHeight,
        cardFits: rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight,
        contentFits: element.scrollWidth <= element.clientWidth && element.scrollHeight <= element.clientHeight &&
          visible.every((node) => {
            const item = node.getBoundingClientRect();
            return item.left >= rect.left && item.top >= rect.top && item.right <= rect.right && item.bottom <= rect.bottom;
          }),
      };
    });
    expect(bounds).toEqual({ noScroll: true, cardFits: true, contentFits: true });
    expect((await download.boundingBox())!.y).toBeLessThan((await guide.boundingBox())!.y);
    await page.screenshot({ path: testInfo.outputPath("prepare-update.png") });
    const zip = page.waitForEvent("download");
    await download.click();
    expect((await zip).suggestedFilename()).toBe("sketch_classroom.zip");

    const details = card.getByText("查看连接详情", { exact: true });
    const attach = card.getByText("使用已经打开的 Blender", { exact: true });
    const detailsPanel = details.locator("..");
    const attachPanel = attach.locator("..");
    const picker = card.getByRole("button", { name: "重新选择 Blender 路径", exact: true });
    const usePairCode = card.getByRole("button", { name: "无法接入？使用配对码", exact: true });
    await details.click();
    await expect(detailsPanel).toHaveAttribute("open", "");
    await expect(detailsPanel.getByText("0.2.35", { exact: true })).toBeVisible();
    await expect(scrollport).toHaveJSProperty("scrollTop", 0);
    await expectPrepareActionInView(picker, card, scrollport);
    await page.screenshot({ path: testInfo.outputPath("prepare-update-details.png") });

    await attach.click();
    await expect(attachPanel).toHaveAttribute("open", "");
    await expect(detailsPanel).not.toHaveAttribute("open");
    await expect(picker).toBeHidden();
    await usePairCode.click();
    await expectPrepareActionInView(card.getByRole("button", { name: "生成配对码" }), card, scrollport);

    await expect(scrollport).toHaveJSProperty("scrollTop", 0);
    const summary = await expectPrepareActionInView(details, card, scrollport);
    await page.mouse.click(summary.x + summary.width / 2, summary.y + summary.height / 2);
    await expect(detailsPanel).toHaveAttribute("open", "");
    await expect(attachPanel).not.toHaveAttribute("open");
    await expect(scrollport).toHaveJSProperty("scrollTop", 0);
    const button = await expectPrepareActionInView(picker, card, scrollport);
    await page.screenshot({ path: testInfo.outputPath("prepare-update-details-after-switch.png") });
    const [response] = await Promise.all([
      page.waitForResponse("**/local-blender/v1/setup/blender-picker"),
      page.mouse.click(button.x + button.width / 2, button.y + button.height / 2),
    ]);
    expect(response.request().method()).toBe("POST");
    expect(response.status()).toBe(202);
    await expect(card.getByText("请在打开的文件选择窗口里选择 Blender 程序。")).toBeVisible();
    await expect(scrollport).toHaveJSProperty("scrollTop", 0);
    await expectPrepareActionInView(picker, card, scrollport);

    await attach.click();
    await expectPrepareActionInView(card.getByRole("button", { name: "取消", exact: true }), card, scrollport);
    await card.getByRole("button", { name: "取消", exact: true }).click();
    await expectPrepareActionInView(usePairCode, card, scrollport);
    await attach.click();

    const reconnect = card.getByRole("button", { name: "重新连接", exact: true });
    await Promise.all([page.waitForResponse("**/local-blender/v1/status"), reconnect.click()]);
    await expect(card.getByText("需要更新", { exact: true })).toBeVisible();
    mock.installPlugin();
    const [launched] = await Promise.all([
      page.waitForResponse("**/local-blender/v1/setup/blender-launch"),
      launch.click(),
    ]);
    expect(launched.request().method()).toBe("POST");
    expect(launched.ok()).toBe(true);
    await expect(card.getByRole("button", { name: "正在连接…" })).toBeDisabled();
    mock.connect();
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(card.getByText("已连接", { exact: true })).toBeVisible();
    await expect(guide).toHaveCount(0);
    expect(mock.opens).toEqual([]);
    await details.click();
    await expect(detailsPanel.getByText(currentAddonVersion, { exact: true })).toBeVisible();
    await card.getByRole("link", { name: "已连接，进入画室" }).click();
    await expect(page).toHaveURL(/\/perspective\/practice\?step=1$/);
    await expect(page.getByText("场景已就绪", { exact: true })).toBeVisible();
    expect(mock.opens).toEqual(["perspective-02-corner"]);
  });
}

test("已接入的 Blender 窗口覆盖安装后，可就地重新连接", async ({ page }) => {
  const mock = await classroom(page, true, false);
  await openClassroom(page, "#prepare");
  const card = page.getByRole("region", { name: "连接 Blender" });
  await expect(card.getByText("需要更新", { exact: true })).toBeVisible();
  await expect(card.getByRole("button", { name: "启动并连接 Blender", exact: true })).toBeEnabled();
  mock.installPlugin();
  await card.getByRole("button",{name:"连接帮助"}).click();
  await card.getByRole("button", { name: "重新连接", exact: true }).click();
  await expect(card.getByText("已连接", { exact: true })).toBeVisible();
});

test("手动安装仅在连接帮助中展开", async ({ page }) => {
  await classroom(page);
  await openClassroom(page, "#prepare");
  const card = page.getByRole("region", { name: "连接 Blender" });
  await expect(card.getByRole("link", { name: "下载课堂插件 ZIP" })).toHaveCount(0);
  await page.route("**/downloads/sketch_classroom-update.json", route => route.fulfill({json:{version:currentAddonVersion}}));
  await card.getByRole("button",{name:"连接帮助"}).click();
  await card.getByText("手动安装课堂插件",{exact:true}).click();
  await expect(card.getByRole("link", { name: "下载课堂插件 ZIP" })).toBeVisible();
  const guide = card.getByRole("list", { name: "手动安装课堂插件" });
  await expect(guide.getByRole("listitem")).toHaveText([
    /sketch_classroom\.zip.*下载.*文件夹/,
    /编辑 \/ 偏好设置 \/ 获取扩展.*右上角.*从磁盘安装….*sketch_classroom\.zip/,
    /回到本页.*启动并连接 Blender/,
  ]);
  await expect(page.getByText("编辑 / 偏好设置 / 获取扩展", { exact: true })).toHaveCount(1);
});

test("设备在线且当前工程已经是本步时，直接续练并保持原场景", async ({ page }) => {
  const mock = await classroom(page, true);
  mock.resumeLesson("perspective-02-corner");
  await resumeThrough(page, "perspective", 1);
  await openClassroom(page, "#/unit/perspective/practice?step=1");
  await expect(page.locator(".udo-title")).toHaveText("转到两点透视");
  await expect(page.getByText("场景已就绪", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "切到 Blender", exact: true }).click();
  await expect.poll(mock.focuses).toBe(1);
  expect(mock.opens).toEqual([]);
});

test("连接器直接拒绝未保存的个人工程也停留在本步", async ({ page }) => {
  const mock = await classroom(page, true);
  mock.rejectRequest();
  await resumeThrough(page, "perspective", 1);
  await openClassroom(page, "#/unit/perspective/practice?step=1");
  await expect(page.locator(".udo-status")).toContainText(/保存.*放弃/);
  await expect(page.getByRole("button", { name: "检查这一步", exact: true })).toBeDisabled();
  expect(mock.focuses()).toBe(0);
  expect(mock.opens).toEqual(["perspective-02-corner"]);
});

test("保存后重试立即清除红字，第二次开练回执挂起时只显示准备状态", async ({ page }) => {
  const mock = await classroom(page, true);
  mock.block();
  await resumeThrough(page, "perspective", 1);
  await openClassroom(page, "#/unit/perspective/practice?step=1");
  const warning = page.locator('.udo-status[data-error="true"]');
  await expect(warning).toContainText(/保存.*放弃/);

  mock.resolveChanges();
  mock.hold();
  try {
    await page.getByRole("button", { name: "重试打开", exact: true }).click();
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
  await resumeThrough(page, "perspective", 1);
  await openClassroom(page, "#/unit/perspective/practice?step=1");
  await expect(page.locator(".udo-status")).toContainText(/保存.*放弃/);
  await expect(page.getByText("场景已就绪", { exact: true })).toHaveCount(0);
  const target = page.getByRole("button", { name: "重试打开", exact: true });
  await expect(target).toBeEnabled();
  expect(mock.opens).toEqual(["perspective-02-corner"]);
  mock.resolveChanges();
  await target.click();
  await expect.poll(mock.focuses).toBe(1);
  expect(mock.opens).toEqual(["perspective-02-corner", "perspective-02-corner"]);
});

test("Blender 内切章后旧网页停止检查，不会自动抢回练习", async ({ page }) => {
  const client = await classroom(page, true);
  await resumeThrough(page, "space", 0);
  await openClassroom(page, "#/unit/space/practice?step=0");
  await expect(page.getByText("场景已就绪", { exact: true })).toBeVisible();
  client.native("material-04-glass");
  await expect(page.getByText(/Blender 已换到其他步骤/)).toBeVisible({ timeout: 10000 });
  await expect(page.getByRole("button", { name: "检查这一步", exact: true })).toBeDisabled();
  expect(client.opens).toEqual(["space-01-layers"]);
  await page.getByRole("button", { name: "恢复本步" }).click();
  await expect(page.getByText("场景已就绪", { exact: true })).toBeVisible();
  expect(client.opens).toEqual(["space-01-layers", "space-01-layers"]);
});

test("新版助手准备页指向原生课堂菜单", async ({ page }) => {
  const client = await classroom(page, true);
  client.native("space-01-layers");
  await openClassroom(page, "#prepare");
  await expect(page.getByText(/课堂 \/ 选择练习/)).toBeVisible();
});

test("准备页默认只有一个主操作，帮助不提供不匹配的插件", async ({page})=>{
  await classroom(page,false,false,"0.2.35");
  await page.route("**/downloads/sketch_classroom-update.json",route=>route.fulfill({json:{version:"0.2.35"}}));
  await openClassroom(page,"#prepare");
  const card=page.getByRole("region",{name:"连接 Blender"});
  await expect(card.locator(".game-primary")).toHaveCount(1);
  await expect(card.locator("#prepare-help")).toBeHidden();
  await card.locator(".prepare-photo img").evaluate((img: HTMLImageElement)=>img.decode());
  await card.getByRole("button",{name:"连接帮助"}).click();
  await card.getByText("覆盖安装课堂插件",{exact:true}).click();
  await expect(card.getByText(/暂无匹配的插件包/)).toBeVisible();
  await expect(card.getByRole("link",{name:"下载课堂插件 ZIP"})).toHaveCount(0);
  await card.getByRole("button",{name:"收起帮助"}).click();
  await expect(card.locator('.prepare-art[data-mode="tools"] .desk-tools')).toBeVisible();
});
