import { afterEach, describe, expect, it, vi } from "vitest";
import { loadProgress } from "./progress";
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

describe("loadProgress · 关卡过关与单元完成分开", () => {
  const attempts = { attemptId: "att-1" };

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

  it("只过第一关：关卡记为过关，但明暗单元不算完成、画纸不推进", async () => {
    mockFetch((url) => {
      if (url.endsWith("/status")) return statusResponse(attempts.attemptId);
      if (url.includes("/frames")) return { frames: [] };
      if (url.endsWith("/capabilities")) return { capabilities: [] };
      if (url.includes("/submissions")) {
        const lesson = new URL(url, "http://local").searchParams.get("lessonId");
        return { submissions: lesson === "light-01-shadow-tile" ? [{}] : [] };
      }
      return {};
    });
    const result = await loadProgress();
    expect(result.passedLessons).toEqual(["light-01-shadow-tile"]);
    expect(result.completedUnits).toEqual([]);
    expect(result.stageIndex).toBe(-1);
  });

  it("明暗单元有三关清单，但仅第一关接入：过了第一关也不算单元完成", async () => {
    mockFetch((url) => {
      if (url.endsWith("/status")) return statusResponse(attempts.attemptId);
      if (url.includes("/frames")) return { frames: [] };
      if (url.endsWith("/capabilities")) return { capabilities: [] };
      if (url.includes("/submissions")) return { submissions: [{}] };
      return {};
    });
    const result = await loadProgress();
    expect(result.passedLessons).toEqual(["light-01-shadow-tile"]);
    expect(result.completedUnits).not.toContain("light");
    expect(result.stageIndex).toBe(-1);
  });
});
