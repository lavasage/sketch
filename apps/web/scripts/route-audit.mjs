/**
 * 三分辨率全路由巡检。
 * 用法：先另开预览，再运行
 *   node apps/web/scripts/route-audit.mjs http://127.0.0.1:5188/blender
 * 断言：控制台无报错、无 404、主容器无纵向裁切、练习页零内滚、步骤标题不被截断、
 *       页面正文不出现内部键名。
 *
 * 零内滚是硬底线（2026-11-24 Sage 共测一票否决条款）：练习页的步骤、正文、操作要点与
 * 主检查按钮必须在固定 1920×1080 画布内一次完整呈现，不许靠滚动条收纳。
 * 因此这里直接断言 scrollHeight <= clientHeight，并把「用 overflow:hidden 偷偷裁掉」
 * 和「nowrap 压窄标题」一起判为失败，不允许用隐藏内滚冒充通过。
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

/** 必须装得下的核心练习容器：左栏任务纸、右栏回图面板与其中的步骤卡。 */
const coreContainers = [
  ".practice-unified-spread",
  ".practice-guide-column",
  ".practice-step-panel",
  ".practice-step-card",
  ".bv-media-frame",
  ".studio-media-panel",
  ".studio-media-body",
  ".game-tracker",
  ".slide-shadow-instructions",
];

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
  try {
    for (const viewport of viewports) {
      await cdp(ws, "Emulation.setDeviceMetricsOverride", {
        width: viewport.width,
        height: viewport.height,
        deviceScaleFactor: 1,
        mobile: false,
      });
      for (const route of routes) {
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
        await new Promise((resolve) => setTimeout(resolve, 700));
        const measured = await cdp(ws, "Runtime.evaluate", {
          expression: `(() => {
            const stage = document.querySelector(".slide-stage");
            const clipped = [];
            for (const el of document.querySelectorAll(".slide-sheet, .slide-plate")) {
              const overflow = getComputedStyle(el).overflowY;
              if (overflow === "auto" || overflow === "scroll") continue;
              if (el.scrollHeight > el.clientHeight + 2 && el.clientHeight > 0) {
                clipped.push(el.className + " " + el.scrollHeight + ">" + el.clientHeight);
              }
            }
            // 零内滚：核心练习容器必须一次装下，不做纵向收纳。
            const scrolled = [];
            for (const sel of ${JSON.stringify(coreContainers)}) {
              for (const el of document.querySelectorAll(sel)) {
                if (el.clientHeight > 0 && el.scrollHeight > el.clientHeight + 2) {
                  scrolled.push(sel + " " + el.scrollHeight + ">" + el.clientHeight);
                }
              }
            }
            // 隐藏裁切与 nowrap 压窄标题同样算失败：不许拿 overflow:hidden 冒充装下了。
            const cut = [];
            for (const el of document.querySelectorAll(".practice-guide-column *, .bv-media-frame *")) {
              if (el.closest("details:not([open])")) continue;
              const style = getComputedStyle(el);
              const label = (String(el.className) || el.tagName).slice(0, 40);
              if (style.overflowY !== "visible" && el.clientHeight > 0 && el.scrollHeight > el.clientHeight + 2) {
                cut.push("裁切 " + label + " " + el.scrollHeight + ">" + el.clientHeight);
              }
              if (!el.children.length && style.textOverflow === "ellipsis" && el.scrollWidth > el.clientWidth + 1) {
                cut.push("标题被压窄 " + label + " " + el.scrollWidth + ">" + el.clientWidth);
              }
            }
            const stageBox = stage ? stage.getBoundingClientRect() : null;
            return {
              title: document.title,
              text: document.body.innerText.slice(0, 4000),
              clipped,
              scrolled,
              cut,
              stage: stageBox ? Math.round(stageBox.width) + "x" + Math.round(stageBox.height) : "none",
            };
          })()`,
          returnByValue: true,
        });
        ws.removeEventListener("message", onMessage);
        const value = measured.result?.value ?? {};
        if (!value.title || value.title.includes("没有找到"))
          failures.push(`${viewport.width}x${viewport.height} ${route} 页面没打开`);
        if (leaked.test(value.text ?? ""))
          failures.push(`${viewport.width}x${viewport.height} ${route} 露出内部键名`);
        if ((value.clipped ?? []).length)
          failures.push(`${viewport.width}x${viewport.height} ${route} 裁切 ${value.clipped[0]}`);
        if ((value.scrolled ?? []).length)
          failures.push(`${viewport.width}x${viewport.height} ${route} 内滚 ${value.scrolled[0]}`);
        if ((value.cut ?? []).length)
          failures.push(`${viewport.width}x${viewport.height} ${route} ${value.cut[0]}`);
        if (errors.length)
          failures.push(`${viewport.width}x${viewport.height} ${route} 报错 ${errors[0]}`);
        if (missing.length)
          failures.push(`${viewport.width}x${viewport.height} ${route} 404 ${missing[0]}`);
      }
    }
  } finally {
    child.kill();
  }
  if (failures.length) {
    console.error(failures.join("\n"));
    process.exit(1);
  }
  console.log(
    `巡检通过：${viewports.length} 个分辨率，${routes.length} 条路由（零内滚、无裁切、无报错、无 404）`,
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
