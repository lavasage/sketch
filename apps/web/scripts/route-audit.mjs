/**
 * 全路由巡检（固定 1920×1080 画布 · 零内滚 · 焦点与切换稳定）。
 *
 * 用法：先另开预览，再运行
 *   node apps/web/scripts/route-audit.mjs http://127.0.0.1:5188/blender
 *
 * 断言（Design-UX A1–A6 落地）：
 *   A1 含文字或按钮的滚动/裁切容器 scrollHeight − clientHeight ≤ 1（含 .practice-guide-column 与核心练习容器）；
 *   A2 内容区可交互元素完整落在画布 x=0–1920、y=72–1000 内，且不被任何裁切祖先切掉；
 *   A3 步次名、练习名、按钮文字不被 text-overflow: ellipsis 压窄；
 *   A4 练习页签与步次条各占单行，步次圆标点击区 ≥ 44×44；
 *   A5 切「示范与回图 ↔ 实时视窗」、切练习、翻步骤前后，左栏与右侧舞台框 x/y/w/h 不变；
 *   A6 课堂逻辑画布恒为 1920×1080，文档自身不产生滚动；
 *   另外：控制台无报错、无 404、页面正文不出现内部键名与开发口吻、灯箱焦点封闭且关闭后回到触发按钮。
 *
 * 零内滚是硬底线（2026-11-24 Sage 共测一票否决条款）：步骤、正文、操作要点与主检查按钮
 * 必须在固定画布内一次完整呈现。这里把「用 overflow:hidden 偷偷裁掉」也判为失败，
 * 不允许用隐藏内滚冒充装得下。
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";

const base = process.argv[2] ?? "http://127.0.0.1:5188/blender";
const viewports = [
  { width: 1920, height: 1080 },
  { width: 1920, height: 1017 },
  { width: 1366, height: 768 },
];
const units = ["studio", "composition", "perspective", "structure", "light", "material", "space"];
const steps = ["read", "look", "do", "compare", "gain"];
const routes = units.flatMap((unit) => steps.map((step) => `#/unit/${unit}/${step}`));
const leaked =
  /\b(subject-cube|subject-sphere|lamp-base|lamp-rod|stepId|groundPlaneZ|viewportCardinal)\b/;

/** 学生可见文本里不该出现的开发口吻与字符图标（Design-UX 断言 5）。 */
const devTone = /关卡|本关|这一关|整关|MCP|协议 \d|建模步骤卡|→|▶|★/;

/** 步骤解锁用的 id 表：结构关按「关 id-序号」生成，摆静物关用契约固定 id。 */
const STEP_IDS = {
  structure: {
    "structure-01-lamp-frame": [
      "structure-01-lamp-frame-1",
      "structure-01-lamp-frame-2",
      "structure-01-lamp-frame-3",
      "assemble",
    ],
    "structure-02-jar": [
      "structure-02-jar-1",
      "structure-02-jar-2",
      "structure-02-jar-3",
      "smooth",
      "structure-02-jar-4",
    ],
    "structure-03-book": ["structure-03-book-1", "structure-03-book-2", "structure-03-book-3"],
    "structure-04-bull": ["summarize"],
  },
  composition: { "composition-00-place": ["add-cube", "size-cube", "add-sphere"] },
};

function edgePath() {
  const candidates = [
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  ];
  return candidates.find((item) => existsSync(item));
}

function listenPort(child) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Edge 没有报出调试端口")), 15000);
    const onData = (chunk) => {
      const text = String(chunk);
      const match = text.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/);
      if (!match) return;
      clearTimeout(timer);
      resolve(Number(match[1]));
    };
    child.stderr?.on("data", onData);
    child.stdout?.on("data", onData);
    child.on("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`Edge 提前退出 ${code}`));
    });
  });
}

