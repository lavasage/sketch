/* global document, requestAnimationFrame, location, innerWidth, innerHeight, getComputedStyle, localStorage -- Playwright page callbacks run in Chromium. */
import { readFileSync } from "node:fs";
/** Run against the built classroom with its own connector and data directory. */
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium, expect } from "@playwright/test";

const base = process.argv[2] ?? "http://127.0.0.1:5188/blender";
const evidence = process.argv[3];
const viewports = [
  { width: 1920, height: 1080 },
  { width: 1366, height: 768 },
  { width: 1440, height: 900 },
];
const units = ["studio", "composition", "perspective", "structure", "light", "material", "space", "creation"];
const sections = ["learn", "practice", "gain"];
const manifest = JSON.parse(readFileSync(new URL("../../../docs/design/course/course.manifest.json", import.meta.url)));
const addonUpdate = JSON.parse(readFileSync(new URL("../public/downloads/sketch_classroom-update.json", import.meta.url)));
const leaked =
  /\b(?:subject-cube|subject-sphere|wall-right|lamp-base|lamp-rod|lamp-shade|stepId|groundPlaneZ|viewportCardinal|selected_online|window_focus_failed)\b|场景快照|回执|MCP/;
const stageFrames = [".udo-left", ".udo-guide", ".udo-answer", ".udo-actions"];

async function settled(page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images].map((img) => img.decode().catch(() => {})));
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  });
}

async function open(page, hash, expected = hash) {
  await page.goto(`${base}${hash}`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction((value) => location.hash === value, expected);
  await page.locator(".slide-stage > main").waitFor();
  await settled(page);
}

async function inspect(page, where, failures) {
  const { issues, text } = await page.evaluate(() => {
    const stage = document.querySelector(".slide-stage");
    const viewport = document.documentElement;
    const issues = [];
    const bounds = stage.getBoundingClientRect();
    if (stage.clientWidth !== 1920 || stage.clientHeight !== 1080) issues.push("画布尺寸改变");
    if (
      viewport.scrollWidth > viewport.clientWidth + 1 ||
      viewport.scrollHeight > viewport.clientHeight + 1
    ) {
      issues.push("文档出现滚动");
    }
    if (
      bounds.left < -1 ||
      bounds.top < -1 ||
      bounds.right > innerWidth + 1 ||
      bounds.bottom > innerHeight + 1
    ) {
      issues.push("画布超出窗口");
    }
    const describe = (node) => (node.getAttribute("class") || node.tagName).slice(0, 70);
    const inside = (inner, outer) =>
      inner.left >= outer.left - 1 &&
      inner.right <= outer.right + 1 &&
      inner.top >= outer.top - 1 &&
      inner.bottom <= outer.bottom + 1;
    for (const el of stage.querySelectorAll("*")) {
      if (
        !el.clientWidth ||
        el.clientHeight <= 1 ||
        !el.textContent?.trim() ||
        el.closest("details:not([open])")
      )
        continue;
      const style = getComputedStyle(el);
      if (
        ["auto", "scroll", "hidden"].includes(style.overflowY) &&
        el.scrollHeight > el.clientHeight + 1
      ) {
        issues.push(`${describe(el)} 纵向裁切或滚动 ${el.scrollHeight}>${el.clientHeight}`);
      }
      if (
        ["auto", "scroll", "hidden"].includes(style.overflowX) &&
        el.scrollWidth > el.clientWidth + 1
      ) {
        issues.push(`${describe(el)} 横向裁切或滚动 ${el.scrollWidth}>${el.clientWidth}`);
      }
    }
    const interactive = stage.querySelectorAll(
      "button, a[href], input, textarea, select, summary, [role='button'], .udo-answer-slot",
    );
    for (const el of interactive) {
      if (el.closest("details:not([open])") && !el.matches("summary")) continue;
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;
      if (!inside(rect, bounds)) issues.push(`${describe(el)} 超出画布`);
      const inChrome = el.closest(
        ".course-header, .unit-directory-tabs, .course-footer, footer",
      );
      if (!inChrome && !el.closest("[role='dialog']")) {
        const end = ((rect.bottom - bounds.top) / bounds.height) * 1080;
        if (end > 1001) issues.push(`${describe(el)} 超出课堂内容区`);
      }
      for (
        let parent = el.parentElement;
        parent && parent !== stage;
        parent = parent.parentElement
      ) {
        const style = getComputedStyle(parent);
        if (
          (style.overflowX === "hidden" || style.overflowY === "hidden") &&
          !inside(rect, parent.getBoundingClientRect())
        ) {
          issues.push(`${describe(el)} 被 ${describe(parent)} 裁掉`);
          break;
        }
      }
    }
    for (const image of stage.querySelectorAll("img")) {
      if (image.complete && image.currentSrc && !image.naturalWidth)
        issues.push(`图片未加载 ${image.alt}`);
    }
    const learn = stage.querySelector("[data-slide-step=learn] .slide-content");
    if (learn) {
      const contentBounds = learn.getBoundingClientRect();
      const walker = document.createTreeWalker(learn, 4 /* SHOW_TEXT */);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const owner = node.parentElement;
        if (!node.textContent.trim() || owner.closest("[aria-hidden=true], .lecture-sr-only")) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const line of range.getClientRects()) {
          if (!line.width || !line.height) continue;
          if (!inside(line, contentBounds)) {
            issues.push(`文字越出图文区：${node.textContent.slice(0, 18)}`);
            break;
          }
          const atLine = document.elementFromPoint(line.x + line.width / 2, line.y + line.height / 2);
          if (!atLine || !(owner.contains(atLine) || atLine.contains(owner))) {
            issues.push(`文字被遮挡：${node.textContent.slice(0, 18)}`);
            break;
          }
        }
      }
      for (const image of learn.querySelectorAll("figure img")) {
        const rect = image.getBoundingClientRect();
        if (!image.naturalWidth || !rect.width || !rect.height || !inside(rect, contentBounds)) {
          issues.push(`图版未完整显示：${image.alt}`);
        }
      }
    }
    if (stage.querySelector(".udo-root")) {
      const slot = stage.querySelector(".udo-answer-slot").getBoundingClientRect();
      const guide = stage.querySelector(".udo-guide").getBoundingClientRect();
      const guideCopy = stage.querySelector(".udo-guide-copy").getBoundingClientRect();
      if (slot.width < 480 || slot.height < 230) issues.push("作答框过小");
      if (!inside(guideCopy, guide)) issues.push("操作指导超出说明框");
      const caption = stage.querySelector(".udo-demo-caption");
      if (caption) {
        const rect = caption.getBoundingClientRect();
        const scale = bounds.width / stage.clientWidth;
        if (!inside(rect, guide) || rect.bottom > guideCopy.top + 1) issues.push("示范图注超出说明框或遮挡操作指导");
        if (parseFloat(getComputedStyle(caption).fontSize) * scale < 12) issues.push("示范图注显示字号不足 12px");
      }
      for (const button of stage.querySelectorAll(".udo-actions button, .udo-guide button")) {
        const rect = button.getBoundingClientRect();
        if (rect.height < 32 || rect.width < 64) issues.push(`${button.textContent} 点击区过小`);
      }
    }
    return { issues, text: stage.innerText };
  });
  for (const issue of new Set(issues)) failures.push(`${where} ${issue}`);
  if (leaked.test(text)) failures.push(`${where} 显示内部用语「${text.match(leaked)[0]}」`);
}

