import { afterEach, describe, expect, it, vi } from "vitest";
import { ensureSession, fetchLocalBlob, requestLocal } from "./blender-classroom-live";

type Reply = { status: number; body: unknown };

/** 按顺序回放响应；会话建立（POST /browser/session）单独计数。 */
function mockFetch(replies: Reply[]) {
  const calls: string[] = [];
  let sessionCount = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.endsWith("/browser/session")) {
        sessionCount += 1;
        return {
          ok: true,
          status: 200,
          headers: { get: () => "application/json" },
          json: async () => ({ protocolVersion: "0.2" }),
        };
      }
      const reply = replies.shift() ?? { status: 500, body: {} };
      return {
        ok: reply.status >= 200 && reply.status < 300,
        status: reply.status,
        headers: { get: () => "application/json" },
        json: async () => reply.body,
      };
    }),
  );
  return { calls, sessionCount: () => sessionCount };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("requestLocal · 会话失效自动重建（P0-42 遗留）", () => {
  it("刷新后 cookie 失效：401 时建一次会话并重试成功", async () => {
    const stub = mockFetch([
      { status: 401, body: { error: { code: "session_required", message: "本机会话已失效" } } },
      { status: 200, body: { homework: [] } },
    ]);
    await expect(requestLocal("/homework?lessonId=x")).resolves.toEqual({ homework: [] });
    expect(stub.sessionCount()).toBe(1);
    // 先请求一次失败，重建会话后重试一次。
    expect(stub.calls.filter((url) => !url.endsWith("/browser/session"))).toHaveLength(2);
  });

  it("重建后仍失效时给出可执行的提示，不再把原始报错抛给学生", async () => {
    mockFetch([
      { status: 401, body: { error: { code: "session_required" } } },
      { status: 401, body: { error: { code: "session_required" } } },
    ]);
    await expect(requestLocal("/status")).rejects.toThrow("刷新页面");
  });

  it("其它错误码照常抛出，不重建会话", async () => {
    const stub = mockFetch([
      { status: 404, body: { error: { code: "command_not_found", message: "没有这条指令。" } } },
    ]);
    await expect(requestLocal("/attempts/a/commands/b")).rejects.toThrow();
    expect(stub.sessionCount()).toBe(0);
  });

  it("没有错误正文的失败响应也会拒绝，并用中文提示下一步", async () => {
    mockFetch([{ status: 503, body: {} }]);
    await expect(requestLocal("/progress/reset", {})).rejects.toThrow("请重新检测");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    await expect(requestLocal("/status")).rejects.toThrow("请确认课堂已启动");
  });
});

describe("ensureSession", () => {
  it("POST /browser/session 成功返回 true", async () => {
    mockFetch([]);
    await expect(ensureSession()).resolves.toBe(true);
  });

  it("连接器不在时返回 false，不抛错", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("offline");
      }),
    );
    await expect(ensureSession()).resolves.toBe(false);
  });

  it("同时来的几次建会话只发一次", async () => {
    const stub = mockFetch([]);
    await Promise.all([ensureSession(), ensureSession()]);
    expect(stub.sessionCount()).toBe(1);
  });
});

describe("fetchLocalBlob · 刷新后图片 401", () => {
  it("第一次 401，重建会话后再取到图", async () => {
    let images = 0;
    let sessions = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/browser/session")) {
          sessions += 1;
          return { ok: true, status: 200, blob: async () => new Blob() };
        }
        images += 1;
        if (images === 1) return { ok: false, status: 401, blob: async () => new Blob() };
        return { ok: true, status: 200, blob: async () => new Blob(["png"]) };
      }),
    );
    const blob = await fetchLocalBlob("/local-blender/v1/homework/x/image.png");
    expect(sessions).toBe(1);
    expect(images).toBe(2);
    expect(blob.size).toBe(3);
  });

  it("重建后仍是 401，就当作画面没有取到", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).endsWith("/browser/session")) return { ok: true, status: 200 };
        return { ok: false, status: 401 };
      }),
    );
    await expect(fetchLocalBlob("/local-blender/v1/attempts/a/frames/b.png")).rejects.toThrow(
      "画面没有取到",
    );
  });
});
