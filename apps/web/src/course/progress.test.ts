import { afterEach, describe, expect, it, vi } from "vitest";
import { completedUnitIds, loadProgress } from "./progress";
import { submitOutcome } from "../blender-classroom-live";

type Route = (url: string, init?: RequestInit) => unknown;

function mockFetch(route: Route) {
  const json = (body: unknown) => ({
    ok: true,
    status: 200,
    headers: { get: () => "application/json" },
    json: async () => body,
  });
  const stub = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const result = route(url, init);
    return json(result);
  });
  vi.stubGlobal("fetch", stub);
  return stub;
}

function statusResponse(attemptId: string | null) {
  return { attempt: attemptId ? { attemptId } : null };
}

function lessonOf(url: string) {
  return new URL(url, "http://local").searchParams.get("lessonId");
}

/** 连接器模拟：只有给出的关卡有一份 passed 的作业，或明暗第一关有过关提交。 */
function connectorWith(passedLessons: string[]): Route {
  return (url) => {
    if (url.endsWith("/status")) return statusResponse("att-1");
    if (url.endsWith("/capabilities?include=progress")) return { capabilities: [] };
    if (url.includes("/homework?lessonId=")) {
      const lesson = lessonOf(url);
      const passed = lesson !== null && passedLessons.includes(lesson);
      return {
        lessonId: lesson,
        homework: passed
          ? [{ homeworkId: `h-${lesson}`, lessonId: lesson, score: 1, passed: true }]
          : [],
      };
    }
    if (url.includes("/submissions")) {
      const lesson = lessonOf(url);
      return { submissions: lesson && passedLessons.includes(lesson) ? [{}] : [] };
    }
    return {};
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("submitOutcome · 评分回填", () => {
  it("按 v0.2 契约 POST achieved 与 score", async () => {
    const stub = mockFetch(() => ({ outcome: { achieved: true, score: 2 } }));
    await submitOutcome("att-1", { achieved: true, score: 2 });
    const [url, init] = stub.mock.calls[0]!;
    expect(String(url)).toBe("/local-blender/v1/attempts/att-1/outcome");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({ achieved: true, score: 2 });
  });
});

describe("completedUnitIds · 单元完成只看已开放的关卡", () => {
  it("没有任何过关时不算完成", () => {
    expect(completedUnitIds(new Set())).toEqual([]);
  });

  it("走进画室：第一关过关即完成", () => {
    expect(completedUnitIds(new Set(["studio-02-identify"]))).toContain("studio");
  });

  it("构图：三关都过才完成，摆静物也算", () => {
    expect(
      completedUnitIds(new Set(["composition-01-how-big", "composition-02-where"])),
    ).not.toContain("composition");
    expect(
      completedUnitIds(
        new Set(["composition-00-place", "composition-01-how-big", "composition-02-where"]),
      ),
    ).toContain("composition");
  });

  it("明暗第一关只计入部分进度", () => {
    expect(completedUnitIds(new Set(["light-01-shadow-tile"]))).not.toContain("light");
  });
});

describe("loadProgress · 关卡过关与单元完成（开放名单口径）", () => {
  it("连接器离线时全部为空、不误判完成", async () => {
    mockFetch(() => {
      throw new TypeError("offline");
    });
    const result = await loadProgress();
    expect(result.unavailable).toBe(true);
    expect(result.completedUnits).toEqual([]);
    expect(result.passedLessons).toEqual([]);
    expect(result.stageIndex).toBe(-1);
  });

  it("走进画室的作业过关 → 单元完成", async () => {
    mockFetch(connectorWith(["studio-02-identify"]));
    const result = await loadProgress();
    expect(result.passedLessons).toEqual(["studio-02-identify"]);
    expect(result.completedUnits).toContain("studio");
  });

  it("构图只过第一关：关卡记为过关，但单元未完成", async () => {
    mockFetch(connectorWith(["composition-01-how-big"]));
    const result = await loadProgress();
    expect(result.passedLessons).toEqual(["composition-01-how-big"]);
    expect(result.completedUnits).not.toContain("composition");
  });

  it("构图三关都过 → 单元完成", async () => {
    mockFetch(
      connectorWith(["composition-00-place", "composition-01-how-big", "composition-02-where"]),
    );
    const result = await loadProgress();
    expect(result.completedUnits).toContain("composition");
  });

  it("明暗旧档保留首关，后续四关仍可继续", async () => {
    const formal = connectorWith([]);
    mockFetch((url) =>
      url.includes("/submissions?lessonId=light-01-shadow-tile")
        ? { submissions: [{ passed: true }] }
        : formal(url),
    );
    const result = await loadProgress();
    expect(result.passedLessons).toEqual(["light-01-shadow-tile"]);
    expect(result.completedUnits).not.toContain("light");
  });

  it("旧档首关仅有提交时，其余四关的归档照常完成整个光影单元", async () => {
    const fresh = connectorWith([
      "light-04-three-planes",
      "light-04-kinds",
      "light-06-real-source",
      "light-07-contrast",
    ]);
    mockFetch((url) =>
      url.includes("/submissions?lessonId=light-01-shadow-tile")
        ? { submissions: [{ passed: true }] }
        : fresh(url),
    );
    expect((await loadProgress()).completedUnits).toContain("light");
  });

  it("未开放的关卡即使有 passed 作业也不计入过关", async () => {
    mockFetch(connectorWith(["light-02-rembrandt-key"]));
    const result = await loadProgress();
    expect(result.passedLessons).toEqual([]);
    expect(result.completedUnits).not.toContain("light");
  });

  it("仅工具账本不可读时保留已通过的正式作业", async () => {
    const homework = connectorWith(["studio-02-identify"]);
    mockFetch((url) => {
      if (url.endsWith("/capabilities?include=progress")) throw new Error("unavailable");
      return homework(url);
    });
    const progress = await loadProgress();
    expect(progress.completedUnits).toContain("studio");
    expect(progress.unavailable).toBeFalsy();
    expect(progress.ledger).toBeUndefined();
  });

  it("批量进度只单查结业作品，缺少成品时不计结业", async () => {
    const stub = mockFetch((url) => url.endsWith("/capabilities?include=progress")
      ? { capabilities: [], passedSteps: [
          { lessonId: "studio-02-identify", attemptId: "a" },
          { lessonId: "creation-01", attemptId: "b", stepId: "submit" },
        ] }
      : connectorWith([])(url));
    expect((await loadProgress()).passedLessons).toEqual(["studio-02-identify"]);
    expect(stub.mock.calls.filter(([url]) => String(url).includes("/homework?"))).toHaveLength(1);
  });

  it("读取全课进度时不拉取当前打开的实练画面", async () => {
    const request = mockFetch(connectorWith(["studio-02-identify"]));
    expect((await loadProgress()).completedUnits).toContain("studio");
    expect(
      request.mock.calls.map(([url]) => String(url)).filter((url) => url.includes("/attempts/")),
    ).toEqual([]);
  });
});