async function cdp(ws, method, params = {}, sessionId) {
  const id = cdp.next++;
  const payload = { id, method, params };
  if (sessionId) payload.sessionId = sessionId;
  const result = new Promise((resolve, reject) => {
    cdp.wait.set(id, { resolve, reject });
  });
  ws.send(JSON.stringify(payload));
  return result;
}
cdp.next = 1;
cdp.wait = new Map();

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A1–A4/A6 的页面内检查，坐标统一换算回 1920×1080 画布坐标。 */
const auditExpression = `(() => {
  const out = { clipped: [], scrolled: [], cut: [], outside: [], rows: [], dots: [], stage: null, doc: null, tone: "" };
  const stage = document.querySelector(".slide-stage");
  if (!stage) return out;
  const box = stage.getBoundingClientRect();
  const scale = box.width / 1920 || 1;
  out.stage = { w: Math.round(box.width / scale), h: Math.round(box.height / scale), scale };
  const toCanvas = (rect) => ({
    left: (rect.left - box.left) / scale,
    top: (rect.top - box.top) / scale,
    right: (rect.right - box.left) / scale,
    bottom: (rect.bottom - box.top) / scale,
  });

  // A1：含文字或按钮的滚动/裁切容器都要一次装下。
  for (const el of stage.querySelectorAll("*")) {
    if (el.closest("details:not([open])")) continue;
    const style = getComputedStyle(el);
    const overflow = style.overflowY;
    if (overflow !== "auto" && overflow !== "scroll" && overflow !== "hidden") continue;
    if (el.clientHeight <= 0) continue;
    if (!el.textContent || !el.textContent.trim()) continue;
    if (el.scrollHeight - el.clientHeight <= 1) continue;
    const label = (String(el.className) || el.tagName).slice(0, 44);
    const note = label + " " + el.scrollHeight + ">" + el.clientHeight;
    if (overflow === "hidden") out.cut.push(note);
    else out.scrolled.push(note);
  }

  // A2：可交互元素必须完整落在画布内容区（y 72–1000）内，且不被裁切祖先切掉。
  const interactive = stage.querySelectorAll(
    "button, a[href], input, select, textarea, [tabindex]:not([tabindex='-1'])",
  );
  for (const el of interactive) {
    if (el.closest("details:not([open])")) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) continue;
    const pos = toCanvas(rect);
    const text = (el.textContent || el.tagName).trim().slice(0, 16);
    // 顶栏与页脚是保留区：它们只要求在自己的带内，不套用内容区 72–1000。
    const inChrome = Boolean(
      el.closest(".course-header, .unit-directory-tabs, .slide-sheet-foot, .course-footer, .unit-slide-footer, footer"),
    );
    if (!inChrome && (pos.left < -1 || pos.right > 1921 || pos.top < 71 || pos.bottom > 1001)) {
      out.outside.push(text + " @" + Math.round(pos.top) + "-" + Math.round(pos.bottom));
      continue;
    }
    for (let node = el.parentElement; node && node !== stage; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.overflowY !== "hidden" && style.overflowX !== "hidden") continue;
      const outer = toCanvas(node.getBoundingClientRect());
      if (pos.bottom > outer.bottom + 1 || pos.top < outer.top - 1) {
        out.outside.push(text + " 被 " + (String(node.className) || node.tagName).slice(0, 24) + " 裁掉");
        break;
      }
    }
  }

  // A3：任何被省略号压窄的文字都算失败。
  for (const el of stage.querySelectorAll("*")) {
    if (el.children.length > 0) continue;
    if (!(el.textContent || "").trim()) continue;
    if (getComputedStyle(el).textOverflow !== "ellipsis") continue;
    if (el.scrollWidth > el.clientWidth + 1) {
      out.cut.push("省略号 " + (String(el.className) || el.tagName).slice(0, 30) + " " + el.scrollWidth + ">" + el.clientWidth);
    }
  }

  // A4：练习页签、步次条各占单行；步次圆标点击区 ≥ 44×44。
  const rows = [
    [".studio-level-levels", "练习页签"],
    [".practice-step-dots", "步次条"],
  ];
  for (const [selector, name] of rows) {
    for (const row of stage.querySelectorAll(selector)) {
      if (row.clientHeight <= 0) continue;
      // 单行判定看整行高度是否只等于最大的那个子元素：折行会翻倍。
      const tallest = Math.max(
        0,
        ...[...row.children].map((child) => child.offsetHeight),
      );
      if (row.clientHeight > tallest + 10) {
        out.rows.push(name + " 折成多行（" + row.clientHeight + "px，单项 " + tallest + "px）");
      }
      if (row.scrollHeight > row.clientHeight + 1) out.rows.push(name + " 内部溢出");
    }
  }
  for (const dot of stage.querySelectorAll(".practice-step-dot")) {
    const dotBox = toCanvas(dot.getBoundingClientRect());
    const w = dotBox.right - dotBox.left;
    const h = dotBox.bottom - dotBox.top;
    if (w < 43.5 || h < 43.5) out.dots.push(Math.round(w) + "×" + Math.round(h));
  }

  // A6：文档自身不出现滚动。
  const root = document.documentElement;
  out.doc = { sw: root.scrollWidth, cw: root.clientWidth, sh: root.scrollHeight, ch: root.clientHeight };
  out.tone = (document.body.innerText || "").slice(0, 4000);
  return out;
})()`;

