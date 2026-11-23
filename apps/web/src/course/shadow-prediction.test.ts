import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  markShadowResultRevealed,
  readShadowPrediction,
  saveShadowPrediction,
  shadowCompareLine,
  shadowPredictionSentence,
} from "./shadow-prediction";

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

describe("光影影子方向预测", () => {
  it("第一次选择在刷新后还在，后来的点击不覆盖", () => {
    expect(saveShadowPrediction("back")).toBe("back");
    expect(saveShadowPrediction("front")).toBe("back");
    expect(readShadowPrediction()).toBe("back");
  });

  it("没过关时对照页只回显猜测，过关后换成同一句结果", () => {
    saveShadowPrediction("front");
    expect(shadowCompareLine(false)).toBe("你当时猜：往画面前方。");
    markShadowResultRevealed();
    expect(shadowCompareLine(false)).toBe(shadowPredictionSentence("front"));
  });
});
