import { expect, test } from "@playwright/test";
import { openClassroom } from "./helpers";

test("课程起稿原图保留露出的底边，圆锥止于方体、方体止于球面", async ({ page }) => {
  await page.route("**/local-blender/v1/**", route => route.abort());
  await openClassroom(page);
  const samples = await page.evaluate(async () => {
    const image = new Image();
    image.src = "./blender-lessons/levels/still-life-outline.jpg";
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = 1200;
    canvas.height = 900;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    // 沿同一条底边分别在遮挡交点两侧取样。小块内的最暗像素能捕捉细铅笔线。
    function darkest(x: number, y: number) {
      const { data } = ctx.getImageData(x - 3, y - 4, 7, 9);
      return Math.min(...data.filter((_, i) => i % 4 === 0));
    }
    return {
      visibleCone: darkest(457, 287),
      hiddenCone: darkest(495, 289),
      visibleCube: darkest(542, 323),
      hiddenCube: darkest(629, 307),
    };
  });
  expect(samples.visibleCone).toBeLessThan(180);
  expect(samples.visibleCube).toBeLessThan(180);
  expect.soft(samples.hiddenCone).toBeGreaterThan(220);
  expect.soft(samples.hiddenCube).toBeGreaterThan(220);
});

test("空间两张同机位示范中，书挡住罐腹并保留罐口", async ({ page }) => {
  await openClassroom(page, "#/unit/space/practice?step=1");
  const choice = page.getByRole("combobox", { name: "我要保留的画面" });
  const thumbnail = page.getByRole("button", { name: "放大第 2 步参考示范图" });
  const urls: string[] = [];
  for (const intent of ["apart", "overlap"]) {
    await choice.selectOption(intent);
    await thumbnail.click();
    const image = page.getByRole("dialog").getByRole("img", { name: "遮挡示范" });
    urls.push((await image.getAttribute("src"))!);
    await page.keyboard.press("Escape");
  }
  const counts = await page.evaluate(async paths => {
    const [separated, overlapped] = await Promise.all(paths.map(async path => {
      const image = new Image();
      image.src = path;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = 320;
      canvas.height = 240;
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(image, 0, 0, 320, 240);
      return ctx.getImageData(0, 0, 320, 240).data;
    }));
    let pottery = 0, occluded = 0, rimY = 240, firstCoveredY = 240;
    // Both plates use a fixed camera. Within the jar's projected bounds,
    // its lit plaster is lighter than the backdrop and the dark book cover.
    for (let y = 78; y < 160; y++) {
      for (let x = 125; x < 193; x++) {
        const i = (y * 320 + x) * 4;
        if (separated![i]! < 185) continue;
        pottery++;
        rimY = Math.min(rimY, y);
        if (overlapped![i]! > 135) continue;
        occluded++;
        firstCoveredY = Math.min(firstCoveredY, y);
      }
    }
    return { pottery, occluded, rimY, firstCoveredY };
  }, urls);
  expect(counts.pottery).toBeGreaterThan(500);
  expect(counts.rimY).toBeLessThan(85);
  expect(counts.occluded).toBeGreaterThan(30);
  expect(counts.occluded / counts.pottery).toBeLessThan(0.35);
  expect(counts.firstCoveredY - counts.rimY).toBeGreaterThan(15);
});
