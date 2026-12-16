// Regenerate the small display copies after replacing course originals. Zoom uses the originals.
import { Buffer } from "node:buffer";
import { chromium } from "@playwright/test";
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const web = resolve(import.meta.dirname, "../apps/web");
const root = join(web, "public/blender-lessons");
const output = join(root, "previews");
await mkdir(output, { recursive: true });
const browser = await chromium.launch();
const files = {};
try {
  const page = await browser.newPage();
  for (const folder of ["references", "ppt", "levels", "levels/practice"]) {
    let before = 0, after = 0;
    for (const name of (await readdir(join(root, folder))).sort()) {
      if (!/\.(png|jpe?g)$/i.test(name)) continue;
      const input = await readFile(join(root, folder, name));
      const preview = await page.evaluate(async ({ data, limit }) => {
        const img = new globalThis.Image();
        img.src = data;
        await img.decode();
        const ratio = Math.min(1, limit / Math.max(img.width, img.height));
        const canvas = globalThis.document.createElement("canvas");
        canvas.width = Math.round(img.width * ratio);
        canvas.height = Math.round(img.height * ratio);
        const context = canvas.getContext("2d");
        context.imageSmoothingQuality = "high";
        context.drawImage(img, 0, 0, canvas.width, canvas.height);
        return canvas.toDataURL("image/webp", 0.91).split(",")[1];
      }, {
        data: "data:image/" + (name.endsWith(".png") ? "png" : "jpeg") + ";base64," + input.toString("base64"),
        limit: folder === "levels/practice" ? 360 : 1200,
      });
      const bytes = Buffer.from(preview, "base64");
      before += input.length;
      if (bytes.length > input.length * 0.85) { after += input.length; continue; }
      const file = createHash("sha256").update(bytes).digest("hex").slice(0, 16) + ".webp";
      files[folder + "/" + name] = file;
      await writeFile(join(output, file), bytes);
      after += bytes.length;
    }
    console.log(folder, before, after);
  }
  await writeFile(join(web, "src/course/previews.json"), JSON.stringify(files, null, 2) + "\n");
} finally {
  await browser.close();
}
