import { expect, test } from "@playwright/test";

test("首页起稿保留露出的底边，圆锥止于方体、方体止于球面", async ({ page }) => {
  await page.goto("/blender");
  const outline = page.getByRole("img", { name: /静物素描.*起稿/ });
  const samples = await outline.evaluate(async (image: HTMLImageElement) => {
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

test("空间遮挡示范中，前景方体截住中景球的左轮廓", async ({ page }) => {
  await page.goto("/blender#/unit/space/practice");
  await page.getByRole("button", { name: "放大第 2 步参考示范图" }).click();
  const diagram = page.getByRole("dialog").getByRole("img", { name: "本步参考示范" });
  const faces = await diagram.evaluate((svg: SVGSVGElement) => {
    const transform = svg.getScreenCTM()!;
    const visibleAt = (x: number, y: number) => {
      const point = new DOMPoint(x, y).matrixTransform(transform);
      return document.elementFromPoint(point.x, point.y);
    };
    const face = visibleAt(48, 60);
    const overlap = visibleAt(65, 60);
    const ball = visibleAt(88, 60);
    return { sameFace: face === overlap, ballVisible: ball?.tagName === "circle" };
  });
  expect(faces).toEqual({ sameFace: true, ballVisible: true });
});
