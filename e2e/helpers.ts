import { CLASSROOM_ADDON_VERSION } from "../services/local-connector/src/protocol";
import type { Page, Route } from "@playwright/test";
import type { HomeworkEntry } from "../apps/web/src/blender-classroom-live";

// Source-mode browser tests emulate the current checkout. ZIP parity is checked at release.
export const currentAddonVersion = CLASSROOM_ADDON_VERSION;

/** 三档验收视口，所有响应式用例共用同一份。 */
export const viewports = [
  [1920, 1080],
  [1440, 900],
  [1366, 768],
] as const;

/** 一次通过检查的作业记录；测试只覆盖需要变化的字段。 */
export function homeworkRow(
  n: number,
  lessonId: string,
  stepId: string = lessonId,
  fields: Partial<HomeworkEntry> = {},
): HomeworkEntry {
  return {
    homeworkId: `hw-${n}`,
    commandId: `check-${n}`,
    attemptId: lessonId,
    lessonId,
    stepId,
    passed: true,
    score: 1,
    stars: 3,
    savedAt: new Date(n * 1000).toISOString(),
    imageState: "ready",
    image: null,
    frameUrl: `/local-blender/v1/frames/${n}`,
    ...fields,
  };
}

/** 已选窗口、插件版本达标的连接器状态。 */
export function onlineStatus(
  lessonId: string,
  attemptId: string,
  addonVersion = currentAddonVersion,
) {
  return {
    protocolVersion: "0.3",
    commands: ["read_scene", "open_exercise", "capture_view"],
    blender: { state: "running" },
    extension: {
      protectsPersonalWork: true,
      state: "online",
      target: null,
      legacy: false,
      conflict: null,
      selection: { state: "selected_online", sessionId: "window", addonVersion, captureView: true },
    },
    attempt: { state: "connected", attemptId, lessonId },
  };
}

export function mockConnector(
  page: Page,
  handler: (
    request: ReturnType<Route["request"]>,
    url: URL,
    route: Route,
    json: (body: unknown) => Promise<void>,
  ) => Promise<void> | void,
) {
  return page.route("**/local-blender/v1/**", (route) => {
    const request = route.request();
    return handler(request, new URL(request.url()), route, (body) => route.fulfill({ json: body }));
  });
}

export function mockArchive(page: Page, rows: HomeworkEntry[]) {
  return mockConnector(page, (_request, { pathname, searchParams }, route, json) => {
    if (pathname.endsWith("/homework")) {
      return json({
        homework: rows.filter((row) => row.lessonId === searchParams.get("lessonId")),
      });
    }
    if (pathname.includes("/frames/")) {
      return route.fulfill({
        contentType: "image/svg+xml",
        body: `<svg xmlns="http://www.w3.org/2000/svg" width="${400 + Number(pathname.split("/").at(-1))}" height="300"/>`,
      });
    }
    return json({ answers: [], submissions: [], capabilities: [] });
  });
}

export async function resumeThrough(page: Page, unit: string, step: number) {
  const order = ["studio","composition","perspective","structure","light","material","space","creation"];
  await page.route("**/capabilities?include=progress", r => r.fulfill({ json: {
    capabilities: [], cleared: order.slice(0, order.indexOf(unit)), limits: { ...Object.fromEntries(order.slice(0, order.indexOf(unit)).map((id,i) => [id,[3,2,3,3,5,4,4][i]])), [unit]: step }, passedSteps: [],
  }}));
}

export async function returningStudent(page: Page) {
  await page.addInitScript(() => localStorage.setItem("sketch.setup.ready", "1"));
}

export function openClassroom(page: Page, hash = "") {
  return page.goto(`/blender${hash}`);
}

export async function openRecords(page: Page, chapter: string) {
  await openClassroom(page, "#/portfolio");
  await page.getByRole("navigation", {name:"作品集单元"}).getByRole("button",{name:new RegExp(chapter)}).click();
  const records = page.getByRole("button", { name:"学习记录", exact:true });
  await records.click();
  await page.locator(".album-records").waitFor();
}
