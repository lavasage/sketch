import { expect, it, vi } from "vitest";
import { requestLocal } from "../blender-classroom-live";
import { guideForStep, publishActiveGuide } from "./active-guide";
import { practiceStyleGroup, styledStep } from "./practice-styles";
import { unifiedDoSteps } from "./unified-do-steps";

vi.mock("../blender-classroom-live", () => ({ requestLocal: vi.fn() }));

it("从当前步骤和风格变体同步完整的快捷键及示范图注", () => {
  const steps = unifiedDoSteps("composition");
  const step = steps[1]!;
  const style = practiceStyleGroup(step.lessonId)!.options.find(option => option.id === "open")!;
  const guide = guideForStep({ index: 1, title: "构图" }, styledStep(step, style), 1, steps.length, style.label);
  expect(guide).toMatchObject({
    unitTitle: "02 构图", stepNumber: 2, totalSteps: steps.length,
    styleLabel: "疏朗", demoCaption: "疏朗取景 · 42 mm",
    tips: [expect.stringContaining("小键盘 0"), expect.stringContaining("42 毫米")],
  });
});

it("串行同步，快速切步时跳过排队的旧步骤，失败后也能继续发送", async () => {
  const send = vi.mocked(requestLocal);
  let reject!: (error: Error) => void;
  send.mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }));
  send.mockResolvedValue({ accepted: true });
  const unit = { title: "透视", index: 2 };
  const steps = unifiedDoSteps("perspective");
  const guide = (index: number) => guideForStep(unit, steps[index]!, index, steps.length);
  const first = publishActiveGuide(guide(0), () => true);
  await Promise.resolve();
  let current = true;
  const obsolete = publishActiveGuide(guide(1), () => current);
  const latest = publishActiveGuide(guide(2), () => true);
  current = false;
  reject(new Error("network"));
  await expect(first).rejects.toThrow("network");
  await obsolete;
  await latest;
  expect(send.mock.calls).toEqual([
    ["/active-guide", guide(0)],
    ["/active-guide", guide(2)],
  ]);
});
