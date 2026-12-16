/**
 * 清空学生学习进度与本地缓存，保留 Blender 路径、配对凭据与浏览器会话。
 */

import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { fail } from "../protocol.ts";
import { type ConnectorContext, studentCacheDir } from "./types.ts";

export { studentCacheDir };

const LEGACY_CACHE_DIRS = ["attempts", "frames", "renders", "homework", "submissions"] as const;

interface ResetProgressResult {
  ok: true;
  cacheDir: string;
  cleanupPending?: true;
  cleared: {
    attempts: number;
    homework: number;
    answers: number;
    submissions: number;
  };
}

/** Keep writes touching course records or their files on the same side of a reset. */
export function queueProgressWrite<T>(
  ctx: ConnectorContext,
  write: () => Promise<T>,
  beforeReset = ctx.progressRevision,
): Promise<T> {
  const pending = ctx.progressWriteQueue.then(() => {
    if (beforeReset !== ctx.progressRevision) {
      fail(409, "request_conflict", "学习进度已重置，请回到第一课重新开始。");
    }
    return write();
  });
  ctx.progressWriteQueue = pending.catch(() => undefined);
  return pending;
}

export async function resetStudentProgress(
  ctx: ConnectorContext,
  requestId?: string,
): Promise<ResetProgressResult> {
  // A second confirmed reset, or a retry whose response was lost, can join the queue.
  const reset = ctx.progressWriteQueue.then(() => executeReset(ctx, requestId));
  ctx.progressWriteQueue = reset.catch(() => undefined);
  return reset;
}

async function executeReset(
  ctx: ConnectorContext,
  requestId: string | undefined,
): Promise<ResetProgressResult> {
  const cacheDir = studentCacheDir(ctx);
  const previous = requestId && ctx.store.read().completedProgressResets?.[requestId];
  if (previous) return { ok: true, cacheDir, cleared: previous };

  const cleared = await ctx.store.mutate(
    (state) => {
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
      if (requestId) (state.completedProgressResets ??= {})[requestId] = counts;
      return counts;
    },
    { publishAfterWrite: true, verify: "full" },
  );

  ctx.progressRevision += 1;
  ctx.extension.inFlight = null;
  delete ctx.activeGuide;
  delete ctx.nativeStep;

  const dirsToRemove = [
    cacheDir,
    ...LEGACY_CACHE_DIRS.map((name) => join(ctx.options.dataDir, name)),
  ];
  // The state commit makes all old artifacts inaccessible. A file still locked by
  // Blender can delay removal without turning the committed reset into an error.
  const cleanup = await Promise.allSettled(
    dirsToRemove.map((dir) => rm(dir, { recursive: true, force: true, maxRetries: 2 })),
  );
  const recreated = await mkdir(cacheDir, { recursive: true }).then(
    () => true,
    () => false,
  );
  return {
    ok: true,
    cacheDir,
    cleared,
    ...(!recreated || cleanup.some((result) => result.status === "rejected")
      ? { cleanupPending: true as const }
      : {}),
  };
}
