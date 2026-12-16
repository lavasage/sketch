import { afterEach, expect, it, vi } from "vitest";
import { createLiveBackend } from "./backend";
import { requestLocal } from "../blender-classroom-live";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("启动与重新检测允许完成插件升级，普通探测保持短超时", async () => {
  const timeout = vi.spyOn(AbortSignal, "timeout");
  vi.stubGlobal("fetch", async () => Response.json({}));
  await requestLocal("/setup/blender-launch", {});
  await requestLocal("/blender/rescan", {});
  await requestLocal("/status");
  expect(timeout.mock.calls.map(([ms]) => ms)).toEqual([60000, 60000, 6000]);
});

it("光影检查排队 25 秒后仍有完整的 50 秒执行预算，只提交一次", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("window", { location: new URL("http://localhost/"), setTimeout });
  const start = Date.now();
  let writes = 0;
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    if (init.method === "POST") {
      writes++;
      return Response.json({});
    }
    const elapsed = Date.now() - start;
    return Response.json({ state: elapsed < 25000 ? "queued" : elapsed < 73000 ? "running" : "succeeded" });
  });
  const result = createLiveBackend().retake({
    attemptId: "test", lessonId: "light-04-three-planes", stepId: "mark-planes", annotate: true,
  });
  const assertion = expect(result).resolves.toMatchObject({ attemptId: "test" });
  await vi.advanceTimersByTimeAsync(74000);
  await assertion;
  expect(writes).toBe(1);
});
