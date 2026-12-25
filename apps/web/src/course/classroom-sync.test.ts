import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  flushClassroomOutbox,
  pendingOutboxCount,
  readClassroomConfig,
  sendHelpRequestToClassroom,
  switchStudentIdentity,
  syncSubmissionToClassroom,
} from "./classroom-sync";

function createMemoryStorage(options?: { quotaBytes?: number; failWrites?: boolean }) {
  const map = new Map<string, string>();
  const usedBytes = () => [...map.entries()].reduce((sum, [k, v]) => sum + k.length + v.length, 0);
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (options?.failWrites) {
        const err = new Error("QuotaExceededError");
        err.name = "QuotaExceededError";
        throw err;
      }
      if (typeof options?.quotaBytes === "number") {
        const nextBytes = usedBytes() - (map.get(k)?.length ?? 0) + k.length + v.length;
        if (nextBytes > options.quotaBytes) {
          const err = new Error("QuotaExceededError");
          err.name = "QuotaExceededError";
          throw err;
        }
      }
      map.set(k, v);
    },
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

  it("P0-01：本地存储空间耗尽时绝不得误报 queued:true，并须明确提示持久化失败", async () => {
    // 先写入配置，再模拟存储写满导致后续 setItem 抛 QuotaExceededError
    const storage = createMemoryStorage({ quotaBytes: 350 });
    vi.stubGlobal("window", {
      location: { search: "?classroom=http://127.0.0.1:47860&classId=class-2026-a&studentId=stu-q1&studentName=配额测试&studentToken=tok-q1" },
      localStorage: storage,
    });
    readClassroomConfig();
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));

    const res = await sendHelpRequestToClassroom({
      unitId: "structure",
      unitTitle: "04 结构",
      lessonId: "structure-01-lamp-frame",
      stepId: "step-01",
      stepTitle: "搭出几何台灯骨架",
      homeworkId: "hw-q1",
      kind: "help",
      message: "存储空间耗尽时的求助记录",
      systemScore100: 50,
      gradeStatus: "graded",
    });

    expect(res.ok).toBe(false);
    expect(res.queued).toBe(false);
    expect(res.error ?? "").not.toContain("已暂存本地队列");
    expect(res.error ?? "").toMatch(/存储|空间|未能写入/);
  });

  it("P0-02：异步补传记录 A 期间新增记录 B，A 补传完成后绝不得覆盖删除 B", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    await sendHelpRequestToClassroom({
      unitId: "structure",
      unitTitle: "04 结构",
      lessonId: "structure-01-lamp-frame",
      stepId: "step-01",
      stepTitle: "搭出几何台灯骨架",
      homeworkId: "hw-a",
      kind: "help",
      message: "记录 A",
      systemScore100: 50,
      gradeStatus: "graded",
    });
    expect(pendingOutboxCount()).toBe(1);

    let resolveA!: (value: unknown) => void;
    const fetchA = new Promise((resolve) => { resolveA = resolve; });
    let callCount = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((_url: string, init?: RequestInit) => {
        callCount += 1;
        const body = JSON.parse(String(init?.body ?? "{}")) as { message?: string };
        if (body.message === "记录 A") return fetchA;
        // 模拟 B 提交时网络再次短暂失败，使 B 入队
        return Promise.reject(new TypeError("transient offline for B"));
      }),
    );

    // 1. 启动补传 A（等待网络响应）
    const flushPromise = flushClassroomOutbox();
    // 2. 在 A 尚在飞行途中，学生新增求助 B
    const bRes = await sendHelpRequestToClassroom({
      unitId: "structure",
      unitTitle: "04 结构",
      lessonId: "structure-01-lamp-frame",
      stepId: "step-01",
      stepTitle: "搭出几何台灯骨架",
      homeworkId: "hw-b",
      kind: "help",
      message: "记录 B",
      systemScore100: 55,
      gradeStatus: "graded",
    });
    expect(bRes.queued).toBe(true);
    // 3. A 补传成功返回
    resolveA({ ok: true, status: 200, json: async () => ({ ok: true }) });
    await flushPromise;

    // 4. 记录 B 必须仍在队列中，绝不能被 A 的补传写回覆盖丢失！
    expect(callCount).toBeGreaterThanOrEqual(2);
    expect(pendingOutboxCount()).toBe(1);
    const raw = JSON.parse(window.localStorage.getItem("sketch.classroom.outbox.v1") || "[]") as Array<{ body: { message?: string } }>;
    expect(raw.some((item) => item.body.message === "记录 B")).toBe(true);
  });

  it("P1-01：离线队列达 60 条上限后提交第 61 条不得静默丢弃第 1 条，且大图应优先剥离截图保元数据", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    for (let i = 1; i <= 60; i++) {
      const r = await sendHelpRequestToClassroom({
        unitId: "structure",
        unitTitle: "04 结构",
        lessonId: "structure-01-lamp-frame",
        stepId: "step-01",
        stepTitle: "搭出几何台灯骨架",
        homeworkId: `hw-cap-${i}`,
        kind: "help",
        message: `第 ${i} 条离线求助`,
        systemScore100: 50,
        gradeStatus: "graded",
      });
      expect(r.queued).toBe(true);
    }
    expect(pendingOutboxCount()).toBe(60);

    // 提交第 61 条：不得静默删掉第 1 条，应明确拒收并提示先联网补传
    const r61 = await sendHelpRequestToClassroom({
      unitId: "structure",
      unitTitle: "04 结构",
      lessonId: "structure-01-lamp-frame",
      stepId: "step-01",
      stepTitle: "搭出几何台灯骨架",
      homeworkId: "hw-cap-61",
      kind: "help",
      message: "第 61 条超限求助",
      systemScore100: 50,
      gradeStatus: "graded",
    });
    expect(r61.ok).toBe(false);
    expect(r61.queued).toBe(false);
    expect(r61.error ?? "").toMatch(/上限|已满|先联网/);
    const raw = JSON.parse(window.localStorage.getItem("sketch.classroom.outbox.v1") || "[]") as Array<{ body: { message?: string } }>;
    expect(raw.length).toBe(60);
    expect(raw[0]?.body.message).toBe("第 1 条离线求助");
  });

  it("P1-02：公共机房同一浏览器先后以不同学生姓名进入课堂时，不得沿用上一位学生的 studentId/studentToken", () => {
    const storage = createMemoryStorage();
    vi.stubGlobal("window", {
      location: { search: "?classroom=http://127.0.0.1:47860&classId=class-2026-a&studentName=张三" },
      localStorage: storage,
    });
    const stuA = readClassroomConfig();
    expect(stuA.studentName).toBe("张三");

    // 同一浏览器换另一位学生姓名进入（未传旧 studentId）
    vi.stubGlobal("window", {
      location: { search: "?classroom=http://127.0.0.1:47860&classId=class-2026-a&studentName=李四" },
      localStorage: storage,
    });
    const stuB = readClassroomConfig();
    expect(stuB.studentName).toBe("李四");
    expect(stuB.studentId).not.toBe(stuA.studentId);
    expect(stuB.studentToken).not.toBe(stuA.studentToken);

    // 不同班级存在同名学生时也必须分配独立身份，不得串号
    vi.stubGlobal("window", {
      location: { search: "?classroom=http://127.0.0.1:47860&classId=class-2026-b&studentName=李四" },
      localStorage: storage,
    });
    const stuBClass2 = readClassroomConfig();
    expect(stuBClass2.classId).toBe("class-2026-b");
    expect(stuBClass2.studentId).not.toBe(stuB.studentId);
    expect(stuBClass2.studentToken).not.toBe(stuB.studentToken);
  });

  it("P1-01 扩展：附带大体积视口截图触发存储配额时，优先剥离截图保核心文本与评分记录", async () => {
    const storage = createMemoryStorage({ quotaBytes: 2500 });
    vi.stubGlobal("window", {
      location: { search: "?classroom=http://127.0.0.1:47860&classId=class-2026-a&studentId=stu-snap&studentName=截图学生&studentToken=tok-snap" },
      localStorage: storage,
    });
    readClassroomConfig();
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));

    const bigSnapshot = "data:image/png;base64," + "A".repeat(4000);
    const res = await sendHelpRequestToClassroom({
      unitId: "structure",
      unitTitle: "04 结构",
      lessonId: "structure-01-lamp-frame",
      stepId: "step-01",
      stepTitle: "搭出几何台灯骨架",
      homeworkId: "hw-snap-1",
      kind: "review",
      message: "带大截图的离线复核申请",
      systemScore100: null,
      gradeStatus: "ungraded",
      snapshotDataUrl: bigSnapshot,
    });
    expect(res.ok).toBe(false);
    expect(res.queued).toBe(true);
    expect(res.snapshotOmitted).toBe(true);
    expect(pendingOutboxCount("current")).toBe(1);
    const saved = JSON.parse(storage.getItem("sketch.classroom.outbox.v1") || "[]") as Array<{
      body: { message?: string; snapshotDataUrl?: string | null };
    }>;
    expect(saved[0]?.body.message).toBe("带大截图的离线复核申请");
    expect(saved[0]?.body.snapshotDataUrl).toBeNull();
  });

  it("P1-02 扩展：公共机房切换学生前存在未补传记录时，旧记录按原身份令牌隔离补传且不混入新学生名下；换机凭原识别码可恢复身份", async () => {
    const storage = createMemoryStorage();
    vi.stubGlobal("window", {
      location: { search: "?classroom=http://127.0.0.1:47860&classId=class-2026-a&studentName=王一" },
      localStorage: storage,
    });
    const stuA = readClassroomConfig();
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    await syncSubmissionToClassroom({
      homeworkId: "hw-lab-a",
      unitId: "structure",
      unitTitle: "04 结构",
      lessonId: "structure-01-lamp-frame",
      stepId: "step-01",
      stepTitle: "搭出几何台灯骨架",
      score100: 76,
      gradeStatus: "graded",
    });
    expect(pendingOutboxCount("current")).toBe(1);

    // 公共机房显式切换为学生 B
    const switched = switchStudentIdentity({ studentName: "赵二", classId: "class-2026-a" });
    expect(switched.previousPendingCount).toBe(1);
    expect(switched.config.studentId).not.toBe(stuA.studentId);
    expect(pendingOutboxCount("current")).toBe(0);
    expect(pendingOutboxCount("all")).toBe(1);

    // 联网补传时，旧记录必须使用学生 A 的 X-Student-Token 与 studentId 上报，绝不串号到学生 B
    const sent: Array<{ token: string; studentId: string }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async (_url: string, init?: RequestInit) => {
        const headers = (init?.headers ?? {}) as Record<string, string>;
        const body = JSON.parse(String(init?.body ?? "{}")) as { studentId: string };
        sent.push({ token: headers["X-Student-Token"] ?? "", studentId: body.studentId });
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      }),
    );
    await flushClassroomOutbox();
    expect(sent).toEqual([{ token: stuA.studentToken, studentId: stuA.studentId }]);

    // 同一学生更换电脑：凭原 studentId + studentToken 显式恢复身份
    const restored = switchStudentIdentity({
      studentName: "王一",
      classId: "class-2026-a",
      studentId: stuA.studentId,
      studentToken: stuA.studentToken,
    });
    expect(restored.config.studentId).toBe(stuA.studentId);
    expect(restored.config.studentToken).toBe(stuA.studentToken);
  });
});
