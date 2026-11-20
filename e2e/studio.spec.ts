import { expect, test, type Page } from "@playwright/test";
import { copy } from "../apps/web/src/i18n/zh-CN";

type Vec3 = [number, number, number];
type Rect = { x: number; y: number; width: number; height: number };
type Point = { x: number; y: number };

// createBlankScene 的横幅书签：固定机位让手柄位置可以算出来，拖动断言才确定。
const VIEW = { eye: [5, 4, 7] as Vec3, target: [0, 0.5, 0] as Vec3, focalLengthMm: 35 };
const GIZMO_SIZE = 1;
// three-stdlib TransformControls 的手柄缩放：distance × 1.9 × tan(fov/2) ÷ 7 × size。
const GIZMO_FACTOR = (1.9 * 0.5) / 7;

test("opens a mock session, edits three forms and restores the saved scene", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: copy.signIn }).click();
  await expect(page.getByRole("region", { name: copy.studio })).toBeVisible();
  await expect(page.locator("canvas")).toBeVisible();

  for (const name of Object.values(copy.shapes)) {
    await page.getByRole("button", { name: copy.addShape(name) }).click();
  }
  const list = page.getByRole("region", { name: copy.composition });
  await expect(list.getByRole("listitem")).toHaveCount(3);

  const position = page.getByRole("spinbutton", {
    name: `${copy.fields.position} ${copy.axes[0]}`,
  });
  await position.fill("2.75");
  await position.press("Enter");
  await expect(position).toHaveValue("2.75");
  await page.getByRole("button", { name: copy.undo }).click();
  await expect(position).toHaveValue("1.5");
  await page.getByRole("button", { name: copy.redo }).click();
  await expect(position).toHaveValue("2.75");

  await expect(page.getByTestId("save-state")).toHaveAttribute("data-state", "saved");
  const savedUrl = page.url();
  expect(new URL(savedUrl).searchParams.get("scene")).toBeTruthy();
  await page.reload();
  await expect(page.locator("canvas")).toBeVisible();
  await expect(list.getByRole("listitem")).toHaveCount(3);
  await expect(page).toHaveURL(savedUrl);
  await list.getByRole("button", { name: copy.objectName(copy.shapes.cylinder, 3) }).click();
  await expect(position).toHaveValue("2.75");
  const screenshot = test.info().outputPath("restored-scene.png");
  await page.screenshot({ path: screenshot });
  await test.info().attach("restored-scene", {
    path: screenshot,
    contentType: "image/png",
  });
});