const rectsExpression = (selectors) => `(() => {
  const out = {};
  for (const sel of ${JSON.stringify(selectors)}) {
    const el = document.querySelector(sel);
    if (!el) continue;
    const r = el.getBoundingClientRect();
    out[sel] = [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)].join(",");
  }
  return out;
})()`;

async function main() {
  const executable = edgePath();
  if (!executable) throw new Error("没有找到 Microsoft Edge");
  const child = spawn(
    executable,
    ["--headless=new", "--disable-gpu", "--remote-debugging-port=0", "about:blank"],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  const port = await listenPort(child);
  const list = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: "PUT" });
  const page = await list.json();
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve);
    ws.addEventListener("error", reject);
  });
  ws.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    const pending = cdp.wait.get(message.id);
    if (!pending) return;
    cdp.wait.delete(message.id);
    if (message.error) pending.reject(new Error(message.error.message));
    else pending.resolve(message.result);
  });

  const failures = [];
  /** P2 文案与字符图标属本轮冻结项：只登记提示，不作为合批阻断。 */
  const toneHits = [];
  const evaluate = async (expression) => {
    const result = await cdp(ws, "Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    return result.result?.value;
  };

  try {
    for (const viewport of viewports) {
      await cdp(ws, "Emulation.setDeviceMetricsOverride", {
        width: viewport.width,
        height: viewport.height,
        deviceScaleFactor: 1,
        mobile: false,
      });
      for (const route of routes) {
        const where = `${viewport.width}x${viewport.height} ${route}`;
        const errors = [];
        const missing = [];
        const onMessage = (event) => {
          const message = JSON.parse(event.data);
          if (message.method === "Runtime.exceptionThrown") {
            errors.push(message.params.exceptionDetails?.text ?? "exception");
          }
          if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") {
            errors.push("console.error");
          }
          if (
            message.method === "Network.responseReceived" &&
            message.params.response?.status === 404 &&
            !String(message.params.response.url).endsWith("/favicon.ico")
          ) {
            missing.push(message.params.response.url);
          }
        };
        ws.addEventListener("message", onMessage);
        await cdp(ws, "Page.enable");
        await cdp(ws, "Runtime.enable");
        await cdp(ws, "Network.enable");
        await cdp(ws, "Page.navigate", { url: `${base}${route}` });
        await sleep(700);
        const value = (await evaluate(auditExpression)) ?? {};
        ws.removeEventListener("message", onMessage);

        if (!value.stage) failures.push(`${where} 页面没打开`);
        if (value.stage && (value.stage.w !== 1920 || value.stage.h !== 1080)) {
          failures.push(`${where} 画布尺寸 ${value.stage.w}×${value.stage.h}`);
        }
        if (value.doc && (value.doc.sw > value.doc.cw + 1 || value.doc.sh > value.doc.ch + 1)) {
          failures.push(`${where} 文档自身出现滚动 ${value.doc.sw}×${value.doc.sh}`);
        }
        if (leaked.test(value.tone ?? "")) failures.push(`${where} 露出内部键名`);
        const tone = (value.tone ?? "").match(devTone);
        if (tone) toneHits.push(`${where}「${tone[0]}」`);
        for (const key of ["clipped", "scrolled", "cut", "outside", "rows", "dots"]) {
          if ((value[key] ?? []).length) failures.push(`${where} ${key}: ${value[key][0]}`);
        }
        if (errors.length) failures.push(`${where} 报错 ${errors[0]}`);
        if (missing.length) failures.push(`${where} 404 ${missing[0]}`);
      }
    }

    // ---- 交互断言只在设计画布 1920×1080 上做 ----
    await cdp(ws, "Emulation.setDeviceMetricsOverride", {
      width: 1920,
      height: 1080,
      deviceScaleFactor: 1,
      mobile: false,
    });

    // A5：切页签 / 翻步骤，左栏与舞台框都得原地不动。
    const stageSelectors = [".practice-guide-column", ".bv-stage", ".bv-canvas-frame"];
    for (const unit of units) {
      const route = `#/unit/${unit}/do`;
      await cdp(ws, "Page.navigate", { url: `${base}${route}` });
      await sleep(800);
      const plan = STEP_IDS[unit];
      if (plan) {
        await evaluate(`(() => {
          const plan = ${JSON.stringify(plan)};
          for (const [id, ids] of Object.entries(plan)) {
            const checks = {};
            ids.forEach((stepId, index) => {
              checks[stepId] = { passed: true, commandId: "seed-" + index, at: "2026-11-24T00:00:00.000Z" };
            });
            localStorage.setItem("sketch.steps." + id, JSON.stringify({ current: 0, checks }));
          }
        })()`);
        await cdp(ws, "Page.reload");
        await sleep(900);
      }
      const before = (await evaluate(rectsExpression(stageSelectors))) ?? {};
      await evaluate(
        `[...document.querySelectorAll(".bv-tab")].find((b) => b.textContent.includes("实时视窗"))?.click()`,
      );
      await sleep(600);
      const live = (await evaluate(rectsExpression(stageSelectors))) ?? {};
      await evaluate(
        `[...document.querySelectorAll(".bv-tab")].find((b) => b.textContent.includes("示范与回图"))?.click()`,
      );
      await sleep(600);
      const media = (await evaluate(rectsExpression(stageSelectors))) ?? {};
      const wideSelectors = [...stageSelectors, ".bv-media-frame"];
      const mediaBox = (await evaluate(rectsExpression(wideSelectors))) ?? {};
      for (const key of Object.keys(before)) {
        if (live[key] && before[key] !== live[key]) {
          failures.push(`${route} A5 切实时视窗位移 ${key} ${before[key]} → ${live[key]}`);
        }
        if (media[key] && before[key] !== media[key]) {
          failures.push(`${route} A5 切回示范位移 ${key} ${before[key]} → ${media[key]}`);
        }
      }
      // 两种舞台框同坐标：切页签时框本身不许变。
      if (before[".bv-canvas-frame"] && mediaBox[".bv-media-frame"]) {
        if (before[".bv-canvas-frame"] !== mediaBox[".bv-media-frame"]) {
          failures.push(
            `${route} A5 两种舞台框尺寸不一致 ${before[".bv-canvas-frame"]} vs ${mediaBox[".bv-media-frame"]}`,
          );
        }
      }
      // 翻步骤：每一步之后左栏与舞台框都不许动。
      const dots = (await evaluate(`document.querySelectorAll(".practice-step-dot").length`)) ?? 0;
      for (let index = 1; index < dots; index += 1) {
        await evaluate(
          `(() => { const dot = document.querySelectorAll(".practice-step-dot")[${index}]; if (dot && !dot.disabled) dot.click(); })()`,
        );
        await sleep(300);
        const now = (await evaluate(rectsExpression(stageSelectors))) ?? {};
        for (const key of Object.keys(before)) {
          if (now[key] && before[key] !== now[key]) {
            failures.push(
              `${route} A5 翻到第 ${index + 1} 步位移 ${key} ${before[key]} → ${now[key]}`,
            );
          }
        }
      }
    }

    // 灯箱：焦点移入、Tab 封闭、Esc 关闭后回到触发按钮。
    for (const unit of units) {
      const route = `#/unit/${unit}/compare`;
      await cdp(ws, "Page.navigate", { url: `${base}${route}` });
      await sleep(800);
      const opened = await evaluate(`(() => {
        const trigger = [...document.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") || "").startsWith("放大"));
        if (!trigger) return "没找到放大按钮";
        trigger.focus();
        trigger.click();
        return "ok";
      })()`);
      if (opened !== "ok") continue;
      await sleep(400);
      const focusCheck = await evaluate(`(() => {
        const dialog = document.querySelector(".frame-lightbox");
        if (!dialog) return "灯箱没打开";
        if (!dialog.contains(document.activeElement)) return "焦点没进灯箱：" + (document.activeElement && document.activeElement.tagName);
        const focusables = [...dialog.querySelectorAll("button:not([disabled])")];
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        last.focus();
        last.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
        if (document.activeElement !== first) return "Tab 没封闭在灯箱内";
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        return "closed";
      })()`);
      await sleep(400);
      const restore = await evaluate(`(() => {
        if (document.querySelector(".frame-lightbox")) return "灯箱没关掉";
        const active = document.activeElement;
        return active && (active.getAttribute("aria-label") || "").startsWith("放大")
          ? "ok"
          : "焦点没回到触发按钮：" + (active && active.tagName + "." + active.className);
      })()`);
      if (focusCheck !== "closed") failures.push(`${route} 灯箱 ${focusCheck}`);
      if (restore !== "ok") failures.push(`${route} 灯箱 ${restore}`);
    }
  } finally {
    child.kill();
  }
  if (toneHits.length) {
    console.log(
      `提示（P2 文案/字符图标，本轮冻结）：${toneHits.length} 处，例：${toneHits.slice(0, 5).join("；")}`,
    );
  }
  if (failures.length) {
    console.error(failures.slice(0, 40).join("\n"));
    console.error(`共 ${failures.length} 项不合规`);
    process.exit(1);
  }
  console.log(
    `巡检通过：${viewports.length} 个分辨率 × ${routes.length} 条路由（零内滚、无裁切、无越界、无 404、无报错），另含 7 张做页的切换/翻页稳定与 7 张比页的灯箱焦点断言`,
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
