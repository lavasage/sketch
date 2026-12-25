import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  flushClassroomOutbox,
  pendingOutboxCount,
  readClassroomConfig,
  sendHelpRequestToClassroom,
  syncSubmissionToClassroom,
} from "./classroom-sync";

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v); },
    removeItem: (k: string) => { map.delete(k); },
    clear: () => { map.clear(); },
  };
}

describe("classroom-sync 离线队列、页面刷新恢复与幂等补传", () => {
  beforeEach(() => {
    const storage = createMemoryStorage();
    vi.stubGlobal("window", {
      location: { search: "?classroom=http://127.0.0.1:47860&classId=class-2026-a&studentId=stu-offline&studentName=离线学生&studentToken=tok-offline" },
      localStorage: storage,
    });
  });

  it("离线提交作业与求助不会静默丢失，而是写入本地队列，恢复联网后自动幂等补传", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    vi.stubGlobal("fetch", fetchMock);

    const cfg = readClassroomConfig();
    expect(cfg.studentToken).toBe("tok-offline");

    // 1. 离线提交作业与求助
    const sync1 = await syncSubmissionToClassroom({
      homeworkId: "hw-offline-1",
      unitId: "structure",
      unitTitle: "04 结构",
      lessonId: "structure-01-lamp-frame",
      stepId: "step-01",
      stepTitle: "搭出几何台灯骨架",
      score100: 54,
      gradeStatus: "graded",
    });
    expect(sync1.ok).toBe(false);
    expect(sync1.queued).toBe(true);
    expect(pendingOutboxCount()).toBe(1);

    // 2. 同一 homeworkId 离线重复提交自动去重，不膨胀队列
    const syncDup = await syncSubmissionToClassroom({
      homeworkId: "hw-offline-1",
      unitId: "structure",
      unitTitle: "04 结构",
      lessonId: "structure-01-lamp-frame",
      stepId: "step-01",
      stepTitle: "搭出几何台灯骨架",
      score100: 54,
      gradeStatus: "graded",
    });
    expect(syncDup.queued).toBe(true);
    expect(pendingOutboxCount()).toBe(1);

    // 3. 离线发送求助也进入本地队列
    const helpRes = await sendHelpRequestToClassroom({
      unitId: "structure",
      unitTitle: "04 结构",
      lessonId: "structure-01-lamp-frame",
      stepId: "step-01",
      stepTitle: "搭出几何台灯骨架",
      homeworkId: "hw-offline-1",
      kind: "review",
      message: "离线状态下申请教师复核",
      systemScore100: 54,
      gradeStatus: "graded",
    });
    expect(helpRes.ok).toBe(false);
    expect(helpRes.queued).toBe(true);
    expect(pendingOutboxCount()).toBe(2);

    // 4. 模拟恢复联网，flushClassroomOutbox 自动携带 X-Student-Token 补传全部待同步项
    const sentHeaders: Array<Record<string, string>> = [];
    const sentBodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async (_url: string, init?: RequestInit) => {
        sentHeaders.push((init?.headers ?? {}) as Record<string, string>);
        sentBodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      }),
    );

    const flushed = await flushClassroomOutbox();
    expect(flushed).toEqual({ sent: 2, remaining: 0 });
    expect(pendingOutboxCount()).toBe(0);
    expect(sentHeaders.every((h) => h["X-Student-Token"] === "tok-offline")).toBe(true);
    expect(sentBodies[0]?.["homeworkId"]).toBe("hw-offline-1");
    expect(typeof sentBodies[1]?.["clientRequestId"]).toBe("string");
  });
});
