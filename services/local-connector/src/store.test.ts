import { mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StateStore, emptyState } from "./store.ts";

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return { ...actual, rename: vi.fn(actual.rename) };
});

describe("状态文件回读", () => {
  let store: StateStore;

  beforeEach(async () => {
    store = await StateStore.open(await mkdtemp(join(tmpdir(), "sketch-store-")));
  });

  afterEach(async () => {
    await store.release();
    await rm(store.dir, { recursive: true, force: true });
  });

  it("原子替换后读取落盘内容并保留写入结果", async () => {
    await store.mutate((state) => {
      state.blenderVersion = "4.5.17";
    });
    expect(JSON.parse(await readFile(store.file, "utf8"))).toEqual(store.read());
    expect(store.read().blenderVersion).toBe("4.5.17");
  });

  it.each([
    ["损坏 JSON", "{"],
    ["错误版本", JSON.stringify({ ...emptyState(), version: 2 })],
    ["错误结构", JSON.stringify({ ...emptyState(), sessions: [] })],
    ["被替换的有效内容", JSON.stringify(emptyState(), null, 2)],
  ])("拒绝原子替换后的%s并允许下次重试", async (_case, corrupted) => {
    const actual = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
    vi.mocked(rename).mockImplementationOnce(async (from, to) => {
      await actual.rename(from, to);
      await writeFile(to, corrupted, "utf8");
    });

    await expect(
      store.mutate((state) => {
        state.blenderVersion = "4.5.17";
      }),
    ).rejects.toThrow("状态文件回读校验失败");
    expect(store.read().blenderVersion).toBeNull();

    await store.mutate((state) => {
      state.blenderVersion = "4.5.16";
    });
    expect(JSON.parse(await readFile(store.file, "utf8"))).toEqual(store.read());
    expect(store.read().blenderVersion).toBe("4.5.16");
  });
});
