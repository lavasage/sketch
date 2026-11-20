import { readFileSync } from "node:fs";
import { SceneSchema } from "@sketch/scene-schema";
import { describe, expect, it, vi } from "vitest";
import { ApiError, createApiClient } from "./index.js";

const scene = SceneSchema.parse(
  JSON.parse(
    readFileSync(
      new URL("../../scene-schema/examples/dual-camera.scene.json", import.meta.url),
      "utf8",
    ),
  ),
);

describe("createApiClient", () => {
  it("exchanges a mock token and sends it and the caller's strong revision on save", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json({ accessToken: "local-token", tokenType: "Bearer" }))
      .mockResolvedValueOnce(Response.json({ id: "a/b", scene }, { headers: { ETag: '"new"' } }));
    const api = createApiClient({ baseUrl: "/api/", fetch });
    const { accessToken } = await api.exchangeSso();
    await expect(api.saveScene(accessToken, "a/b", '"old"', scene)).resolves.toEqual({
      id: "a/b",
      scene,
      etag: '"new"',
    });
    expect(fetch).toHaveBeenNthCalledWith(1, "/api/auth/sso", {
      method: "POST",
      cache: "no-store",
      body: '{"mode":"mock"}',
      headers: { "Content-Type": "application/json" },
    });
    expect(fetch).toHaveBeenNthCalledWith(2, "/api/scenes/a%2Fb", {
      method: "PATCH",
      cache: "no-store",
      body: JSON.stringify({ scene }),
      headers: {
        Authorization: "Bearer local-token",
        "If-Match": '"old"',
        "Content-Type": "application/json",
      },
    });
  });

  it("surfaces the server's error code and HTTP status on revision conflict", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(() =>
      // 每次调用返回新的 Response；同一个响应体只能读取一次。
      Promise.resolve(
        Response.json({ code: "REVISION_MISMATCH", message: "Out of date" }, { status: 412 }),
      ),
    );
    const api = createApiClient({ fetch });
    await expect(api.saveScene("token", "id", '"old"', scene)).rejects.toBeInstanceOf(ApiError);
    await expect(api.saveScene("token", "id", '"old"', scene)).rejects.toMatchObject({
      status: 412,
      code: "REVISION_MISMATCH",
    });
  });
});
