import { expect, it } from "vitest";
import { CLASSROOM_ADDON_VERSION, PROTOCOL_VERSION } from "./protocol.ts";
import { practiceAccess } from "./connector/native-practice.ts";
import { annotationLabels } from "./connector/media.ts";
import { clearedUnits, exercisePlans } from "./practice/plan.ts";
import { cards, menu, nativeGuide } from "./practice/catalog.ts";
import { archiveHomework, queueCommand, attachBody, blankDocument, DESKTOP_SESSION, exerciseDocument, expectStatus, harness, nextId,
  QA_SESSION, snapshotFor, windowClient } from "./connector.test-helpers.ts";

it("先练视口导航，再按虚线拉伸瓶身和连接瓶颈", () => {
  const tips = (id: string) => nativeGuide(cards.findIndex(({ step }) => step.stepId === id), 0).tips.join(" ");
  expect(tips("select")).toMatch(/滚轮.*拉近.*退远.*左键.*大纲视图/);
  expect(tips("front")).toMatch(/中键.*环绕.*小键盘 1/);
  expect(tips("side")).toMatch(/小键盘 3.*右墙.*Shift.*中键.*平移/);
  expect(tips("top")).toMatch(/中键.*滚轮.*小键盘 7/);
  expect(tips("structure-01-lamp-frame")).toMatch(/柱体.*按 S 再按 Z.*拉长.*锥体.*底座.*Ctrl .* P.*Esc/);
  expect(tips("structure-04-bull")).toMatch(/经纬球.*按 S 再按 Z.*拉长.*贴台.*柱体.*嵌入.*正面.*侧面/);
});

it("光影区分记录和判分，按所选光源提供明确数值", () => {
  const tips = (id: string, choice = 0) => nativeGuide(cards.findIndex(c => c.step.lessonId === id), choice).tips.join(" ");
  expect(tips("light-04-kinds")).toMatch(/记录点光.*面光.*检查这一步/);
  expect(tips("light-06-real-source")).toContain("F3F9FF");
  expect(tips("light-06-real-source", 1)).toContain("FFEDD3");
  expect(tips("light-07-contrast")).toMatch(/40 瓦.*20 瓦/);
  expect(tips("light-07-contrast", 1)).toMatch(/40 瓦.*6 瓦/);
});

it("空间成图指明输出属性、取景、检查和渲染结果的保存入口", () => {
  const guide = nativeGuide(cards.findIndex(c => c.step.lessonId === "space-05-finish"), 0);
  expect(guide.tips.join(" ")).toMatch(/打印机.*输出属性.*格式.*主相机.*按 G.*两次 Z.*检查这一步.*F12.*渲染结果窗口.*图像 → 另存为.*PNG.*建模窗口.*保存副本/);
});

it("八单元 练习入口的原生指导和风格选择不要求返回网页", () => {
  expect(cards).toHaveLength(32);
  expect(new Set(menu.map(item => item.unitTitle)).size).toBe(8);
  expect(menu.filter(item => item.labels).map(item => item.labels?.length)).toEqual([4, 3]);
  for (const [index, card] of cards.entries()) {
    expect(menu[index]?.labels).toEqual(annotationLabels(card.step.lessonId, card.step.stepId));
    for (let choice = 0; choice < Math.max(1, card.choices.length); choice++) {
      const guide = nativeGuide(index, choice);
      expect(JSON.stringify(guide)).not.toContain("网页");
      expect(guide.tips.every(tip => tip.length > 0 && tip.length <= 360)).toBe(true);
      if (!["space-05-finish", "light-04-kinds", "light-06-real-source", "light-07-contrast"].includes(card.step.lessonId)) {
        expect(guide.tips.join(" "), card.step.lessonId).not.toMatch(/(?:填入?|填为|输入|设为|改为|[XYZ]\s*=)\s*-?\d/);
      }
      expect(guide.styleLabel).toBe(card.choices[choice]?.label);
    }
  }
});