async function frames(page) {
  return page.evaluate(
    (selectors) =>
      selectors.map((selector) => {
        const { x, y, width, height } = document.querySelector(selector).getBoundingClientRect();
        return [x, y, width, height];
      }),
    stageFrames,
  );
}

async function checkFocus(page, trigger, dialogSelector) {
  await trigger.focus();
  await page.keyboard.press("Enter");
  const dialog = page.locator(dialogSelector);
  await dialog.waitFor();
  if (await dialog.locator(".enlarged-plate").count()) {
    await settled(page);
    const controlsFit = () => dialog.evaluate((node) => {
      const box = node.getBoundingClientRect();
      return box.left >= -1 && box.top >= -1 && box.right <= innerWidth + 1 && box.bottom <= innerHeight + 1 &&
        node.scrollHeight <= node.clientHeight + 1 && node.scrollWidth <= node.clientWidth + 1 &&
        [...node.querySelectorAll(".enlarged-plate, .plate-caption, button")].every((item) => {
          const rect = item.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0 && rect.left >= box.left && rect.top >= box.top &&
            rect.right <= box.right && rect.bottom <= box.bottom;
        });
    });
    assert(await controlsFit(), "图版浏览区、图注与按钮完整显示在当前视窗");
    const fit = dialog.getByRole("button", { name: "适应整图" });
    if (await fit.count()) {
      await fit.click();
      await settled(page);
      assert(await controlsFit(), "切回整图后图注与按钮仍可见");
    }
    assert(await dialog.evaluate((node) => {
      const plate = node.querySelector(".enlarged-plate img");
      const outer = plate.parentElement.getBoundingClientRect();
      const image = plate.getBoundingClientRect();
      return plate.naturalWidth > 0 && image.width > 0 && image.height > 0 &&
        image.left >= outer.left - 1 && image.top >= outer.top - 1 &&
        image.right <= outer.right + 1 && image.bottom <= outer.bottom + 1;
    }), "适应整图时，完整原图位于图版浏览区内");
  }
  assert(
    await dialog.evaluate((node) => node.contains(document.activeElement)),
    "打开后焦点进入放大图",
  );
  await page.keyboard.press("Shift+Tab");
  assert(
    await dialog.evaluate((node) => node.contains(document.activeElement)),
    "Tab 焦点留在放大图",
  );
  await page.keyboard.press("Escape");
  // A native dialog becomes hidden before the close event unmounts it and restores focus.
  await dialog.waitFor({ state: "detached" });
  await expect(trigger, "关闭后焦点回到放大按钮").toBeFocused();
}

