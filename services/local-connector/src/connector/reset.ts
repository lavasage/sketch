/**
 * 清空学生学习进度与本地缓存，保留 Blender 路径、配对凭据与浏览器会话。
 */

import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { type ConnectorContext, studentCacheDir } from "./types.ts";

export { studentCacheDir };

const LEGACY_CACHE_DIRS = ["attempts", "frames", "renders", "homework", "submissions"] as const;

export interface ResetProgressResult {
  ok: true;
  cacheDir: string;
  cleared: {
    attempts: number;
    homework: number;
    answers: number;
    submissions: number;
  };
}

export async function resetStudentProgress(ctx: ConnectorContext): Promise<ResetProgressResult> {
  const cleared = await ctx.store.mutate((state) => {
    const counts = {
      attempts: Object.keys(state.attempts).length,
      homework: Object.keys(state.homework).length,
      answers: Object.keys(state.answers).length,
      submissions: Object.keys(state.submissions).length,
    };
    state.attempts = {};
    state.attemptBySlot = {};
    state.commands = {};
    state.submissions = {};
    state.homework = {};
    state.answers = {};
    state.reflectionHistory = {};
    state.quarantined = [];
    state.requestIds = {};
    return counts;
  });

  ctx.extension.inFlight = null;

  const cacheDir = studentCacheDir(ctx);
  const dirsToRemove = [
    cacheDir,
    ...LEGACY_CACHE_DIRS.map((name) => join(ctx.options.dataDir, name)),
  ];
  for (const dir of dirsToRemove) {
    await rm(dir, { recursive: true, force: true });
  }
  await mkdir(cacheDir, { recursive: true });

  return { ok: true, cacheDir, cleared };
}