async function classroom() {
  const test = await harness({ withRoomTemplates: true, withStructureTemplates: true });
  async function connect(session: string) {
    const client = windowClient(test, session, CLASSROOM_ADDON_VERSION);
    const attached = await expectStatus(client.post("/extension/attach",
      attachBody(test, session, blankDocument, { addonVersion: CLASSROOM_ADDON_VERSION, confirm: true })), 200);
    client.bearer = String(attached.body.accessToken);
    const identity = { protocolVersion: PROTOCOL_VERSION, instanceId: test.instanceId };
    let document: unknown = blankDocument;
    let revision: unknown = null;
    const poll = async (action?: object) => {
      const { body } = await expectStatus(client.post("/extension/poll", {
        ...identity, document, practice: { revision, menu: !!revision, action }, activeGuideRevision: "0",
      }), 200);
      const practice = body.practice as Record<string, unknown> | undefined;
      if (practice) revision = practice.revision;
      return { ...body, practice, command: body.command as Record<string, string> | null };
    };
    async function finish(command: Record<string, string>, selected: string | null = null) {
      const { sessionId, attemptId, commandId, leaseId } = command;
      document = exerciseDocument(command.exercisePath!);
      const snapshot = { ...snapshotFor(sessionId!, attemptId!), studioObservation: {
        objects: [{ role: "shape-cube", name: "方体" }], selectedRole: selected,
      } };
      await expectStatus(client.post("/extension/receipts", { ...identity, sessionId, attemptId, commandId,
        leaseId, document, templateId: "light", templateVersion: 1, outcome: "succeeded", result: { snapshot },
      }), 200);
    }
    return { poll, finish, action: (kind: string, index: number) => ({ kind, index, id: nextId(), revision }) };
  }
  return { test, connect, ...await connect(DESKTOP_SESSION) };
}

it("空间摆法从顶栏切换后同步网页，网页也能切回分开", async () => {
  const { test, poll, action } = await classroom();
  await test.browser.bootstrap();
  const index = cards.findIndex(c => c.step.lessonId === "space-02-overlap");
  const apart = () => test.browser.post("/active-guide", nativeGuide(index, 0));
  await expectStatus(apart(), 200);
  expect((await poll()).practice?.choice).toBe(0);
  const changed = await poll({ ...action("choose", index), choice: 1 });
  expect(changed.practice?.choice).toBe(1);
  expect(changed.command).toBeNull();
  expect((await test.browser.get("/status")).body.extension).toMatchObject({ nativeStep: { choiceId: "overlap" } });
  await expectStatus(apart(), 200);
  expect((await poll()).practice?.choice).toBe(0);
});

it("网页检查后，当前 Blender 窗口收到本次结果和调整提示", async () => {
  const { test, poll, finish, action } = await classroom();
  await poll();
  const opened = await poll(action("open", 0));
  await finish(opened.command!);
  await poll();
  await test.browser.bootstrap();
  const attempt = opened.command!.attemptId!;
  const step = { lessonId: "studio-02-identify", stepId: "select" };
  for (const selected of [null, "shape-cube", null]) {
    const commandId = nextId();
    await expectStatus(queueCommand(test.browser, attempt, commandId, "read_scene", step), 202);
    await finish((await poll()).command!, selected);
    await expectStatus(archiveHomework(test, attempt, { ...step, commandId, homeworkId: nextId(),
      score: selected ? 1 : 0, passed: !!selected }), 201);
    const result = (await poll()).practice;
    expect(result?.canAdvance).toBe(!!selected);
    expect(result?.message).toContain(selected ? "已通过" : "未通过 · 请先在台上点选");
    expect((await poll()).practice).toBeUndefined();
  }
});