// Sample the blue guides in the delivered JPEG, including both arrowheads.
// Coordinates refer to the original 960 × 720 render above the caption strip.
async function inspectPerspective(image, pitch) {
  const guides = await image.evaluate((img, isPitch) => {
    const canvas = document.createElement("canvas");
    canvas.width = 960;
    canvas.height = 720;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0);
    function edges(y) {
      const { data } = ctx.getImageData(0, y, 960, 1);
      const left = [], right = [];
      for (let x = 0; x < 960; x++) {
        const [r, g, b] = data.subarray(x * 4, x * 4 + 3);
        if (b - r > 45 && g - r > 24) (x < 480 ? left : right).push(x);
      }
      return [left, right].map(xs => ({ first: xs.at(0), last: xs.at(-1) }));
    }
    return (isPitch ? [275, 600, 635, 646] : [168, 180, 260]).map(edges);
  }, pitch);
  for (const row of guides) {
    for (const side of row) assert(Number.isInteger(side.first), "缺少透视标注线");
  }
  const [top, middle, lower, tip] = guides;
  if (pitch) {
    assert(top[0].last < middle[0].first && top[1].first > middle[1].last, "俯拍竖棱须向下收拢");
    for (const side of [0, 1]) {
      assert(lower[side].first < tip[side].first && lower[side].last > tip[side].last,
        "箭头两翼须在朝下的箭尖上方");
    }
  } else {
    assert(top[0].first > 470 && top[1].last < 490, "一点透视须在中心标记消失点");
    for (const side of [0, 1]) {
      const center = edge => (edge.first + edge.last) / 2;
      const a = center(middle[side]), b = center(lower[side]);
      const atHorizon = a + (168 - 180) * (b - a) / (260 - 180);
      assert(Math.abs(atHorizon - 480) < 8 && Math.abs(b - 480) > Math.abs(a - 480),
        "屋顶两条退深边的延长线须收束于同一消失点");
    }
  }
}

async function inspectWorkspace(page, where, failures, screenshotPrefix) {
  const initial = await frames(page);
  const cards = page.locator(".udo-step-card");
  for (let i = 0, count = await cards.count(); i < count; i++) {
    const card = cards.nth(i);
    await card.locator(".udo-step-copy").click();
    await settled(page);
    await inspect(page, `${where} 第 ${i + 1} 步`, failures);
    const thumb = card.locator(".udo-step-thumb");
    const image = thumb.getByRole("img");
    const src = await image.getAttribute("src");
    assert.match(src, /^\/blender-lessons\/levels\/practice\/0[1-8]-[1-6](-apart)?\.jpg$/);
    await thumb.click();
    const preview = page.getByRole("dialog").getByRole("img");
    await expect(preview).toHaveAttribute("src", src);
    await preview.evaluate(async (img) => {
      await img.decode();
      if (img.naturalWidth < 600) throw new Error("放大示范图分辨率不足");
    });
    if (screenshotPrefix.endsWith("-perspective-practice") && (i === 0 || i === 2)) {
      await inspectPerspective(preview, i === 2);
    }
    await page.keyboard.press("Escape");
    await expect(thumb).toBeFocused();
    if (evidence && i > 0) {
      await page.screenshot({ path: join(evidence, `${screenshotPrefix}-${i + 1}.png`) });
    }
    assert.deepEqual(await frames(page), initial, `${where} 切步骤后作答框或操作条位移`);
  }
  const thumb = cards.first().getByRole("button", { name: /放大/ });
  await checkFocus(page, thumb, ".udo-lightbox");
  assert(
    await thumb.evaluate((node) => getComputedStyle(node).outlineStyle !== "none"),
    "键盘焦点可辨认",
  );
  return cards.count();
}

async function inspectLearn(page, where, failures, screenshotPrefix) {
  const content = page.locator(".slide-content");
  const options = content.locator("label:has(input[type=radio])");
  let revealed = null;
  if (await options.count()) {
    await options.first().click();
    const reveal = content.getByRole("button", { name: /看解释|查看结果/ });
    if (await reveal.count()) await reveal.click();
    await content.getByRole("status").filter({ hasText: /\S/ }).waitFor();
    assert(await options.first().getByRole("radio").isChecked(), "首答选择可辨认");
    assert(await options.last().getByRole("radio").isDisabled(), "确认后锁定首答");
    await settled(page);
    await inspect(page, `${where} 揭晓后`, failures);
    revealed = await learningDensity(page);
    if (evidence) await page.screenshot({ path: join(evidence, `${screenshotPrefix}-feedback.png`) });
  }
  const observationObjects = content.locator(".lecture-toggles button");
  for (const object of await observationObjects.all()) {
    await object.click();
    await settled(page);
    await inspect(page, `${where} ${await object.innerText()}`, failures);
    assert.equal(await object.getAttribute("aria-pressed"), "true");
  }
  const plates = content.locator("figure button:has(img)");
  assert((await plates.count()) > 0, `${where} 缺少可放大的教学图版`);
  for (const plate of await plates.all()) {
    await checkFocus(page, plate, ".artwork-dialog");
  }
  return revealed;
}

