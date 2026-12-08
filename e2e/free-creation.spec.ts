import { expect, test } from "@playwright/test";
import type { HomeworkEntry } from "../apps/web/src/blender-classroom-live";

for (const [width, height] of [[1920, 1080], [1440, 900], [1366, 768]]) {
  test(`${width}×${height} 自主完成素描四步，结业画册保存主题和落款`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const lessonId = "creation-01";
    const attemptId = "free-creation";
    const theme = "雨后的静物台";
    const statement = "我把杯子移到窗光边上，留下大片安静的灰，让人想起雨后的房间。".repeat(width === 1366 ? 6 : 1);
    const commands = new Map<string, { type: string; stepId: string; commandId: string }>();
    const records: HomeworkEntry[] = [];
    const demo = "/blender-lessons/levels/practice/08-4.jpg";
    await page.route("**/local-blender/v1/**", async route => {
      const request = route.request();
      const url = new URL(request.url());
      const path = url.pathname;
      const reply = (json: unknown) => route.fulfill({ json });
      if (path.endsWith("/status")) return reply({
        protocolVersion: "0.3", blender: { state: "running" },
        extension: { state: "online", protectsPersonalWork: true, selection: {
          state: "selected_online", sessionId: "window", addonVersion: "0.2.51", captureView: true,
        } }, attempt: { state: "connected", attemptId, lessonId },
      });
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
      if (path.endsWith("/homework")) return reply({ homework: url.searchParams.get("lessonId") === lessonId ? records : [] });
      return reply({ answers: [], frames: [], capabilities: [], submissions: [] });
    });
    await page.goto("/blender#/unit/creation/practice?step=0");
    await expect(page.getByText("场景已就绪", { exact: true })).toBeVisible();
    const complete = page.getByRole("button", { name: /完成这一步/ });
    const submit = page.getByRole("button", { name: "提交结业作品", exact: true });
    const card = page.locator(".udo-step-copy");
    const themeInput = page.getByLabel("创作主题");
    await complete.click();
    await expect(page.locator(".udo-status")).toContainText("选择或自拟主题");
    expect(records).toHaveLength(0);
    await themeInput.selectOption("custom");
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
    await page.goto("/blender#/portfolio");
    const placard = page.locator(".album-final");
    await expect(placard).toContainText(statement.slice(0, 120));
    await expect(placard).toContainText("3 星 · 完成结业创作");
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
