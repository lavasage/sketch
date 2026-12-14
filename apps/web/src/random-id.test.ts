import { expect, it, vi } from "vitest";
import { randomId } from "./random-id";

it("generates a UUID v4 when crypto.randomUUID is unavailable", () => {
  const getRandomValues = vi.fn((bytes: Uint8Array) => bytes.fill(0xff));
  vi.stubGlobal("crypto", { randomUUID: undefined, getRandomValues });
  try {
    expect(randomId()).toBe("ffffffff-ffff-4fff-bfff-ffffffffffff");
    expect(getRandomValues).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllGlobals();
  }
});
