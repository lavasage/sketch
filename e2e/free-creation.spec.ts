import { expect, test } from "@playwright/test";
import type { HomeworkEntry } from "../apps/web/src/blender-classroom-live";
import { openClassroom, mockConnector, onlineStatus, viewports } from "./helpers";

for (const [width, height] of viewports) {
  test(`${width}×${height} 自主完成素描四步，结业画册保存主题和落款`, async ({ page }) => {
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
    await openClassroom(page, "#/unit/creation/practice?step=0");
    await expect(page.getByText("场景已就绪", { exact: true })).toBeVisible();
    const complete = page.getByRole("button", { name: /完成这一步/ });
    const submit = page.getByRole("button", { name: "提交结业作品", exact: true });
    const card = page.locator(".udo-step-copy");
    const themeInput = page.getByLabel("创作主题");
    await complete.click();
    await expect(page.locator(".udo-status")).toContainText("选择或自拟主题");
    expect(records).toHaveLength(0);
    await themeInput.getByRole("button", { name: "心情" }).click();
    await themeInput.getByRole("button", { name: "平静" }).click();
    await expect(themeInput.getByRole("button", { name: "平静" })).toHaveAttribute("aria-pressed", "true");
    await themeInput.getByRole("button", { name: "自拟" }).click();
    await page.getByRole("textbox", { name: "自拟主题", exact: true }).fill(theme);
    await page.getByRole("button", { name: "读取当前画面", exact: true }).click();
    await expect(page.locator(".udo-answer-slot img").first()).toBeVisible();
    for (const [i, id] of ["theme", "compose", "contrast"].entries()) {
      await card.nth(i).click();
      await complete.click();
      await expect.poll(() => records[0]?.stepId).toBe(id);
    }
    await card.nth(3).click();
    const assessment = page.getByRole("checkbox", { name: "贴合所选主题" });
    const note = page.getByRole("textbox", { name: /写一句话说明/ });
    await note.fill(statement);
    await submit.click();
    await expect(page.locator(".udo-status")).toContainText("至少勾选一项素描自评");
    expect(records).toHaveLength(3);
    await note.fill(" ");
    await assessment.check();
    await submit.click();
    await expect(page.locator(".udo-status")).toContainText("请写一句话");
    expect(records).toHaveLength(3);
    await note.fill(statement);
    await submit.click();
    await expect.poll(() => records[0]?.stepId).toBe("submit");
    expect(records[0]?.creation).toMatchObject({ theme, reflection: statement, selfAssessment: ["贴合所选主题"] });
    await openClassroom(page, "#/portfolio");
    const placard = page.locator(".album-final");
    await expect(placard).toContainText(statement.slice(0, 120));
    await expect(placard).toContainText("已入册");
    await expect(placard).toContainText("我的自评");
    await expect(placard).not.toContainText(/星|★/);
    await expect(placard.getByRole("list", { name: "我的素描自评" })).toContainText("贴合所选主题");
    if (statement.length > 120) {
      await placard.getByRole("button", { name: /翻阅落款/ }).click();
      await expect(placard).toContainText(statement.slice(120));
    }
    const overflow = await placard.evaluate(element => {
      const rect = element.getBoundingClientRect();
      return rect.right > innerWidth || rect.bottom > innerHeight ||
        element.scrollHeight > element.clientHeight + 1 ||
        element.scrollWidth > element.clientWidth + 1;
    });
    expect(overflow).toBe(false);
    await expect(page.getByText(theme, { exact: true }).first()).toBeVisible();
  });
}