// Compare the painted image (not its letterbox) and discrete typeset blocks with the page area.
// The rectangles include normal line spacing. This is a composition measure, not ink coverage.
async function learningDensity(page) {
  return page.locator(".slide-content").evaluate((content) => {
    const heading = content.querySelector(".reading-heading");
    const area = (node) => {
      const { width, height } = node.getBoundingClientRect();
      return width * height;
    };
    let images = 0;
    for (const img of content.querySelectorAll("figure img")) {
      const { width, height } = img.getBoundingClientRect();
      const scale = Math.min(width / img.naturalWidth, height / img.naturalHeight);
      images += img.naturalWidth * img.naturalHeight * scale ** 2;
    }
    const selector = heading
      ? "figcaption, .reading-heading > *, .reading-sections > section, .reading-tip"
      : "figcaption, h1, h2, .slide-kicker, fieldset, .slide-answer > button, .lecture-card-heading > p, .lecture-toggles, .lecture-cue, .lecture-quiz form > button, .unit-feedback:not([data-empty]), .lecture-feedback:not([data-empty])";
    // Some observation captions contain their own toggle group and cue.
    const blocks = [...content.querySelectorAll(selector)].filter((node) =>
      node.textContent.trim() && !node.parentElement.closest(selector));
    const text = blocks.reduce((sum, node) => sum + area(node), 0);
    const board = area(content);
    return {
      kind: heading ? "reading" : "activity",
      title: content.querySelector("h1, h2").innerText,
      areaPx2: Math.round(board), imagePx2: Math.round(images), textBlockPx2: Math.round(text),
      occupancy: Number(((images + text) / board).toFixed(4)),
    };
  });
}

