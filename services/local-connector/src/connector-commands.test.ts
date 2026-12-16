import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { dispatch, sweep } from "./connector/commands.ts";
import { CLASSROOM_TIMING } from "./protocol.ts";
import { expectStatus, blankDocument, harness, nextId, openConnectedExercise } from "./connector.test-helpers.ts";
import type { CommandRecord, ConnectorState, HomeworkRecord } from "./store.ts";

it("裁剪旧回执并同步索引，保留在途、归档证据与各尝试最近 30 条", async () => {
  const test = await harness();
  const { attemptId } = await openConnectedExercise(test);
  const ctx = test.connector["ctx"];
  const date = test.clock.now().toISOString();
  const otherId = nextId();
  const mainIds = Array.from({ length: 70 }, nextId);
  const otherIds = Array.from({ length: 35 }, nextId);
  const [homework, frame, creation, attemptRef, pointShadow] = mainIds.slice(0, 5) as [
    string,
    string,
    string,
    string,
    string,
  ];
  const running = nextId();
  const queued = nextId();
  function command(commandId: string, owner: string, state: CommandRecord["state"]): CommandRecord {
    return {
      commandId,
      attemptId: owner,
      type: "read_scene",
      state,
      queuedAt: date,
      explanation: null,
      dispatchedAt: null,
      leaseId: null,
      leaseExpiresAt: null,
      result: state === "succeeded" ? { snapshot: { fixture: "x".repeat(4096) } } : null,
      error: null,
      submissionId: null,
    };
  }
  await ctx.store.mutate((state) => {
    const attempt = state.attempts[attemptId]!;
    const other = structuredClone(attempt);
    other.attemptId = otherId;
    other.commands = [...otherIds, attemptRef];
    state.attempts[otherId] = other;
    attempt.commands.push(...mainIds, running, queued);
    for (const id of mainIds) state.commands[id] = command(id, attemptId, "succeeded");
    for (const id of otherIds) state.commands[id] = command(id, otherId, "failed");
    state.commands[running] = command(running, attemptId, "running");
    state.commands[queued] = command(queued, attemptId, "queued");
    state.commands[mainIds.at(-1)!]!.result!["pointShadowCommandId"] = pointShadow;
    attempt.frames.push({
      commandId: frame,
      filePath: "test-frame.png",
      width: 1200,
      height: 900,
      bytes: 512,
      capturedAt: date,
      captureMs: 8,
    });
    function addHomework(commandId: string, created: boolean) {
      const record: HomeworkRecord = {
        homeworkId: nextId(),
        commandId,
        attemptId,
        lessonId: created ? "creation-01" : "light-01-shadow-tile",
        ...(created
          ? { creation: { files: { render: "render.png", project: "work.blend" } } }
          : {}),
        score: 1,
        stars: 3,
        passed: true,
        savedAt: date,
        terms: null,
        imagePath: null,
        imageWidth: null,
        imageHeight: null,
        imageBytes: null,
      };
      state.homework[record.homeworkId] = record;
    }
    addHomework(homework, false);
    addHomework(creation, true);
  });
  const file = join(test.dataDir, "state.json");
  const before = await stat(file);
  await sweep(ctx);
  const disk = JSON.parse(await readFile(file, "utf8")) as ConnectorState;
  const expected = [
    ...mainIds.slice(-30),
    ...otherIds.slice(-30),
    homework,
    frame,
    creation,
    attemptRef,
    pointShadow,
    running,
    queued,
  ];
  expect(Object.keys(disk.commands).sort()).toEqual(expected.sort());
  expect(disk.commands[running]?.state).toBe("running");
  expect(disk.commands[queued]?.state).toBe("queued");
  expect(disk.attempts[attemptId]?.commands).toEqual([
    ...mainIds.slice(0, 5),
    ...mainIds.slice(-30),
    running,
    queued,
  ]);
  expect(disk.attempts[otherId]?.commands).toEqual([...otherIds.slice(-30), attemptRef]);
  expect((await stat(file)).size).toBeLessThan(before.size * 0.6);
  const mutate = vi.spyOn(ctx.store, "mutate");
  await sweep(ctx);
  expect(mutate).not.toHaveBeenCalled();
});

it("十路并发派发只交付一条，落盘失败释放锁，租约收敛后可派下一条", async () => {
  const test = await harness();
  const { attemptId } = await openConnectedExercise(test);
  const ctx = test.connector["ctx"];
  const first = nextId();
  const second = nextId();
  const path = `/local-blender/v1/attempts/${attemptId}/commands`;
  for (const commandId of [first, second]) {
    await expectStatus(test.browser.call("POST", path, { commandId, type: "open_exercise" }), 202);
  }

  vi.spyOn(ctx.store, "mutate").mockRejectedValueOnce(new Error("disk busy"));
  await expect(dispatch(ctx, { ...blankDocument, protectsPersonalWork: true })).rejects.toThrow(
    "disk busy",
  );
  expect(ctx.extension.inFlight).toBeNull();
  const results = await Promise.all(
    Array.from({ length: 10 }, () =>
      dispatch(ctx, { ...blankDocument, protectsPersonalWork: true }),
    ),
  );
  expect(results[0]).toMatchObject({ commandId: first, leaseId: expect.any(String) });
  expect(results.slice(1)).toEqual(Array(9).fill(null));
  expect(ctx.store.read().commands[second]?.state).toBe("queued");
  expect(await dispatch(ctx, blankDocument)).toBeNull();

  test.clock.advance(CLASSROOM_TIMING.open - 1);
  expect(await dispatch(ctx, { ...blankDocument, protectsPersonalWork: true })).toBeNull();
  test.clock.advance(2);
  expect(await dispatch(ctx, { ...blankDocument, protectsPersonalWork: true })).toMatchObject({
    commandId: second,
  });
  expect(ctx.store.read().commands[first]).toMatchObject({
    state: "failed",
    error: { code: "execution_unknown" },
  });
});
