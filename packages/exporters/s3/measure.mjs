import console from "node:console";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import process from "node:process";
import { chromium } from "@playwright/test";

const output = resolve(process.argv[2] ?? "test-results/s3");
await mkdir(output, { recursive: true });
const browser = await chromium.launch({
  channel: "chrome",
  headless: process.env.HEADLESS === "1",
  args: ["--use-angle=d3d11"],
});

try {
  const page = await browser.newPage({ acceptDownloads: true });
  await page.goto("http://127.0.0.1:4181/");
  await page.waitForFunction(() => typeof globalThis.window.exportS3 === "function");
  const cdp = await page.context().newCDPSession(page);
  const gpu = await page.evaluate(() => globalThis.window.s3Renderer);
  const seams = await page.evaluate(() => globalThis.window.checkSeams());
  console.log(JSON.stringify({ chrome: browser.version(), gpu, seams }));
  for (const [portrait, forceFallback] of [
    [false, false],
    [true, false],
    [false, true],
    [true, true],
  ]) {
    const before = await cdp.send("Runtime.getHeapUsage");
    const result = await page.evaluate(
      async ({ portrait, forceFallback }) => {
        const result = await globalThis.window.exportS3(portrait, forceFallback);
        const bitmap = await globalThis.createImageBitmap(
          await (await globalThis.fetch(result.url)).blob(),
        );
        try {
          return { ...result, decodedWidth: bitmap.width, decodedHeight: bitmap.height };
        } finally {
          bitmap.close();
        }
      },
      { portrait, forceFallback },
    );
    const after = await cdp.send("Runtime.getHeapUsage");
    const baseline = forceFallback ? [1920, 1080] : [3840, 2160];
    const [width, height] = portrait ? [...baseline].reverse() : baseline;
    if (
      result.fallback !== forceFallback ||
      result.decodedWidth !== width ||
      result.decodedHeight !== height
    ) {
      throw new Error("Unexpected decoded resolution or fallback mode.");
    }
    const file = `${portrait ? "portrait" : "landscape"}-${forceFallback ? "2k" : "4k"}.png`;
    const download = page.waitForEvent("download");
    await page.evaluate(
      ({ url, file }) => {
        const link = globalThis.document.createElement("a");
        link.href = url;
        link.download = file;
        link.click();
      },
      { url: result.url, file },
    );
    await (await download).saveAs(resolve(output, file));
    await page.evaluate((url) => globalThis.URL.revokeObjectURL(url), result.url);
    const { url, ...data } = result;
    void url;
    console.log(
      JSON.stringify({
        file,
        ...data,
        jsHeapBytes: [before.usedSize, after.usedSize],
        externalBackingBytes: [before.backingStorageSize, after.backingStorageSize],
      }),
    );
  }
} finally {
  await browser.close();
}