async function linksAndHistory(page, report) {
  const redirects = [
    ["#map", "#/"],
    ["#level/2", "#/unit/light/practice"],
    ["#level/3", "#/unit/light/practice"],
    ["#material", "#/unit/material/learn/sheet-3"],
    ["#/unit/studio/read/1", "#/unit/studio/learn"],
    ["#/unit/light/look", "#/unit/light/learn/sheet-3"],
    ["#/unit/studio/do", "#/unit/studio/practice"],
    ["#/unit/studio/compare", "#/unit/studio/practice"],
    ["#/unit/unknown/do", "#/"],
  ];
  for (const [old, current] of redirects) await open(page, old, current);
  await open(page, "#/unit/light/learn");
  const total = Number(await page.locator(".course-footer [role='progressbar']").getAttribute("aria-valuemax"));
  await open(page, "#/unit/light/look/999", `#/unit/light/learn/sheet-${total - 2}`);
  await open(page, "#/unit/space/gain/1", "#/unit/space/gain");
  await page.locator(".course-footer").getByRole("link", { name: /下一课/ }).click();
  await page.waitForURL(/#\/unit\/creation\/learn$/);
  await open(page, "#/unit/creation/practice");
  assert.equal(await page.locator(".udo-step-card").count(), 4);
  await open(page, "#/unit/creation/gain");
  await page.locator(".course-footer").getByRole("link", { name: /打开我的/ }).click();
  await page.waitForURL(/#\/portfolio$/);
  await expect(page.locator(".album-index button")).toHaveCount(8);
  for (const chapter of await page.locator(".album-index button").all()) {
    await chapter.click();
    await settled(page);
    await report("画册 · " + await chapter.innerText());
  }
  await open(page, "#/unit/studio/learn");
  await page.getByRole("link", { name: "下一页", exact: true }).click();
  await page.waitForURL(/#\/unit\/studio\/learn\/sheet-2$/);
  await page.goBack();
  await page.waitForURL(/#\/unit\/studio\/learn$/);
  await page.goForward();
  await page.waitForURL(/#\/unit\/studio\/learn\/sheet-2$/);
  await page.getByRole("link", { name: /准备 Blender/ }).click();
  await page.waitForURL(/#prepare$/);
  await page.getByRole("link", { name: /回到|继续上次|返回.*学习/ }).click();
  await page.waitForURL(/#\/unit\/studio\/learn\/sheet-2$/);
  await page.getByRole("link", { name: "返回素描工作室" }).click();
  await page.waitForURL(/#\/$/);
  assert.equal(
    await page.getByRole("link", { name: /继续上次/ }).getAttribute("href"),
    "#/unit/studio/learn/sheet-2",
  );
}

async function verifyProgressAndPicture(page, report) {
  let online = false;
  let photo = "missing";
  let retakeCommand;
  let retakeAvailable = true;
  await page.route("**/local-blender/v1/**", async (route) => {
    const request = route.request();
    const { pathname, searchParams } = new URL(request.url());
    if (!online) {
      await route.fulfill({ status: 503, json: { error: { code: "connector_unavailable" } } });
      return;
    }
    if (pathname.endsWith("/homework") && searchParams.get("lessonId") === "studio-02-identify") {
      await route.fulfill({
        json: {
          homework: [
            {
              homeworkId: "layout-audit",
              attemptId: "layout-audit",
              commandId: "layout-audit",
              lessonId: "studio-02-identify",
              stepId: "select",
              savedAt: "2000-01-01T00:00:00.000Z",
              passed: true,
              score: 1,
              stars: 3,
              imageState: photo === "ready" ? "ready" : "missing",
              available: photo === "ready",
              ...(photo === "ready"
                ? { frameUrl: "/blender-lessons/levels/studio-view-front.jpg" }
                : {}),
            },
          ],
        },
      });
      return;
    }
    if (
      photo === "ready" &&
      pathname.endsWith("/status") &&
      (!searchParams.has("lessonId") || searchParams.get("lessonId") === "studio-02-identify")
    ) {
      await route.fulfill({
        json: {
          protocolVersion: "0.2",
          blender: { state: "running" },
          attempt: {
            attemptId: "layout-audit",
            lessonId: "studio-02-identify",
            state: "connected",
          },
          extension: {
            state: "online",
            protectsPersonalWork: true,
            selection: {
              state: "selected_online",
              sessionId: "layout-audit",
              addonVersion: addonUpdate.version,
            },
          },
        },
      });
      return;
    }
    if (pathname.endsWith("/attempts/layout-audit/frames")) {
      await route.fulfill({ json: { frames: [] } });
      return;
    }
    if (pathname.endsWith("/attempts/layout-audit")) {
      await route.fulfill({ json: { attemptId: "layout-audit", commands: [] } });
      return;
    }
    if (pathname.endsWith("/attempts/layout-audit/commands") && request.method() === "POST") {
      retakeCommand = request.postDataJSON();
      await route.fulfill({ status: 201, json: { state: "queued" } });
      return;
    }
    if (retakeCommand && pathname.endsWith(`/commands/${retakeCommand.commandId}`)) {
      await route.fulfill({
        json: {
          state: "succeeded",
          result: {
            frame: {
              commandId: retakeCommand.commandId,
              frameId: retakeCommand.commandId,
              lessonId: "studio-02-identify",
              stepId: "select",
              capturedAt: new Date().toISOString(),
              currentWindow: true,
              available: retakeAvailable,
              ...(retakeAvailable
                ? { frameUrl: "/blender-lessons/levels/studio-view-side.jpg" }
                : {}),
            },
          },
        },
      });
      return;
    }
    await route.continue();
  });
  await open(page, "#/");
  await page.reload();
  await page.getByText("暂时读不到学习进度。连接恢复后会自动更新。").waitFor();
  await report("首页离线");
  online = true;
  await page.locator(".course-unit-details").first().filter({ hasText: /练习/ }).waitFor();
  await report("首页回连");
  await open(page, "#/unit/studio/practice");
  await page.locator(".udo-step-copy").first().click();
  await page.locator(".udo-eval.is-ok").waitFor();
  await page.getByText(/成绩已保存.*没取到画面/).waitFor();
  await report("成绩已存、缺图");
  const before = await frames(page);
  photo = "ready";
  await page.reload();
  await page.locator(".udo-answer-slot img").waitFor();
  await page.waitForFunction(
    () => document.querySelector(".udo-answer-slot img")?.naturalWidth > 0,
  );
  await report("成绩已存、有图");
  assert.deepEqual(await frames(page), before, "有图后作答框或操作条位移");
  const retake = page.getByRole("button", { name: "重新读取画面" });
  await retake.click();
  await page
    .locator(".udo-status")
    .filter({ hasText: /已读取当前画面|上方显示刚拍的画面/ })
    .waitFor({ timeout: 10000 })
    .catch(async () => {
      throw new Error(`重拍后未显示新图：${await page.locator(".udo-status").textContent()}`);
    });
  assert.equal(retakeCommand?.type, "capture_view");
  assert.equal(retakeCommand?.stepId, "select");
  const firstRetake = retakeCommand.commandId;
  retakeAvailable = false;
  await retake.click();
  await page
    .locator(".udo-status[data-error]")
    .filter({ hasText: /这次没取到画面/ })
    .waitFor();
  assert.notEqual(retakeCommand.commandId, firstRetake);
  assert(await page.locator(".udo-answer-slot img").isVisible(), "重拍失败保留上一次画面");
  assert(await page.locator(".udo-eval.is-ok").isVisible(), "重拍失败保留已取得的成绩");
  await report("重拍失败仍保留最近画面");
}

async function auditViewport(browser, viewport) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  const failures = [];
  const readings = [];
  const activities = [];
  const label = `${viewport.width}×${viewport.height}`;
  const report = (where) => inspect(page, `${label} ${where}`, failures);
  page.on("pageerror", (error) => failures.push(`${label} ${page.url()} ${error.message}`));
  page.on("response", (response) => {
    if (response.status() === 404 && !/\/favicon\.ico$/.test(response.url())) {
      failures.push(`${label} 找不到资源 ${response.url()}`);
    }
  });
  let slides = 0;
  let practiceSteps = 0;
  try {
    // Each viewport owns its local answers while the three contexts share a package server.
    await page.route("**/local-blender/v1/answers", (route) => route.request().method() === "POST"
      ? route.fulfill({ json: {} }) : route.continue());
    for (const hash of ["#/", "#prepare"]) {
      await open(page, hash);
      await report(hash);
      if (evidence && hash === "#/") await page.screenshot({ path: join(evidence, `${label}-home.png`) });
    }
    for (const unit of units) {
      const footer = page.locator(".course-footer");
      const stages = page.getByRole("navigation", { name: "课程环节" });
      await open(page, `#/unit/${unit}`, `#/unit/${unit}/learn`);
      const content = page.locator(".slide-content");
      const stageBox = await stages.boundingBox();
      const contentBox = await content.boundingBox();
      const expectedReadings = manifest.units.find((item) => item.id === unit).steps.learn.readings.length;
      let pageNumber = 0;
      for (const section of sections) {
        const hash = `#/unit/${unit}/${section}`;
        await stages.locator(`[data-stage="${section}"]`).click();
        await page.waitForURL((url) => url.hash === (section === "practice" ? hash + "?step=0" : hash));
        await settled(page);
        assert.deepEqual(await stages.boundingBox(), stageBox, "环节导航的位置或高度改变");
        assert.deepEqual(await content.boundingBox(), contentBox, "主画布边界改变");
        assert.equal(await footer.locator("a, button").count(), 2, "页脚只保留前后翻页");
        assert.deepEqual(
          await stages.locator("[data-stage]").evaluateAll((links) => links.map((link) => link.dataset.stage)),
          sections,
        );
        if (evidence) await page.screenshot({ path: join(evidence, `${label}-${unit}-${section}.png`) });
        if (section === "practice") {
          practiceSteps += await inspectWorkspace(page, `${label} ${hash}`, failures, `${label}-${unit}-practice`);
        }
        for (;;) {
          slides++;
          pageNumber++;
          const current = new URL(page.url()).hash;
          await report(current);
          const active = stages.locator("[aria-current='step']");
          assert.equal(await active.getAttribute("data-stage"), section);
          const bar = footer.getByRole("progressbar");
          assert.equal(Number(await bar.getAttribute("aria-valuenow")), pageNumber);
          const total = Number(await bar.getAttribute("aria-valuemax"));
          if (section === "learn") {
            assert(total - 2 >= 2 && total - 2 <= 4, `${unit} 学习页数超出 2–4 页`);
            const prefix = `${label}-${unit}-learn${pageNumber === 1 ? "" : "-" + pageNumber}`;
            if (evidence && pageNumber > 1) await page.screenshot({ path: join(evidence, prefix + ".png") });
            const density = await learningDensity(page);
            assert.equal(density.kind === "reading", pageNumber <= expectedReadings, `${unit} 第 ${pageNumber} 页讲义缺失或错序`);
            if (density.occupancy < 0.60 || density.occupancy > 0.75) {
              failures.push(`${label} ${unit} 第 ${pageNumber} 页《${density.title}》初态图文占比 ${(density.occupancy * 100).toFixed(2)}%，要求 60%–75%`);
            }
            if (density.kind === "reading") readings.push({ unit, page: pageNumber, ...density });
            const revealed = await inspectLearn(page, current, failures, prefix);
            if (density.kind === "activity") {
              assert(revealed, `${unit} 第 ${pageNumber} 页互动未完成`);
              activities.push({ unit, page: pageNumber, initial: density, revealed });
            }
          }
          const position = section === "learn"
            ? `学 · 第 ${pageNumber} / ${total - 2} 页`
            : section === "practice" ? "练 · 本课实操" : "得 · 本课收获";
          assert.equal(await footer.locator("[aria-live=polite]").innerText(), position);
          assert.equal(await bar.getAttribute("aria-valuetext"), `${position}，本课第 ${pageNumber} / ${total} 页`);
          if (section === "gain") assert.equal(total, pageNumber);
          const next = footer.getByRole("link", { name: "下一页", exact: true });
          if (section !== "learn" || !(await next.getAttribute("href")).startsWith(hash + "/")) break;
          await next.click();
          await page.waitForFunction((previous) => location.hash !== previous, current);
          await settled(page);
        }
      }
    }
    assert.equal(practiceSteps, 35, "八单元必须巡检全部 35 张实练卡");
    await linksAndHistory(page, report);
    await verifyProgressAndPicture(page, async (state) => {
      await report(state);
      if (evidence) await page.screenshot({ path: join(evidence, `${label}-${state}.png`) });
    });
    await verifyAlbumFixtures(page, report, label);
  } catch (error) {
    failures.push(`${label} ${page.url()} ${error.message}`);
  } finally {
    await context.close();
  }
  return { label, slides, practiceSteps, readings, activities, failures };
}

/** Explicit fixtures for historical grades, a lost image, and a complete eight-chapter album. */
async function verifyAlbumFixtures(page, report, label) {
  const chapterOf = new Map(manifest.units.flatMap((u) => u.steps.practice.map((l) => [l.level, u])));
  const knowledge = JSON.parse(readFileSync(new URL("../../../docs/design/course/knowledge-tree.json", import.meta.url)));
  const sources = knowledge.units.flatMap((unit) => unit.points.flatMap((point) => point.evidenceSources));
  let mode = "offline";
  const image = "/blender-lessons/levels/studio-view-front.jpg";
  await page.route("**/local-blender/v1/**", async (route) => {
    const url = new URL(route.request().url());
    const lessonId = url.searchParams.get("lessonId");
    if (mode === "offline") return route.fulfill({ status: 503, json: {} });
    if (/\/attempts\/sample-[^/]+\/capabilities$/.test(url.pathname)) {
      return route.fulfill({ json: { attemptId: url.pathname.split("/").at(-2), capabilities: [] } });
    }
    if (url.pathname.endsWith("/answers")) {
      const unitId = url.searchParams.get("unitId");
      const answer = manifest.units.find((unit) => unit.id === unitId)?.steps.learn.question.answer;
      const answers = mode === "full" ? [{
        questionId: unitId + ":look", unitId, choice: answer, answer, passed: true,
        answeredAt: "2001-01-01T10:00:00Z",
      }] : [];
      return route.fulfill({ json: { answers } });
    }
    if (!url.pathname.endsWith("/homework")) return route.fallback();
    const unit = chapterOf.get(lessonId);
    if (!unit) return route.fulfill({ json: { homework: [] } });
    const creation = unit.id === "creation";
    const criteria = new Set(sources.filter((source) => source.levelId === lessonId)
      .flatMap((source) => source.criteria ?? []));
    const row = { lessonId, attemptId: "sample-" + unit.id, commandId: lessonId,
      homeworkId: lessonId, savedAt: "2001-01-01T10:00:00Z", score: 1, stars: 3, passed: true,
      terms: [...criteria].map((id) => ({ id, hit: 1 })), imageState: "ready", frameUrl: image,
      ...(creation ? { stepId: "submit", creation: {
        theme: "窗光下的午后静物".repeat(18).slice(0, 120),
        reflection: "我把静物聚在窗光下面，让午后显得更安静。".repeat(30).slice(0, 600),
        selfAssessment: ["构图主次明确", "光影层次清楚", "材质对比自然", "贴合所选主题"],
        renderUrl: image, projectUrl: "/fixture.blend" } } : {}) };
    const missing = { ...row, homeworkId: lessonId + "-new", savedAt: "2001-01-02T10:00:00Z",
      imageState: "missing", frameUrl: null };
    const lost = { ...row, homeworkId: lessonId + "-lost", savedAt: "2001-01-03T10:00:00Z",
      frameUrl: "/audit-undecodable.jpg" };
    const homework = mode === "empty" ? [] : mode === "legacy" ? (unit.id === "studio" ? [missing] : []) :
      unit.id === "studio" ? [lost, missing, row] : [row];
    return route.fulfill({ json: { homework } });
  });
  await page.route("**/audit-undecodable.jpg", (route) => route.fulfill({ contentType: "image/jpeg", body: "lost image" }));
  await open(page, "#/portfolio");
  await page.getByText(/暂时读不到本课作业/).waitFor();
  for (mode of ["empty", "legacy", "full"]) {
    await page.getByRole("button", { name: "重新读取" }).click();
    if (mode === "empty") {
      await page.getByText("已完成 0 / 8 个单元").waitFor();
      await page.getByText("这一页等你的作品").waitFor();
    } else if (mode === "legacy") {
      await page.locator(".album-index button").filter({ hasText: "走进画室" }).click();
      await page.getByText("成绩已存，尚缺画面").waitFor();
    } else {
      await page.getByText("已完成 8 / 8 个单元").waitFor();
      await page.getByText(/展示较早的合格作品/).waitFor();
      for (const button of await page.locator(".album-index button").all()) {
        await button.click();
        await page.waitForFunction(() => document.querySelector(".album-zoom img")?.naturalWidth > 0);
        await report("八课画册样本 · " + await button.innerText());
        await checkFocus(page, page.getByRole("button", { name: "放大这张作品" }), ".artwork-dialog");
      }
    }
    await report("画册 " + mode);
    if (evidence) await page.screenshot({ path: join(evidence, label + "-画册校样-" + mode + ".png") });
  }
  for (const unit of manifest.units) {
    await open(page, `#/unit/${unit.id}/gain`);
    await page.getByText(`已通过 ${unit.steps.practice.length} / ${unit.steps.practice.length} 项练习`).waitFor();
    await page.locator(".knowledge-summary [data-state=evidenced]").first().waitFor();
    await settled(page);
    const badge = page.locator(".knowledge-summary .knowledge-badge").first();
    await badge.click();
    const receipt = page.getByRole("dialog", { name: /学习凭据/ });
    await receipt.waitFor();
    await settled(page);
    assert(await receipt.evaluate((node) =>
      node.scrollHeight <= node.clientHeight + 1 && node.scrollWidth <= node.clientWidth + 1
    ), `${label} · ${unit.id} 学习凭据应完整显示`);
    if (evidence && unit.id === "perspective") {
      await page.screenshot({ path: join(evidence, `${label}-perspective-receipt.png`) });
    }
    await receipt.getByRole("button", { name: "关闭凭据" }).click();
    assert(await badge.evaluate((node) => node === document.activeElement), "关闭凭据回到知识点");
    if (unit.id === "creation") {
      await page.getByText("成图已归档", { exact: true }).waitFor();
      await page.getByText("创作文件已归档", { exact: true }).waitFor();
    }
    if (unit.id === "perspective") {
      const title = page.locator(".knowledge-summary li[data-state=evidenced] small");
      assert(!(await title.allInnerTexts()).some((text) => text.includes("课堂练习")));
      await checkFocus(page, page.getByRole("button", { name: "放大本课示例图" }), ".artwork-dialog");
    }
    await report(`有作业记录 · ${unit.id} · 得`);
    if (evidence) await page.screenshot({ path: join(evidence, `${label}-${unit.id}-gain-completed.png`) });
  }
}

async function verifyResetAcrossTabs(browser) {
  const context = await browser.newContext({ viewport: viewports[0] });
  try {
    const oldTab = await context.newPage();
    const setup = await context.newPage();
    await open(oldTab, "#/unit/studio/practice");
    await oldTab.evaluate(() => localStorage.setItem("sketch.do.done.studio", '["fixture"]'));
    await open(setup, "#prepare");
    let sent = 0;
    await setup.route("**/local-blender/v1/progress/reset", async (route) => {
      sent++;
      if (sent === 1) {
        await route.fulfill({ status: 503, json: { error: { code: "connector_unavailable" } } });
      } else {
        await route.fulfill({ json: { ok: true } });
      }
    });
    await setup.getByRole("button", { name: "重置学习进度" }).click();
    await setup.getByRole("button", { name: "取消" }).click();
    assert.equal(sent, 0, "取消重置不请求清空");
    await setup.getByRole("button", { name: "重置学习进度" }).click();
    await setup.getByRole("button", { name: "确认重置" }).click();
    await setup.getByRole("alert").filter({ hasText: "网页记录已保留" }).waitFor();
    assert.equal(
      await oldTab.evaluate(() => localStorage.getItem("sketch.do.done.studio")),
      '["fixture"]',
    );
    assert.match(oldTab.url(), /#\/unit\/studio\/practice$/);
    await setup.getByRole("button", { name: "重试重置" }).click();
    await setup.getByRole("link", { name: "从第一课开始" }).waitFor();
    await oldTab.waitForURL(/#\/$/);
    assert.equal(await oldTab.evaluate(() => localStorage.getItem("sketch.resume.page")), null);
    assert.equal(await oldTab.evaluate(() => localStorage.getItem("sketch.do.done.studio")), null);
    await setup.getByRole("link", { name: "从第一课开始" }).click();
    await setup.waitForURL(/#\/unit\/studio\/learn$/);
    await setup.reload();
    await setup.getByRole("link", { name: "下一页", exact: true }).waitFor();
    console.log("重置实测通过 · 取消、失败保留、同页重试、旧标签页回到首页、刷新后从第一课开始");
  } finally {
    await context.close();
  }
}

const browser = await chromium.launch({ headless: true });
try {
  if (evidence) await mkdir(evidence, { recursive: true });
  const reports = await Promise.all(viewports.map((viewport) => auditViewport(browser, viewport)));
  if (evidence) {
    await writeFile(join(evidence, "reading-density.json"), JSON.stringify({
      method: "图片按原图比例计算实际显示面积，排除图框留白。将图像与独立内容框面积合计，除以主图文区面积。空框与重复嵌套的子框不计。单位为浏览器 CSS 像素平方。",
      readings: "文字框包含图说、标题、导语、分项与手记。讲义目标 60%–75%。",
      activities: "分别记录首次展示与提交后。首次展示目标 60%–75%。内容框包含标题、图说、选项组、观察切换及说明、按钮和可见的反馈。预留的空白反馈区不计入。",
      viewports: reports.map(({ label, readings, activities }) => ({ viewport: label, readings, activities })),
    }, null, 2) + "\n");
  }
  for (const { label, slides, practiceSteps, failures } of reports) {
    if (failures.length) {
      console.error(failures.slice(0, 40).join("\n"));
      console.error(`${label} 共 ${failures.length} 项未通过`);
      process.exitCode = 1;
    } else {
      console.log(
        `${label} 通过 · ${slides} 张课件、${practiceSteps} 张实练卡、导航、焦点与画面状态`,
      );
    }
  }
  if (!process.exitCode) await verifyResetAcrossTabs(browser);
} finally {
  await browser.close();
}
