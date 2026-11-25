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
    if (url.includes("/frames")) return { frames: [] };
    if (url.endsWith("/capabilities")) return { capabilities: [] };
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
    expect(completedUnitIds(new Set(["studio-01-walk-around"]))).toContain("studio");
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

  it("明暗：未开放的第二、三关不计入，只过第一关即完成", () => {
    expect(completedUnitIds(new Set(["light-01-shadow-tile"]))).toContain("light");
  });
});

describe("loadProgress · 关卡过关与单元完成（开放名单口径）", () => {
  it("连接器离线时全部为空、不误判完成", async () => {
    mockFetch((url) => {
      if (url.endsWith("/status")) return statusResponse(null);
      return {};
    });
    const result = await loadProgress();
    expect(result.completedUnits).toEqual([]);
    expect(result.passedLessons).toEqual([]);
    expect(result.stageIndex).toBe(-1);
  });

  it("走进画室的作业过关 → 单元完成", async () => {
    mockFetch(connectorWith(["studio-01-walk-around"]));
    const result = await loadProgress();
    expect(result.passedLessons).toEqual(["studio-01-walk-around"]);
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

  it("明暗只过开放的第一关即完成，未开放的第二关不影响", async () => {
    mockFetch(connectorWith(["light-01-shadow-tile"]));
    const result = await loadProgress();
    expect(result.passedLessons).toEqual(["light-01-shadow-tile"]);
    expect(result.completedUnits).toContain("light");
  });

  it("未开放的关卡即使有 passed 作业也不计入过关", async () => {
    mockFetch(connectorWith(["light-02-rembrandt-key"]));
    const result = await loadProgress();
    expect(result.passedLessons).toEqual([]);
    expect(result.completedUnits).not.toContain("light");
  });

  it("指定关卡查进度时按 lessonId 过滤画面，绝不把其它关卡的回传图串进来", async () => {
    mockFetch((url) => {
      if (url.includes("/browser/session")) return { protocolVersion: "0.2" };
      if (url.includes("/status?lessonId=structure-01-lamp-frame")) {
        return { attempt: { attemptId: "att-light", lessonId: "light-01-shadow-tile" } };
      }
      if (url.includes("/attempts/att-light/frames")) {
        return {
          frames: [
            {
              frameId: "frame-light-1",
              lessonId: "light-01-shadow-tile",
              commandId: "cmd-light-1",
              url: "/local-blender/v1/attempts/att-light/frames/cmd-light-1.png",
              frameUrl: "/local-blender/v1/attempts/att-light/frames/cmd-light-1.png?image=frame",
            },
          ],
        };
      }
      if (url.includes("/capabilities")) return { capabilities: [] };
      if (url.includes("/homework")) return { homework: [] };
      if (url.includes("/submissions")) return { submissions: [] };
      return {};
    });
    const result = await loadProgress("structure-01-lamp-frame");
    expect(result.frames).toEqual([]);
    expect(result.attemptId).toBeUndefined();
  });

  it("共用同一作业文件时按 lessonId 与独立 frameId 隔离各关回传图", async () => {
    mockFetch((url) => {
      if (url.includes("/browser/session")) return { protocolVersion: "0.2" };
      if (url.includes("/status?lessonId=composition-02-where")) {
        return { attempt: { attemptId: "att-comp", lessonId: "composition-02-where" } };
      }
      if (url.includes("/attempts/att-comp/frames?lessonId=composition-02-where")) {
        return {
          frames: [
            {
              frameId: "frame-comp-01",
              lessonId: "composition-01-how-big",
              commandId: "cmd-1",
              url: "/local-blender/v1/attempts/att-comp/frames/cmd-1.png",
            },
            {
              frameId: "frame-comp-02",
              lessonId: "composition-02-where",
              commandId: "cmd-2",
              url: "/local-blender/v1/attempts/att-comp/frames/cmd-2.png",
            },
          ],
        };
      }
      if (url.includes("/capabilities")) return { capabilities: [] };
      if (url.includes("/homework")) return { homework: [] };
      if (url.includes("/submissions")) return { submissions: [] };
      return {};
    });
    const result = await loadProgress("composition-02-where");
    expect(result.frames).toHaveLength(1);
    expect(result.frames[0]?.frameId).toBe("frame-comp-02");
    expect(result.frames[0]?.lessonId).toBe("composition-02-where");
  });
});
