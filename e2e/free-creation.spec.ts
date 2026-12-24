import { resumeThrough } from "./helpers";
import { expect, test } from "@playwright/test";
import type { HomeworkEntry } from "../apps/web/src/blender-classroom-live";
import { openClassroom, mockConnector, onlineStatus, viewports } from "./helpers";

for (const [width, height] of viewports) {
  test(`${width}×${height} 自由创作选题、落款、入册并回看`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const lessonId = "creation-01";
    const attemptId = "free-creation";
    const theme = "雨后的静物台";
    const statement = "我把杯子移到窗光边上，留下大片安静的灰，让人想起雨后的房间。".repeat(width === 1366 ? 6 : 1);
    const commands = new Map<string, { type: string; stepId: string; commandId: string }>();
    const records: HomeworkEntry[] = [];
    const demo = "/blender-lessons/levels/practice/08-4.jpg";
    await mockConnector(page, (request, { pathname: path, searchParams }, _route, reply) => {
      if (path.endsWith("/status")) return reply(onlineStatus(lessonId, attemptId));
      if (path.endsWith("/commands")) {
        const command = request.postDataJSON();
        commands.set(command.commandId, command);
        return reply({});
      }
      if (path.includes("/commands/")) {
        const command = commands.get(path.split("/").at(-1)!)!;
        return reply({ state: "succeeded", result: { snapshot: { objects: {} },
          frame: { ...command, lessonId, available: true, frameUrl: demo } } });
      }
      if (path.endsWith("/homework") && request.method() === "POST") {
        const entry = request.postDataJSON();
        const final = entry.stepId === "submit";
        const row = { ...entry, attemptId, lessonId, passed: true, score: 1, stars: final ? 3 : 1,
          savedAt: new Date().toISOString(), imageState: "ready", image: null, frameUrl: demo,
          ...(final ? { creation: { ...entry.creation, renderUrl: demo, projectUrl: "/final.blend" } } : {}) };
        records.unshift(row);
        return reply(row);
      }
      if (path.endsWith("/homework"))
        return reply({ homework: searchParams.get("lessonId") === lessonId ? records : [] });
      return reply({ answers: [], frames: [], capabilities: [], submissions: [] });
    });
    await resumeThrough(page, "creation", 0);
    await openClassroom(page, "#/unit/creation/practice?step=0");
    await expect(page.getByText("场景已就绪", { exact: true })).toBeVisible();
    await expect(page.locator(".udo-step-copy")).toHaveCount(0);
    await expect(page.getByText("检查这一步")).toHaveCount(0);
    await page.getByRole("button",{name:"自拟主题"}).click();
    await page.getByLabel("自拟主题").fill(theme);
    await page.getByRole("button",{name:"选用"}).click();
    await expect(page.getByText(theme,{exact:true})).toBeVisible();
    await page.getByRole("button",{name:"收入画册",exact:true}).click();
    await page.getByLabel("作品名",{exact:true}).fill("午后");
    await page.getByLabel("我的自评").fill(statement);
    expect(records).toHaveLength(0);
    await page.getByRole("button",{name:"确认入册"}).click();
    await expect(page.getByText("已收入我的画册")).toBeVisible();
    expect(records).toHaveLength(1);
    expect(records[0]?.creation).toMatchObject({theme, title:"午后", reflection:statement});
    await openClassroom(page, "#/portfolio");
    await page.getByRole("navigation",{name:"作品集单元"}).getByRole("button",{name:/创作/}).click();
    const placard = page.locator(".album-caption");
    await expect(placard).toContainText("午后");
    await expect(placard).toContainText(theme);
    await expect(placard).toContainText(statement.slice(0,20));
    await expect(placard).not.toContainText("已通过");
    await expect(placard.getByText("保存工程")).toBeVisible();
    await expect(placard.getByText("保存成图")).toBeVisible();
    expect(await placard.evaluate(e => e.scrollHeight <= e.clientHeight + 1 && e.scrollWidth <= e.clientWidth + 1)).toBe(true);
  });
}