it("不打开网页也能选章、错答重试，重复轮询只归档一次，画册能读到两次结果", async () => {
  const { test, poll, finish, action } = await classroom();
  expect((await poll()).practice?.menu).toHaveLength(32);
  expect((await poll()).practice).toBeUndefined();
  const skipped = await poll(action("open", 2));
  expect(skipped.command).toBeNull();
  expect((skipped.practice?.available as boolean[]).slice(0, 4)).toEqual([true, false, false, false]);
  const open = action("open", 0);
  const first = await poll(open);
  expect(first.command?.type).toBe("open_exercise");
  expect((await poll(open)).command).toBeNull();
  await finish(first.command!);
  expect((await poll()).practice).toMatchObject({ index: 0, busy: false });
  for (const selected of [null, "shape-cube"]) {
    const check = action("check", 0);
    const read = await poll(check);
    expect(read.command?.type).toBe("read_scene");
    await finish(read.command!, selected);
    const saved = await poll(check);
    expect(saved.command).toBeNull();
    expect((saved.practice?.available as boolean[]).slice(0, 4)).toEqual([true, !!selected, false, false]);
    expect(saved.practice?.message).toContain(selected ? "已通过" : "点选");
  }
  await test.browser.bootstrap();
  const rows = (await test.browser.get("/homework?lessonId=studio-02-identify")).body.homework;
  expect(rows).toMatchObject([{ passed: true }, { passed: false }]);
  expect((await test.browser.get("/status")).body.extension).toMatchObject({
    nativePractice: true, nativeStep: { lessonId: "studio-02-identify", stepId: "select" },
  });
});

it("空间首通停在画室，网页进入创作后才开放创作台，结业后可自由选练", () => {
  const history = cards.map(({ step }) => ({ lessonId: step.lessonId, stepId: step.stepId, attemptId: step.lessonId, passed: true }));
  const theme = history.findIndex(row => row.stepId === "submit");
  const first = history.slice(0, theme);
  const space = practiceAccess(first, theme - 1);
  expect(space.returnUnit).toBe("space");
  expect(space.available[theme]).toBe(false);
  expect(space.available[0]).toBe(false);
  expect(practiceAccess(first, theme).available.slice(theme)).toEqual([true]);
  expect(practiceAccess(history).free).toBe(false);
  const work = { ...history.at(-1)!, creation: { reflection: "我用侧光表现体积", files: { render: "a.png", project: "a.blend" } } };
  expect(practiceAccess([work]).free).toBe(false);
  const graduated = practiceAccess([...history.slice(0, -1), work, { ...first[0]!, passed: false }]);
  expect(graduated.available.every(Boolean)).toBe(true);
  expect(graduated.free).toBe(true);
  expect(graduated.returnUnit).toBeUndefined();
  expect(practiceAccess([]).free).toBe(false);
});

it("首通后重练不撤销下一章，未通过时 Blender 不能跳章", async () => {
  const { poll, action } = await classroom();
  await poll();
  const blocked = await poll(action("open", 4));
  expect(blocked.command).toBeNull();
  expect(blocked.practice?.message).toContain("走进画室");
  for (const unit of new Set(exercisePlans.map(plan => plan.unit))) {
    if (unit === "creation") continue;
    const rows = cards.filter(card => card.step.unit === unit).map(({ step }) =>
      ({ lessonId: step.lessonId, stepId: step.stepId, attemptId: step.lessonId, passed: true }));
    expect(clearedUnits(rows.slice(1)).has(unit)).toBe(false);
    expect(clearedUnits([...rows, { ...rows[0]!, passed: false }]).has(unit)).toBe(true);
  }
});

it("无效步骤、过期菜单和未选中的窗口不能打开工程", async () => {
  const { connect, poll, action } = await classroom();
  await poll();
  const stale = action("open", 0);
  const bad = await poll(action("open", 35));
  expect(bad.practice?.message).toContain("请选择");
  expect((await poll(stale)).command).toBeNull();
  await connect(QA_SESSION);
  expect(await poll(action("open", 0))).toMatchObject({ superseded: true, command: null, practice: undefined });
});
