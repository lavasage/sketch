import { afterEach, describe, expect, it, vi } from "vitest";
import { RECONNECT_KEY, resetProgress, subscribeToProgressReset } from "./reset-progress";

function memoryStorage(): Storage {
  const entries = new Map<string, string>();
  return {
    get length() {
      return entries.size;
    },
    clear: () => {
      entries.clear();
    },
    getItem: (key) => entries.get(key) ?? null,
    key: (index) => [...entries.keys()][index] ?? null,
    removeItem: (key) => {
      entries.delete(key);
    },
    setItem: (key, value) => {
      entries.set(key, value);
    },
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("学习进度重置跨标签页同步", () => {
  it("发起页保留失败现场，成功后恢复的旧标签页清除返回地址", async () => {
    const localStorage = memoryStorage();
    const source = Object.assign(new EventTarget(), {
      localStorage,
      sessionStorage: memoryStorage(),
    });
    const old = Object.assign(new EventTarget(), { localStorage, sessionStorage: memoryStorage() });
    localStorage.setItem("sketch.resume.page", "saved place");
    old.sessionStorage.setItem(RECONNECT_KEY, "#/unit/light/do");
    source.sessionStorage.setItem(RECONNECT_KEY, "#/unit/material/do");

    const restartOldPage = vi.fn();
    vi.stubGlobal("window", old);
    const stopOld = subscribeToProgressReset(restartOldPage);

    const restartSource = vi.fn();
    vi.stubGlobal("window", source);
    const stopSource = subscribeToProgressReset(restartSource);
    await resetProgress(async () => {
      throw new Error("offline");
    });
    source.dispatchEvent(new Event("focus"));
    expect(localStorage.getItem("sketch.resume.page")).toBe("saved place");
    expect(source.sessionStorage.getItem(RECONNECT_KEY)).toBe("#/unit/material/do");
    expect(restartSource).not.toHaveBeenCalled();

    await resetProgress(async () => ({ ok: true }));
    source.dispatchEvent(new Event("focus"));
    expect(localStorage.getItem("sketch.resume.page")).toBeNull();
    expect(source.sessionStorage.getItem(RECONNECT_KEY)).toBeNull();
    expect(restartSource).not.toHaveBeenCalled();

    vi.stubGlobal("window", old);
    old.dispatchEvent(new Event("pageshow"));
    old.dispatchEvent(new Event("focus"));
    expect(old.sessionStorage.getItem(RECONNECT_KEY)).toBeNull();
    expect(restartOldPage).toHaveBeenCalledTimes(1);
    stopOld();
    vi.stubGlobal("window", source);
    stopSource();
  });
});
