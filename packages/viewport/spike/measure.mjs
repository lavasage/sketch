import console from "node:console";
import process from "node:process";
import { chromium } from "@playwright/test";

// 关闭 vsync 会让帧率虚高，这里保持真实垂直同步，只看能否稳住 30fps 以上。
const browser = await chromium.launch({
  channel: "chrome",
  headless: process.env.HEADLESS === "1",
  args: ["--use-angle=d3d11", "--ignore-gpu-blocklist", "--window-size=1920,1080"],
});
const page = await browser.newPage({
  viewport: { width: 1920, height: 1080 },
  deviceScaleFactor: 1,
});
const scenarios = {
  meshesHigh: "instanced=0&demand=0",
  instancesHigh: "demand=0",
  demandIdle: "idle=1",
  demandHigh: "",
  demandLow: "quality=low",
};

try {
  for (const [name, search] of Object.entries(scenarios)) {
    await page.goto(`http://127.0.0.1:4180/?${search}`);
    await page.locator("html[data-result]").waitFor({ state: "attached", timeout: 30000 });
    const result = JSON.parse(await page.locator("html").getAttribute("data-result"));
    if (result.width !== 1920 || result.height !== 1080) throw new Error("Unexpected draw buffer");
    if (name !== "demandIdle" && result.frames === 0) throw new Error("No sample frames");
    console.log(JSON.stringify({ name, ...result }));
    const screenshot = process.argv[2];
    if (name === "demandHigh" && screenshot) {
      await page.screenshot({ path: screenshot, type: "jpeg", quality: 85 });
    }
  }
} finally {
  await browser.close();
}
