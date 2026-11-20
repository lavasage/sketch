import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  predictKey,
  readPredict,
  readReflect,
  recallLine,
  reflectKey,
  savePredictFirst,
  writeReflect,
} from "./journal";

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

describe("一句话 · 允许修改", () => {
  it("写入 sketch.reflect.<单元>，后写的覆盖前写的，勾选一并留下", () => {
    writeReflect("studio", { text: "第一句", selfCheck: [0] });
    const next = writeReflect("studio", { text: "第二句改过", selfCheck: [0, 2] });
    expect(window.localStorage.getItem(reflectKey("studio"))).toContain("第二句改过");
    expect(readReflect("studio")).toMatchObject({
      text: "第二句改过",
      selfCheck: [0, 2],
      at: next.at,
    });
  });

  it("超过 200 字时截断", () => {
    writeReflect("studio", { text: "画".repeat(240), selfCheck: [] });
    expect(readReflect("studio")?.text).toHaveLength(200);
  });
});

describe("对照回看预测", () => {
  it("把 {prediction} 换成首次预测的原文", () => {
    const line = recallLine("你当时猜：{prediction}。对照第 1、2 张。", {
      choice: 0,
      option: "球体挡住立方体的部分变多",
      at: "2026-11-20T00:00:00.000Z",
    });
    expect(line).toBe("你当时猜：球体挡住立方体的部分变多。对照第 1、2 张。");
  });

  it("还没预测时用固定的一句，不留空位", () => {
    expect(recallLine("你当时猜：{prediction}。", undefined)).toBe("这轮还没有记录预测");
  });

  it("清单没有 recall 时不显示", () => {
    expect(recallLine(undefined, undefined)).toBeUndefined();
  });
});
