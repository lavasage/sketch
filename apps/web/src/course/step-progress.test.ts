import { beforeEach, describe, expect, it } from "vitest";
import {
  emptyStepProgress,
  firstOpenStep,
  goToStep,
  markStep,
  passedCount,
  readStepProgress,
  rememberStepHomework,
  stepHomeworkTitles,
  stepUnlocked,
  writeStepProgress,
} from "./step-progress";

const ids = ["add-cube", "size-cube", "add-sphere"];
const at = "2026-11-23T02:00:00.000Z";

/** node 环境没有 window：给模块一个最小的 localStorage，就能直接测刷新恢复与坏缓存。 */
const store = new Map<string, string>();
const fakeWindow = {
  localStorage: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
  },
};

describe("P0-51 B 步骤卡进度", () => {
  beforeEach(() => {
    store.clear();
    (globalThis as unknown as { window: unknown }).window = fakeWindow;
  });

  it("新关卡从第 1 步开始，后面锁着", () => {
    expect(stepUnlocked(emptyStepProgress, ids, 0)).toBe(true);
    expect(stepUnlocked(emptyStepProgress, ids, 1)).toBe(false);
    expect(firstOpenStep(emptyStepProgress, ids)).toBe(0);
    expect(passedCount(emptyStepProgress, ids)).toBe(0);
  });

  it("过了一步才解锁下一步", () => {
    const one = markStep(emptyStepProgress, "add-cube", { passed: true, commandId: "c1", at });
    expect(stepUnlocked(one, ids, 1)).toBe(true);
    expect(stepUnlocked(one, ids, 2)).toBe(false);
    expect(firstOpenStep(one, ids)).toBe(1);
  });

  it("没过的一步不会解锁后面", () => {
    const failed = markStep(emptyStepProgress, "add-cube", {
      passed: false,
      commandId: "c1",
      at,
    });
    expect(stepUnlocked(failed, ids, 1)).toBe(false);
    expect(firstOpenStep(failed, ids)).toBe(0);
  });

  it("全部通过后停在最后一步，便于回看", () => {
    let progress = emptyStepProgress;
    for (const id of ids) progress = markStep(progress, id, { passed: true, commandId: id, at });
    expect(firstOpenStep(progress, ids)).toBe(ids.length - 1);
    expect(passedCount(progress, ids)).toBe(3);
  });

  it("同一步重查只更新，不堆记录", () => {
    const once = markStep(emptyStepProgress, "add-cube", { passed: false, commandId: "c1", at });
    const again = markStep(once, "add-cube", { passed: true, commandId: "c2", at });
    expect(Object.keys(again.checks)).toEqual(["add-cube"]);
    expect(again.checks["add-cube"]?.commandId).toBe("c2");
  });

  it("刷新后读回当前步与已完成步骤", () => {
    let progress = markStep(emptyStepProgress, "add-cube", { passed: true, commandId: "c1", at });
    progress = goToStep(progress, ids, 1);
    writeStepProgress("composition-00-place", progress);
    const restored = readStepProgress("composition-00-place", ids);
    expect(restored.current).toBe(1);
    expect(restored.checks["add-cube"]?.passed).toBe(true);
  });

  it("缓存坏了按新关卡处理，不抛错", () => {
    store.set("sketch.steps.level-x", "{坏的");
    expect(readStepProgress("level-x", ids)).toEqual({ current: 0, checks: {} });
  });

  it("步骤改配置后丢掉对不上的旧记录，并把当前步收回已解锁范围", () => {
    store.set(
      "sketch.steps.level-x",
      JSON.stringify({
        current: 2,
        checks: {
          "old-step": { passed: true, commandId: "c0", at },
          "add-cube": { passed: false, commandId: "c1", at },
        },
      }),
    );
    const restored = readStepProgress("level-x", ids);
    expect(restored.checks["old-step"]).toBeUndefined();
    // 第 1 步没过，不能停在第 3 步。
    expect(restored.current).toBe(0);
  });

  it("不能跳到锁着的步骤", () => {
    expect(goToStep(emptyStepProgress, ids, 2)).toBe(emptyStepProgress);
    expect(goToStep(emptyStepProgress, ids, 9)).toBe(emptyStepProgress);
  });

  it("记住每条作业是哪一步查的，重查覆盖同一条", () => {
    rememberStepHomework("composition-00-place", "c1", "第 1 步 · 添加一个立方体");
    rememberStepHomework("composition-00-place", "c1", "第 1 步 · 添加一个立方体（重查）");
    rememberStepHomework("composition-00-place", "c2", "第 2 步 · 改尺寸");
    expect(stepHomeworkTitles("composition-00-place")).toEqual({
      c1: "第 1 步 · 添加一个立方体（重查）",
      c2: "第 2 步 · 改尺寸",
    });
  });

  it("步骤作业说明最多留 20 条，旧缓存坏了按空处理", () => {
    for (let index = 0; index < 25; index += 1) {
      rememberStepHomework("level-y", `c${index}`, `第 ${index} 步`);
    }
    expect(Object.keys(stepHomeworkTitles("level-y"))).toHaveLength(20);
    expect(stepHomeworkTitles("level-y")["c0"]).toBeUndefined();
    store.set("sketch.stepHomework.level-y", "{坏的");
    expect(stepHomeworkTitles("level-y")).toEqual({});
  });
});
