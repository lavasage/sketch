import { afterEach, describe, expect, it, vi } from "vitest";
import { units } from "./course-data";
import { learnPages } from "./unit-sequence";
import {
  placeFromHash,
  practiceHash,
  readReconnect,
  readResume,
  rememberReconnect,
  resumeHash,
  takeReconnect,
  writeResume,
} from "./resume-page";

afterEach(() => vi.unstubAllGlobals());

function storage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  };
}

describe("课程位置与旧书签", () => {
  // 逐页复核 a963c2b 的读、看内容，记录它们在新版讲义上的印刷页码。
  const bookmarks = [
    ["studio", [1, 1, 1, 2, 2], [3, 4]],
    ["composition", [1], [2, 1]],
    ["perspective", [1, 1, 1], [3, 2, 2, 4]],
    ["structure", [1, 1, 2], [3, 1]],
    ["light", [1, 1, 2], [3]],
    ["material", [1], [2, 3]],
    ["space", [1, 1], [3, 2]],
    ["creation", [1, 2], [3, 2]],
  ] as const;

  it.each(bookmarks)("%s 的每个旧地址、恢复记录与旧页内容对应", (unitId, read, look) => {
    const localStorage = storage();
    vi.stubGlobal("window", { localStorage, sessionStorage: storage() });
    for (const [step, destinations] of [
      ["read", read], ["look", look], ["learn", [...read, ...look]],
    ] as const) {
      for (const [index, sheet] of destinations.entries()) {
        const old = { unitId, step, page: index };
        const expected = { unitId, step: "learn", page: sheet - 1 } as const;
        const hash = `#/unit/${unitId}/${step}/${index}`;
        expect(placeFromHash(hash)).toEqual(expected);
        localStorage.setItem("sketch.resume.page", JSON.stringify(old));
        expect(readResume()).toEqual(expected);
        rememberReconnect(hash);
        expect(takeReconnect()).toBe(resumeHash(expected));
      }
      expect(placeFromHash(`#/unit/${unitId}/${step}/999`)?.page).toBe(destinations.at(-1)! - 1);
    }
  });

  it.each(units)("$id 的新页码可以往返，越界收回末页", (unit) => {
    const localStorage = storage();
    vi.stubGlobal("window", { localStorage, sessionStorage: storage() });
    const count = learnPages(unit).length;
    for (let page = 0; page < count; page++) {
      const place = { unitId: unit.id, step: "learn", page } as const;
      const hash = resumeHash(place);
      expect(hash).toBe(`#/unit/${unit.id}/learn${page ? `/sheet-${page + 1}` : ""}`);
      expect(placeFromHash(hash)).toEqual(place);
      writeResume(place);
      expect(readResume()).toEqual(place);
    }
    expect(placeFromHash(`#/unit/${unit.id}/learn/sheet-999`)?.page).toBe(count - 1);
    for (const step of ["do", "compare", "practice"]) {
      expect(placeFromHash(`#/unit/${unit.id}/${step}/99`)).toEqual({ unitId: unit.id, step: "practice", page: 0 });
    }
    expect(placeFromHash(`#/unit/${unit.id}/gain/1`)).toEqual({ unitId: unit.id, step: "gain", page: 0 });
  });

  it("练步索引独立于页码，刷新和一次性重连均指向同一操作卡", () => {
    const localStorage = storage();
    vi.stubGlobal("window", { localStorage, sessionStorage: storage() });
    const link = practiceHash("perspective", 3);
    const place = { unitId: "perspective", step: "practice", page: 0, practiceStep: 3 } as const;
    expect(placeFromHash(link)).toEqual(place);
    writeResume(place);
    expect(resumeHash(readResume()!)).toBe(link);
    rememberReconnect(link);
    expect(readReconnect()).toBe(link);
    expect(takeReconnect()).toBe(link);
    expect(readReconnect()).toBeUndefined();
    expect(placeFromHash(practiceHash("perspective", 500))).toEqual({
      unitId: "perspective", step: "practice", page: 0,
    });
  });

  it("单元入口与无效环节回到学的首页，未知单元交回首页路由", () => {
    expect(placeFromHash("#/unit/light")).toEqual({ unitId: "light", step: "learn", page: 0 });
    expect(placeFromHash("#/unit/light/missing/2")).toEqual(placeFromHash("#/unit/light"));
    expect(placeFromHash("#/unit/unknown/do")).toBeUndefined();
    expect(placeFromHash("#/portfolio")).toBeUndefined();
  });

  it("读旧本机记录、恢复断线地址和写新记录共用正确的学页位置", () => {
    const localStorage = storage();
    const sessionStorage = storage();
    vi.stubGlobal("window", { localStorage, sessionStorage });
    const old = { unitId: "perspective", step: "look", page: 2 };
    localStorage.setItem("sketch.resume.page", JSON.stringify(old));
    const canonical = { unitId: "perspective", step: "learn", page: 1 } as const;
    expect(readResume()).toEqual(canonical);
    writeResume(canonical);
    expect(readResume()).toEqual(canonical);

    sessionStorage.setItem("sketch.reconnect", "#/unit/perspective/look/2");
    expect(takeReconnect()).toBe(resumeHash(canonical));
    expect(takeReconnect()).toBeUndefined();
    rememberReconnect("#/unit/perspective/look/2");
    expect(JSON.parse(sessionStorage.getItem("sketch.reconnect")!).hash).toBe(
      resumeHash(canonical),
    );
    expect(takeReconnect()).toBe(resumeHash(canonical));

    localStorage.setItem("sketch.resume.page", JSON.stringify({ ...old, step: "invalid" }));
    expect(readResume()).toBeUndefined();
  });
});
