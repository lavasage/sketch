import { afterEach, describe, expect, it, vi } from "vitest";
import { clearSessionToken, ensureSession, fetchLocalBlob, requestLocal, rescanBlender } from "./blender-classroom-live";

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
  clearSessionToken();
  vi.unstubAllGlobals();
});

function mockOnlineConnector(pageUrl = "https://classroom.example/") {
  const location = new URL(pageUrl);
  vi.stubGlobal("window", { location });
  const fetchMock = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", fetchMock);
  return { location, fetchMock };
}

describe("远端连接器会话", () => {
  it("助手不可达时并发探测只发一次会话请求，不继续发业务请求", async () => {
    const { fetchMock } = mockOnlineConnector();
    fetchMock.mockRejectedValue(new TypeError("offline"));
    const results = await Promise.allSettled([requestLocal("/status"), requestLocal("/capabilities")]);
    expect(results.map((item) => item.status)).toEqual(["rejected", "rejected"]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("先建会话再带 Bearer 重扫，后续 GET 复用同一令牌", async () => {
    const { fetchMock } = mockOnlineConnector();
    const status = { protocolVersion: "0.2", blender: { state: "ready" }, extension: { state: "offline" } };
    fetchMock
      .mockResolvedValueOnce(Response.json({ sessionToken: "session-1" }))
      .mockResolvedValueOnce(Response.json(status))
      .mockResolvedValueOnce(Response.json(status));

    await expect(rescanBlender()).resolves.toEqual(status);
    await expect(requestLocal("/status")).resolves.toEqual(status);

    const root = "http://127.0.0.1:47821/local-blender/v1";
    expect(fetchMock).toHaveBeenNthCalledWith(1, `${root}/browser/session`, expect.objectContaining({
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
    }));
    expect(fetchMock).toHaveBeenNthCalledWith(2, `${root}/blender/rescan`, expect.objectContaining({
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer session-1" },
      body: "{}",
      credentials: "include",
    }));
    expect(fetchMock).toHaveBeenNthCalledWith(3, `${root}/status`, expect.objectContaining({
      headers: { Authorization: "Bearer session-1" },
    }));
  });

  it("401 即使没有 JSON 也会更换令牌并重试一次", async () => {
    const { fetchMock } = mockOnlineConnector();
    fetchMock
      .mockResolvedValueOnce(Response.json({ sessionToken: "expired" }))
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(Response.json({ sessionToken: "renewed" }))
      .mockResolvedValueOnce(Response.json({}));

    await expect(requestLocal("/status")).resolves.toEqual({});
    expect(fetchMock.mock.calls.map(([, options]) => new Headers(options?.headers).get("Authorization")))
      .toEqual([null, "Bearer expired", null, "Bearer renewed"]);
  });

  it("连接器地址变更或显式清除后重新建立会话", async () => {
    const { fetchMock, location } = mockOnlineConnector();
    const stored = new Map<string, string>();
    Object.assign(window, {
      localStorage: { getItem: stored.get.bind(stored), setItem: stored.set.bind(stored) },
    });
    fetchMock
      .mockResolvedValueOnce(Response.json({ sessionToken: "old-origin" }))
      .mockResolvedValueOnce(Response.json({ sessionToken: "new-origin" }))
      .mockResolvedValueOnce(Response.json({}))
      .mockResolvedValueOnce(Response.json({ sessionToken: "cleared" }))
      .mockResolvedValueOnce(Response.json({}));

    await ensureSession();
    location.search = "?connector=http://localhost:5195";
    await requestLocal("/status");
    clearSessionToken();
    await requestLocal("/status");

    const root = "http://localhost:5195/local-blender/v1";
    expect(fetchMock).toHaveBeenNthCalledWith(2, `${root}/browser/session`, expect.objectContaining({
      headers: { "Content-Type": "application/json" },
    }));
    expect(fetchMock).toHaveBeenNthCalledWith(3, `${root}/status`, expect.objectContaining({
      headers: { Authorization: "Bearer new-origin" },
    }));
    expect(fetchMock).toHaveBeenNthCalledWith(5, `${root}/status`, expect.objectContaining({
      headers: { Authorization: "Bearer cleared" },
    }));
  });

  it("图片读取仅对连接器请求附带令牌", async () => {
    const { fetchMock } = mockOnlineConnector();
    const path = "/local-blender/v1/homework/x/image.png";
    fetchMock
      .mockResolvedValueOnce(Response.json({ sessionToken: "image-session" }))
      .mockResolvedValueOnce(new Response("png"))
      .mockResolvedValueOnce(new Response("external"));

    await expect(fetchLocalBlob(path)).resolves.toBeInstanceOf(Blob);
    await expect(fetchLocalBlob(`https://example.com${path}`)).resolves.toBeInstanceOf(Blob);
    expect(fetchMock.mock.calls.map(([, options]) => new Headers(options?.headers).get("Authorization")))
      .toEqual([null, "Bearer image-session", null]);
  });

  it("本地重扫沿用同源 Cookie，并保留连接器的失败原因", async () => {
    const { fetchMock } = mockOnlineConnector("http://localhost:5195/");
    fetchMock
      .mockResolvedValueOnce(Response.json({ sessionToken: "unused" }))
      .mockResolvedValueOnce(Response.json({ error: { message: "检测失败，请重试。" } }, { status: 503 }));

    await expect(rescanBlender()).rejects.toMatchObject({
      message: "没能重新检测 Blender，请再试一次。",
      cause: { message: "检测失败，请重试。" },
    });
    expect(fetchMock).toHaveBeenNthCalledWith(2, "/local-blender/v1/blender/rescan", expect.objectContaining({
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
    }));
  });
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