test("drags the viewport gizmo, undoes and redoes, deletes and reloads", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openStudio(page);
  const list = page.getByRole("region", { name: copy.composition });
  for (const name of Object.values(copy.shapes)) {
    await page.getByRole("button", { name: copy.addShape(name) }).click();
  }
  await expect(list.getByRole("listitem")).toHaveCount(3);

  // 先把球与圆柱挪到固定位置，避免和方体的 X 手柄在屏幕上重叠。
  const positionX = axisInput(page, copy.fields.position, 0);
  await list.getByRole("button", { name: copy.objectName(copy.shapes.sphere, 2) }).click();
  await setNumber(positionX, "-3.5");
  await list.getByRole("button", { name: copy.objectName(copy.shapes.cylinder, 3) }).click();
  await setNumber(positionX, "3.5");

  // 在视口里点选方体：机位对准 (0, 0.5, 0)，方体正好落在画布中心。
  const canvas = page.locator("canvas");
  const rect = await canvasRect(canvas);
  const center = project([0, 0.5, 0], rect);
  await page.mouse.click(center.x, center.y);
  await expect(page.locator(".object-title")).toHaveText(copy.objectName(copy.shapes.box, 1));

  await expect(page.getByTestId("mode-translate")).toHaveAttribute("aria-pressed", "true");
  await screenshot(page, "p021-before-drag.png");

  const before = Number(await positionX.inputValue());
  expect(before).toBe(0);

  const drag = await dragTranslateHandle(page, canvas, [0, 0.5, 0]);
  expect(drag.attempts).toBeGreaterThan(0);
  expect(drag.value, "沿 X 拖动后 position.x 应增大").toBeGreaterThan(0.05);
  expect(drag.value).toBeLessThan(4);
  console.log(
    `[P0-21] X 手柄拖动 70px 后 position.x = ${drag.value.toFixed(3)}（尝试 ${drag.attempts} 次）`,
  );
  await expect(positionX).toHaveValue(drag.text);
  expect(Number(await axisInput(page, copy.fields.position, 1).inputValue())).toBeCloseTo(0.5, 6);
  expect(Number(await axisInput(page, copy.fields.position, 2).inputValue())).toBeCloseTo(0, 6);
  await screenshot(page, "p021-after-drag.png");

  await page.getByRole("button", { name: copy.undo }).click();
  await expect(positionX).toHaveValue("0");
  await page.getByRole("button", { name: copy.redo }).click();
  await expect(positionX).toHaveValue(drag.text);

  // 删除：工具栏按钮 → 清单少一条 → 撤销恢复。
  await list.getByRole("button", { name: copy.objectName(copy.shapes.sphere, 2) }).click();
  await page.getByTestId("delete-object").click();
  await expect(list.getByRole("listitem")).toHaveCount(2);
  await expect(page.locator(".object-title")).toHaveCount(0);
  await screenshot(page, "p021-after-delete.png");
  await page.getByRole("button", { name: copy.undo }).click();
  await expect(list.getByRole("listitem")).toHaveCount(3);

  const saveState = page.getByTestId("save-state");
  await expect(saveState).toHaveAttribute("data-state", /pending|saving/);
  await expect(saveState).toHaveAttribute("data-state", "saved");

  const savedUrl = page.url();
  await page.reload();
  await expect(list.getByRole("listitem")).toHaveCount(3);
  await expect(page).toHaveURL(savedUrl);
  await list.getByRole("button", { name: copy.objectName(copy.shapes.box, 1) }).click();
  await expect(positionX).toHaveValue(drag.text);
});

test("rotates and scales with the viewport handles", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openStudio(page);
  await page.getByRole("button", { name: copy.addShape(copy.shapes.box) }).click();
  const canvas = page.locator("canvas");
  const rotationX = axisInput(page, copy.fields.rotation, 0);
  const scaleX = axisInput(page, copy.fields.scale, 0);

  await page.keyboard.press("e");
  await expect(page.getByTestId("mode-rotate")).toHaveAttribute("aria-pressed", "true");
  const rotated = await dragHandleWithRetry(
    page,
    canvas,
    rotationX,
    // X 旋转环在 YZ 平面上，抓环上最靠近镜头的一点，竖直拖动让角度变化最大。
    handlePoint([0, 0.5, 0], [0, 0, 1]),
    { distance: 60, direction: "screen-y" },
  );
  expect(Math.abs(rotated), "拖动旋转环后朝向应改变").toBeGreaterThan(0.5);
  console.log(`[P0-21] 旋转手柄拖动后 rotation.x = ${rotated.toFixed(3)}°`);
  await screenshot(page, "p021-rotated.png");
  await page.getByRole("button", { name: copy.undo }).click();
  await expect(rotationX).toHaveValue("0");

  await page.keyboard.press("r");
  await expect(page.getByTestId("mode-scale")).toHaveAttribute("aria-pressed", "true");
  const scaled = await dragHandleWithRetry(
    page,
    canvas,
    scaleX,
    handlePoint([0, 0.5, 0], [0.85, 0, 0]),
    { distance: 70, direction: "axis-x" },
  );
  expect(scaled, "沿 X 拖动缩放块后 scale.x 应增大").toBeGreaterThan(1.05);
  console.log(`[P0-21] 缩放手柄拖动后 scale.x = ${scaled.toFixed(3)}`);
  await screenshot(page, "p021-scaled.png");
  await page.getByRole("button", { name: copy.undo }).click();
  await expect(scaleX).toHaveValue("1");
});

