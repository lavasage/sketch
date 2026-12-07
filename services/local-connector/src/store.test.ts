import { mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StateStore, emptyState } from "./store.ts";

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return { ...actual, readFile: vi.fn(actual.readFile), rename: vi.fn(actual.rename) };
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

  it.each(["full", "fast"] as const)("%s 校验保留写入结果", async (verify) => {
    vi.mocked(readFile).mockClear();
    await store.mutate(
      (state) => {
        state.blenderPath = "课堂工具/Blender";
      },
      { verify },
    );
    expect(vi.mocked(readFile)).toHaveBeenCalledTimes(verify === "full" ? 1 : 0);
    expect(JSON.parse(await readFile(store.file, "utf8"))).toEqual(store.read());
    expect(store.read().blenderPath).toBe("课堂工具/Blender");
  });

  it.each([
    ["损坏 JSON", "{"],
    ["错误版本", JSON.stringify({ ...emptyState(), version: 2 })],
    ["错误结构", JSON.stringify({ ...emptyState(), sessions: [] })],
    ["被替换的有效内容", JSON.stringify(emptyState(), null, 2)],
  ])("全量校验拒绝原子替换后的%s并允许下次重试", async (_case, corrupted) => {
    const actual = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
    vi.mocked(rename).mockImplementationOnce(async (from, to) => {
      await actual.rename(from, to);
      await writeFile(to, corrupted, "utf8");
    });

    await expect(
      store.mutate(
        (state) => {
          state.blenderVersion = "4.5.17";
        },
        { verify: "full", publishAfterWrite: true },
      ),
    ).rejects.toThrow("状态文件回读校验失败");
    expect(store.read().blenderVersion).toBeNull();
    expect(JSON.parse(await readFile(store.file, "utf8"))).toEqual(store.read());

    await store.mutate((state) => {
      state.blenderVersion = "4.5.16";
    });
    expect(JSON.parse(await readFile(store.file, "utf8"))).toEqual(store.read());
    expect(store.read().blenderVersion).toBe("4.5.16");
  });

  it.each([
    ["空文件", () => ""],
    ["长度不符", (content: string) => content.slice(0, -1)],
    ["等长版本损坏", (content: string) => content.replace('"version": 1', '"version": 2')],
  ] as const)("快速校验拒绝%s并恢复上次状态", async (_case, corrupt) => {
    const actual = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
    await store.mutate((state) => {
      state.blenderVersion = "4.5.16";
    });
    const previous = await readFile(store.file, "utf8");
    vi.mocked(rename).mockImplementationOnce(async (from, to) => {
      await actual.rename(from, to);
      await writeFile(to, corrupt(await actual.readFile(to, "utf8")), "utf8");
    });
    await expect(
      store.mutate((state) => {
        state.blenderVersion = "4.5.17";
      }),
    ).rejects.toThrow("状态文件回读校验失败");
    expect(store.read().blenderVersion).toBe("4.5.16");
    expect(await readFile(store.file, "utf8")).toBe(previous);
  });
});
