import { expect, it } from "vitest";
import { CLASSROOM_ADDON_VERSION, PROTOCOL_VERSION } from "./protocol.ts";
import { DESKTOP_SESSION, QA_SESSION, attachBody, blankDocument, harness, windowClient } from "./connector.test-helpers.ts";

const api = "/local-blender/v1";
const guide = {
  unitTitle: "03 透视", stepNumber: 2, totalSteps: 4, title: "转到两点透视",
  brief: "观察转角两侧。", tips: ["点选建筑方盒，按 R、Z，输入 45。", "沿两侧的窗带观察。"],
  demoCaption: "两组边分向左右",
};

it("只向选定窗口发送变更的本步指导，换窗与重置时正确清空", async () => {
  const test = await harness();
  const write = (body: unknown) => test.browser.call("POST", api + "/active-guide", body);
  expect((await write(guide)).status).toBe(401);
  await test.browser.bootstrap();
  expect((await write({ ...guide, stepNumber: 5 })).status).toBe(400);
  expect((await write({ ...guide, tips: ["x".repeat(361)] })).status).toBe(400);
  expect((await write(guide)).status).toBe(200);

  async function attach(session: string) {
    const client = windowClient(test, session, CLASSROOM_ADDON_VERSION);
    const result = await client.call("POST", api + "/extension/attach",
      attachBody(test, session, blankDocument, { addonVersion: CLASSROOM_ADDON_VERSION, confirm: true }));
    expect(result.status).toBe(200);
    client.bearer = String(result.body.accessToken);
    return (revision?: unknown) => client.call("POST", api + "/extension/poll", {
      protocolVersion: PROTOCOL_VERSION, instanceId: test.instanceId,
      document: blankDocument, activeGuideRevision: revision,
    });
  }

  const poll = await attach(DESKTOP_SESSION);
  expect((await poll()).body).not.toHaveProperty("activeGuide");
  const first = (await poll("0")).body;
  expect(first).toMatchObject({ command: null, activeGuide: guide, activeGuideRevision: expect.any(String) });
  await write({ ...guide, title: " 转到两点透视 " });
  expect((await poll(first.activeGuideRevision)).body).not.toHaveProperty("activeGuide");
  const styled = { ...guide, styleLabel: "疏朗" };
  await write(styled);
  const changed = (await poll(first.activeGuideRevision)).body;
  expect(changed.activeGuide).toEqual(styled);
  expect(changed.activeGuideRevision).not.toBe(first.activeGuideRevision);

  const newWindow = await attach(QA_SESSION);
  expect((await poll(changed.activeGuideRevision)).body).toMatchObject({
    superseded: true, activeGuide: null, activeGuideRevision: "0",
  });
  expect((await newWindow("0")).body).toMatchObject({ activeGuide: styled });
  expect((await test.browser.call("POST", api + "/progress/reset", {})).status).toBe(200);
  expect((await newWindow(changed.activeGuideRevision)).body).toMatchObject({ activeGuide: null, activeGuideRevision: "0" });
});