test("shows a distinct save state for a stale scene and reloads the latest version", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openStudio(page);
  await page.getByRole("button", { name: copy.addShape(copy.shapes.box) }).click();
  const positionX = axisInput(page, copy.fields.position, 0);
  await setNumber(positionX, "1.5");
  await expect(page.getByTestId("save-state")).toHaveAttribute("data-state", "saved");
  const url = page.url();

  // 第二个标签页拿到同一作品的另一份 etag，先写入更早的修改。
  const other = await context.newPage();
  await other.goto(url);
  await expect(other.getByRole("region", { name: copy.studio })).toBeVisible();
  const otherPosition = axisInput(other, copy.fields.position, 0);
  await other.getByRole("region", { name: copy.composition }).getByRole("listitem").first().click();
  await setNumber(otherPosition, "-2.5");
  await expect(other.getByTestId("save-state")).toHaveAttribute("data-state", "saved");
  await other.close();

  await setNumber(positionX, "2.25");
  const saveState = page.getByTestId("save-state");
  await expect(saveState).toHaveAttribute("data-state", "conflict");
  await expect(saveState).toContainText(copy.saveStates.conflict);
  await page.getByTestId("reload-latest").click();
  await expect(saveState).toHaveAttribute("data-state", "saved");
  // 重新载入会重建会话（等价 store.reset），选中被清空，需要重新点选。
  await page
    .getByRole("region", { name: copy.composition })
    .getByRole("button", { name: copy.objectName(copy.shapes.box, 1) })
    .click();
  await expect(positionX).toHaveValue("-2.5");
});

async function openStudio(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: copy.signIn }).click();
  await expect(page.getByRole("region", { name: copy.studio })).toBeVisible();
  await expect(page.locator("canvas")).toBeVisible();
}

function axisInput(page: Page, field: string, axis: 0 | 1 | 2) {
  return page.getByRole("spinbutton", { name: `${field} ${copy.axes[axis]}` });
}

async function setNumber(input: ReturnType<typeof axisInput>, value: string) {
  await input.fill(value);
  await input.press("Enter");
  await expect(input).toHaveValue(value);
}

async function canvasRect(canvas: ReturnType<Page["locator"]>) {
  const rect = await canvas.boundingBox();
  expect(rect).not.toBeNull();
  return rect as Rect;
}

async function screenshot(page: Page, name: string) {
  await page.screenshot({ path: `docs/spikes/${name}` });
  await test.info().attach(name, { path: `docs/spikes/${name}`, contentType: "image/png" });
}

/**
 * 沿 X 手柄拖一次。手柄被点到才算命中；没命中时轨道相机可能被转动，
 * 因此每轮先复位视角，最多试三个落点，最终结果仍由断言把关。
 */
async function dragTranslateHandle(page: Page, canvas: ReturnType<Page["locator"]>, origin: Vec3) {
  const xInput = axisInput(page, copy.fields.position, 0);
  for (const [index, fraction] of [0.85, 1, 0.6].entries()) {
    await page.getByTestId("reset-view").click();
    const rect = await canvasRect(canvas);
    const start = project(handlePoint(origin, [fraction, 0, 0]), rect);
    const direction = screenDirection(origin, [1, 0, 0], rect);
    await drag(page, start, direction, 70);
    const text = await xInput.inputValue();
    const value = Number(text);
    if (value > 0.05) return { value, text, attempts: index + 1 };
    await page
      .getByRole("button", { name: copy.undo })
      .click({ timeout: 1000 })
      .catch(() => {});
  }
  throw new Error("X 手柄拖动未生效：三次落点都没有命中手柄");
}

