import { expect, it, vi } from "vitest";
import { requestLocal } from "../blender-classroom-live";
import { guideForStep, publishActiveGuide } from "./active-guide";
import { practiceStyleGroup, styledStep } from "./practice-styles";
import { unifiedDoSteps } from "./unified-do-steps";

vi.mock("../blender-classroom-live", () => ({ requestLocal: vi.fn() }));

it("构图先用快捷键摆立方体，再用移动工具摆球", () => {
  const steps = unifiedDoSteps("composition");
  const { tips } = guideForStep({ index: 1, title: "构图" }, steps[0]!, 0, steps.length);
  expect(tips[0]).toMatch(/立方体.*按 G/);
  expect(tips[1]).toMatch(/经纬球.*四向箭头.*移动.*红、绿箭头/);
  expect(tips[2]).toMatch(/蓝箭头.*贴台/);
});

it("做书小窗写明虚线摆放、选边视角和倒角顺序", () => {
  const steps = unifiedDoSteps("structure");
  const { tips } = guideForStep({ index: 3, title: "结构" }, steps[2]!, 2, steps.length);
  const text = tips.join(" ");
  expect(text).toMatch(/S、Y.*S、Z.*虚线.*贴台/);
  expect(text).not.toMatch(/填|0\.006/);
  expect(text).toMatch(/Ctrl \+ A.*缩放.*Tab.*主键盘数字 2.*Alt \+ A.*书顶面左边那条最长棱.*亮橙色.*Ctrl \+ B.*窄斜面.*确认.*Tab.*检查/);
});

it("随行小窗沿用 Blender 4.5 中文材质层级及当前衬纸", () => {
  const tips = unifiedDoSteps("material").map((step, index) =>
    guideForStep({ index: 5, title: "材质" }, step, index, 5).tips.join(" "));
  for (const text of tips) expect(text).toContain("表(曲)面");
  for (const text of tips.slice(3)) expect(text).toMatch(/向下滚动.*高光.*透射.*小三角.*权重/);
  expect(tips[3]).toMatch(/玻璃杯.*权重.*调到 1/);
  expect(tips.join(" ")).not.toMatch(/斜条纹|红色棋盘球/);
});

it("从网页打开标注练习时，视口小窗也能独立指引操作", () => {
  for (const unit of ["light", "space"] as const) {
    const step = unifiedDoSteps(unit).find(item => item.annotate)!;
    const tips = guideForStep({ index: 0, title: unit }, step, 0, 1).tips.join(" ");
    expect(tips).toMatch(/开始标注.*在图上标记.*退格键.*回车键检查/);
    expect(tips).not.toContain("回网页");
  }
});

it("空间小窗指向前后虚线框、横移和斜上方视角", () => {
  const steps = unifiedDoSteps("space");
  const text = guideForStep({ index: 6, title: "空间" }, steps[0]!, 0, steps.length).tips.join(" ");
  expect(text).toMatch(/G → Y.*书拉向台前.*花瓶推向台后.*陶罐留在中间/);
  expect(text).toMatch(/G、X.*鼠标中键.*小键盘 0/);
  expect(text).not.toMatch(/位置 Y|填为|0\.22/);
});

it("透视四步依次复位、转角、俯拍和切换正交", () => {
  const steps = unifiedDoSteps("perspective");
  const guide = (i: number) => guideForStep({ index: 2, title: "透视" }, steps[i]!, i, steps.length).tips.join(" ");
  expect(guide(0)).toMatch(/建筑方盒.*Alt \+ R.*正面朝向相机/);
  expect(guide(1)).toMatch(/建筑方盒.*R.*Z.*墙角/);
  expect(guide(2)).toMatch(/用户透视.*鼠标中键.*屋顶.*竖线.*消失点/);
  expect(guide(3)).toMatch(/用户透视.*小键盘 5.*用户正交/);
});

it("从当前步骤和风格变体同步完整的快捷键及示范图注", () => {
  const steps = unifiedDoSteps("composition");
  const step = steps[1]!;
  const style = practiceStyleGroup(step.lessonId)!.options.find(option => option.id === "open")!;
  const guide = guideForStep({ index: 1, title: "构图" }, styledStep(step, style), 1, steps.length, style.label);
  expect(guide).toMatchObject({
    unitTitle: "02 构图", stepNumber: 2, totalSteps: steps.length,
    styleLabel: "疏朗", demoCaption: "疏朗取景 · 42 mm",
    tips: [expect.stringContaining("小键盘 0"), expect.stringContaining("约占画面一成")],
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
