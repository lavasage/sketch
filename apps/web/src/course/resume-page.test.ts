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
  it.each(units)("$id 的旧环节按内容映射，越界页码收回本环节", (unit) => {
    const readings = unit.steps.learn.readings.length;
    const total = learnPages(unit).length;
    const open = (path: string) => placeFromHash(`#/unit/${unit.id}${path}`);
    for (let page = 0; page < readings; page++) {
      expect(open(`/read/${page}`)).toEqual({ unitId: unit.id, step: "learn", page });
    }
    for (let page = readings; page < total; page++) {
      expect(open(`/look/${page - readings}`)).toEqual({ unitId: unit.id, step: "learn", page });
    }
    expect(open("/read/999")).toEqual(open(`/learn/${readings - 1}`));
    expect(open("/look/999")).toEqual(open(`/learn/${total - 1}`));
    for (const step of ["do", "compare", "practice"]) {
      expect(open(`/${step}/99`)).toEqual({ unitId: unit.id, step: "practice", page: 0 });
    }
    expect(open("/gain/1")).toEqual({ unitId: unit.id, step: "gain", page: 0 });
    expect(resumeHash(open("/learn/0")!)).toBe(`#/unit/${unit.id}/learn`);
    expect(resumeHash(open("/look")!)).toBe(`#/unit/${unit.id}/learn/${readings}`);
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
    const canonical = { unitId: "perspective", step: "learn", page: 5 } as const;
    expect(readResume()).toEqual(canonical);
    writeResume(canonical);
    expect(JSON.parse(localStorage.getItem("sketch.resume.page")!)).toEqual(canonical);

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