async function dragHandleWithRetry(
  page: Page,
  canvas: ReturnType<Page["locator"]>,
  input: ReturnType<typeof axisInput>,
  handle: Vec3,
  options: { distance: number; direction: "screen-x" | "screen-y" | "axis-x" },
) {
  const initial = Number(await input.inputValue());
  for (const [index, scale] of [1, 0.8, 1.15].entries()) {
    await page.getByTestId("reset-view").click();
    const rect = await canvasRect(canvas);
    const start = project(handle, rect);
    const direction =
      options.direction === "screen-x"
        ? { x: 1, y: 0 }
        : options.direction === "screen-y"
          ? { x: 0, y: 1 }
          : screenDirection(handle, [1, 0, 0], rect);
    await drag(page, start, direction, options.distance * scale);
    const value = Number(await input.inputValue());
    if (Math.abs(value - initial) > 1e-6) return value;
    await page
      .getByRole("button", { name: copy.undo })
      .click({ timeout: 1000 })
      .catch(() => {});
    if (index === 2) throw new Error("手柄拖动未生效：三次落点都没有命中手柄");
  }
  throw new Error("手柄拖动未生效");
}

async function drag(page: Page, start: Point, direction: Point, distance: number) {
  const length = Math.hypot(direction.x, direction.y) || 1;
  const dx = (direction.x / length) * distance;
  const dy = (direction.y / length) * distance;
  await page.mouse.move(start.x, start.y);
  await page.mouse.move(start.x + dx * 0.2, start.y + dy * 0.2, { steps: 2 });
  await page.mouse.down();
  await page.mouse.move(start.x + dx * 0.5, start.y + dy * 0.5, { steps: 4 });
  await page.mouse.move(start.x + dx, start.y + dy, { steps: 6 });
  await page.mouse.up();
}

/** 手柄某一轴上的落点：物体位置 + 轴向量 × 手柄臂长。 */
function handlePoint(origin: Vec3, arm: Vec3): Vec3 {
  const scale = gizmoScale(origin);
  return [origin[0] + arm[0] * scale, origin[1] + arm[1] * scale, origin[2] + arm[2] * scale];
}

function gizmoScale(origin: Vec3) {
  const distance = Math.hypot(
    VIEW.eye[0] - origin[0],
    VIEW.eye[1] - origin[1],
    VIEW.eye[2] - origin[2],
  );
  return distance * GIZMO_FACTOR * GIZMO_SIZE;
}

/** 世界点 → 画布内的客户端坐标（透视投影，机位取自横幅书签）。 */
function project(point: Vec3, rect: Rect): Point {
  const fov = 2 * Math.atan(17.5 / VIEW.focalLengthMm);
  const forward = normalize(sub(VIEW.target, VIEW.eye));
  const right = normalize(cross([0, 1, 0], forward.map((value) => -value) as Vec3));
  const up = cross(forward.map((value) => -value) as Vec3, right);
  const delta = sub(point, VIEW.eye);
  const depth = dot(delta, forward);
  const tan = Math.tan(fov / 2);
  const aspect = rect.width / rect.height;
  const ndcX = dot(delta, right) / depth / (tan * aspect);
  const ndcY = dot(delta, up) / depth / tan;
  return {
    x: rect.x + ((ndcX + 1) / 2) * rect.width,
    y: rect.y + ((1 - ndcY) / 2) * rect.height,
  };
}

/** 某个世界方向在屏幕上的单位方向。 */
function screenDirection(origin: Vec3, axis: Vec3, rect: Rect): Point {
  const from = project(origin, rect);
  const to = project(
    [origin[0] + axis[0] * 0.5, origin[1] + axis[1] * 0.5, origin[2] + axis[2] * 0.5],
    rect,
  );
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy) || 1;
  return { x: dx / length, y: dy / length };
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function normalize(a: Vec3): Vec3 {
  const length = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / length, a[1] / length, a[2] / length];
}
