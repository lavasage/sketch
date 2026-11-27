import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { predictKey, readPredict, savePredictFirst } from "./journal";

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
    clear: () => data.clear(),
  };
}

beforeEach(() => {
  vi.stubGlobal("window", { localStorage: memoryStorage() });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("预测 · 只记首次选择", () => {
  it("写入 sketch.predict.<单元>，刷新后还能读回选项原文", () => {
    const saved = savePredictFirst("studio", 0, "球体挡住立方体的部分变多");
    expect(window.localStorage.getItem(predictKey("studio"))).toContain("球体挡住立方体的部分变多");
    expect(readPredict("studio")).toEqual(saved);
    expect(saved.choice).toBe(0);
  });

  it("第二次选择不覆盖第一次", () => {
    savePredictFirst("studio", 0, "变多");
    const again = savePredictFirst("studio", 2, "没有明显变化");
    expect(again.option).toBe("变多");
    expect(readPredict("studio")?.choice).toBe(0);
  });

  it("不同单元互不覆盖", () => {
    savePredictFirst("studio", 1, "画室");
    savePredictFirst("composition", 0, "构图");
    expect(readPredict("studio")?.option).toBe("画室");
    expect(readPredict("composition")?.option).toBe("构图");
  });
});
