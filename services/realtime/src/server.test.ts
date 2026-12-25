import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ClassroomRealtimeServer, DEFAULT_TEACHERS } from "./server.ts";

describe("跨设备多学生课堂协作服务与权限/演示数据隔离", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length) {
      await cleanups.pop()!();
    }
  });

  it("支持多学生跨设备同步、授权范围隔离、教师复核生效、全局通知与演示数据零污染", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sketch-realtime-"));
    const dataFile = join(dir, "live.json");
    const server = await ClassroomRealtimeServer.open({
      dataFile,
      teachers: [
        ...DEFAULT_TEACHERS,
        { teacherId: "t-other", teacherName: "李老师", token: "other-token", authorizedClassIds: ["class-other"] },
      ],
    });
    const { url } = await server.listen(0, "127.0.0.1");
    cleanups.push(async () => {
      await server.close();
      rmSync(dir, { recursive: true, force: true });
    });

    // 1. 两名独立学生分别上报真实练习与求助/复核
    await fetch(`${url}/api/v1/student/sync`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        classId: "class-2026-a",
        studentId: "stu-a",
        studentName: "张同学",
        homeworkId: "hw-a-1",
        unitId: "structure",
        unitTitle: "04 结构",
        lessonId: "structure-01-lamp-frame",
        stepId: "structure-01-lamp-frame",
        stepTitle: "搭建台灯大形",
        score100: null,
        gradeStatus: "ungraded",
        ungradedReason: "自定义网格暂无法自动识别",
      }),
    });
    await fetch(`${url}/api/v1/student/sync`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        classId: "class-2026-a",
        studentId: "stu-b",
        studentName: "李同学",
        homeworkId: "hw-b-1",
        unitId: "light",
        unitTitle: "05 光影",
        lessonId: "light-04-three-planes",
        stepId: "light-04-three-planes",
        stepTitle: "摆出三大面",
        score100: 48,
        gradeStatus: "graded",
      }),
    });
    const reqRes = await fetch(`${url}/api/v1/student/help-requests`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        classId: "class-2026-a",
        studentId: "stu-a",
        studentName: "张同学",
        unitId: "structure",
        unitTitle: "04 结构",
        lessonId: "structure-01-lamp-frame",
        stepId: "structure-01-lamp-frame",
        stepTitle: "搭建台灯大形",
        homeworkId: "hw-a-1",
        kind: "review",
        message: "我用挤出法做的台灯，请老师复核",
        systemScore100: null,
        gradeStatus: "ungraded",
        consentAcknowledged: true,
      }),
    });
    const { request } = (await reqRes.json()) as { request: { requestId: string } };

    // 2. 越权校验：未授权班级的教师必须 403
    const forbidden = await fetch(`${url}/api/v1/teacher/overview?classId=class-2026-a`, {
      headers: { Authorization: "Bearer other-token" },
    });
    expect(forbidden.status).toBe(403);

    // 3. 授权教师读取班级全景与两名学生个体数据
    const overviewRes = await fetch(`${url}/api/v1/teacher/overview?classId=class-2026-a`, {
      headers: { Authorization: "Bearer sketch-teacher-2026-a" },
    });
    expect(overviewRes.status).toBe(200);
    const overview = (await overviewRes.json()) as {
      summary: { studentCount: number; openRequestCount: number };
      commonIssues: Array<{ stepId: string }>;
    };
    expect(overview.summary.studentCount).toBe(2);
    expect(overview.summary.openRequestCount).toBe(1);
    expect(overview.commonIssues.length).toBeGreaterThanOrEqual(2);

    // 4. 教师在独立端给出复核分 91 与指导建议
    const fbRes = await fetch(`${url}/api/v1/teacher/feedback`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer sketch-teacher-2026-a" },
      body: JSON.stringify({
        mode: "live",
        classId: "class-2026-a",
        studentId: "stu-a",
        requestId: request.requestId,
        homeworkId: "hw-a-1",
        score100: 91,
        comment: "挤出结构准确，按充分达成记 91 分。",
      }),
    });
    expect(fbRes.status).toBe(200);

    // 5. 学生离开原练习后通过全局通知拉取到教师回复与复核分
    const notifRes = await fetch(`${url}/api/v1/student/notifications?classId=class-2026-a&studentId=stu-a`);
    const notifData = (await notifRes.json()) as {
      unreadCount: number;
      notifications: Array<{ score100: number; comment: string }>;
      reviews: Array<{ homeworkId: string; teacherReview: { score100: number } }>;
    };
    expect(notifData.unreadCount).toBe(1);
    expect(notifData.notifications[0]?.score100).toBe(91);
    expect(notifData.reviews[0]?.teacherReview.score100).toBe(91);

    // 6. 演示模式交互绝不污染真实数据文件
    await fetch(`${url}/api/v1/teacher/feedback`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer sketch-teacher-2026-a" },
      body: JSON.stringify({
        mode: "demo",
        classId: "demo-2026-a",
        studentId: "demo-stu-1",
        requestId: "demo-req-1",
        homeworkId: "demo-hw-1",
        score100: 88,
        comment: "演示批复",
      }),
    });
    const rawLive = readFileSync(dataFile, "utf8");
    expect(rawLive).not.toContain("demo-2026-a");
    expect(rawLive).not.toContain("demo-stu-1");
    expect(rawLive).not.toContain("演示批复");
  });

  it("严格隔离学生间身份、班级间权限与教师复核改分权限", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sketch-realtime-iso-"));
    const dataFile = join(dir, "live.json");
    const server = await ClassroomRealtimeServer.open({
      dataFile,
      teachers: [
        ...DEFAULT_TEACHERS,
        { teacherId: "t-b", teacherName: "李老师", token: "token-class-b", authorizedClassIds: ["class-2026-b"] },
      ],
    });
    const { url } = await server.listen(0, "127.0.0.1");
    cleanups.push(async () => {
      await server.close();
      rmSync(dir, { recursive: true, force: true });
    });

    // 学生 A 绑定 token-a 并提交作业（尝试夹带伪造 teacherReview 必须被忽略）
    const syncA = await fetch(`${url}/api/v1/student/sync`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Student-Token": "token-a" },
      body: JSON.stringify({
        classId: "class-2026-a",
        studentId: "stu-a",
        studentName: "林小雨",
        homeworkId: "hw-iso-a1",
        unitId: "structure",
        unitTitle: "04 结构",
        lessonId: "structure-01-lamp-frame",
        stepId: "step-01",
        stepTitle: "搭建台灯大形",
        score100: 55,
        gradeStatus: "graded",
        teacherReview: { score100: 100, comment: "学生伪造满分" },
      }),
    });
    expect(syncA.status).toBe(200);

    // 1. 学生 B 冒用学生 A 的 studentId（无 token 或持 token-b）读取通知/标记已读/覆盖提交均返回 403
    expect(
      (await fetch(`${url}/api/v1/student/notifications?classId=class-2026-a&studentId=stu-a`, {
        headers: { "X-Student-Token": "token-b" },
      })).status,
    ).toBe(403);
    expect(
      (await fetch(`${url}/api/v1/student/notifications?classId=class-2026-a&studentId=stu-a`)).status,
    ).toBe(403);
    expect(
      (await fetch(`${url}/api/v1/student/notifications/read`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Student-Token": "token-b" },
        body: JSON.stringify({ classId: "class-2026-a", studentId: "stu-a" }),
      })).status,
    ).toBe(403);
    expect(
      (await fetch(`${url}/api/v1/student/sync`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Student-Token": "token-b" },
        body: JSON.stringify({
          classId: "class-2026-a",
          studentId: "stu-a",
          homeworkId: "hw-iso-a1",
          score100: 100,
        }),
      })).status,
    ).toBe(403);

    // 2. 学生 B 用自己的身份尝试覆盖学生 A 的 homeworkId 必须返回 403
    expect(
      (await fetch(`${url}/api/v1/student/sync`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Student-Token": "token-b" },
        body: JSON.stringify({
          classId: "class-2026-a",
          studentId: "stu-b",
          studentName: "周子轩",
          homeworkId: "hw-iso-a1",
          score100: 99,
        }),
      })).status,
    ).toBe(403);

    // 3. 学生直接调教师复核接口（无教师令牌或带学生令牌）必须返回 401
    expect(
      (await fetch(`${url}/api/v1/teacher/feedback`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer token-a" },
        body: JSON.stringify({
          classId: "class-2026-a",
          studentId: "stu-a",
          homeworkId: "hw-iso-a1",
          score100: 100,
          comment: "越权改分",
        }),
      })).status,
    ).toBe(401);

    // 4. 跨班教师 B 尝试给 class-2026-a 的 stu-a 改分（无论传 class-2026-a 还是冒传 class-2026-b）均返回 403
    expect(
      (await fetch(`${url}/api/v1/teacher/feedback`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer token-class-b" },
        body: JSON.stringify({
          classId: "class-2026-a",
          studentId: "stu-a",
          homeworkId: "hw-iso-a1",
          score100: 95,
          comment: "跨班改分",
        }),
      })).status,
    ).toBe(403);
    expect(
      (await fetch(`${url}/api/v1/teacher/feedback`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer token-class-b" },
        body: JSON.stringify({
          classId: "class-2026-b",
          studentId: "stu-a",
          homeworkId: "hw-iso-a1",
          score100: 95,
          comment: "伪造班级改分",
        }),
      })).status,
    ).toBe(403);

    // 5. 授权教师读取班级全景时，响应中不得泄露 studentToken，且伪造的 teacherReview 未生效
    const ovRes = await fetch(`${url}/api/v1/teacher/overview?classId=class-2026-a`, {
      headers: { Authorization: "Bearer sketch-teacher-2026-a" },
    });
    const ovText = await ovRes.text();
    expect(ovText).not.toContain("token-a");
    expect(ovText).not.toContain("学生伪造满分");
  });

  it("支持重复同步幂等、服务重启持久化恢复与教师离线回复送达", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sketch-realtime-persist-"));
    const dataFile = join(dir, "live.json");
    let server = await ClassroomRealtimeServer.open({ dataFile, teachers: DEFAULT_TEACHERS });
    let { url } = await server.listen(0, "127.0.0.1");

    try {
      // 1. 同一 homeworkId 与同一 clientRequestId 重复同步两次，必须幂等不产生重复记录
      const syncBody = {
        classId: "class-2026-a",
        studentId: "stu-p1",
        studentName: "陈同学",
        homeworkId: "hw-persist-1",
        unitId: "structure",
        unitTitle: "04 结构",
        lessonId: "structure-01-lamp-frame",
        stepId: "step-01",
        stepTitle: "搭建台灯大形",
        score100: 52,
        gradeStatus: "graded",
      };
      await fetch(`${url}/api/v1/student/sync`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Student-Token": "tok-p1" },
        body: JSON.stringify(syncBody),
      });
      await fetch(`${url}/api/v1/student/sync`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Student-Token": "tok-p1" },
        body: JSON.stringify(syncBody),
      });

      const helpBody = {
        clientRequestId: "cli-req-001",
        classId: "class-2026-a",
        studentId: "stu-p1",
        studentName: "陈同学",
        unitId: "structure",
        unitTitle: "04 结构",
        lessonId: "structure-01-lamp-frame",
        stepId: "step-01",
        stepTitle: "搭建台灯大形",
        homeworkId: "hw-persist-1",
        kind: "review",
        message: "离线后补传的复核请求",
        systemScore100: 52,
        gradeStatus: "graded",
        consentAcknowledged: true,
      };
      const r1 = await fetch(`${url}/api/v1/student/help-requests`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Student-Token": "tok-p1" },
        body: JSON.stringify(helpBody),
      });
      const r2 = await fetch(`${url}/api/v1/student/help-requests`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Student-Token": "tok-p1" },
        body: JSON.stringify(helpBody),
      });
      expect(r1.status).toBe(201);
      expect(r2.status).toBe(200);
      const req1 = (await r1.json()) as { request: { requestId: string } };
      const req2 = (await r2.json()) as { request: { requestId: string }; deduplicated?: boolean };
      expect(req2.deduplicated).toBe(true);
      expect(req2.request.requestId).toBe(req1.request.requestId);

      // 2. 教师在学生离线期间回复并复核改分为 88
      const fb = await fetch(`${url}/api/v1/teacher/feedback`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer sketch-teacher-2026-a" },
        body: JSON.stringify({
          mode: "live",
          classId: "class-2026-a",
          studentId: "stu-p1",
          requestId: req1.request.requestId,
          homeworkId: "hw-persist-1",
          score100: 88,
          comment: "离线回复：结构正确，改评 88 分。",
        }),
      });
      expect(fb.status).toBe(200);

      // 3. 关闭并重启服务（验证落盘恢复）
      await server.close();
      server = await ClassroomRealtimeServer.open({ dataFile, teachers: DEFAULT_TEACHERS });
      ({ url } = await server.listen(0, "127.0.0.1"));

      // 4. 学生真正重新提交新作业 hw-persist-2（84 分），随后旧作业 hw-persist-1 发生延迟重复同步（带更新的 savedAt）
      await fetch(`${url}/api/v1/student/sync`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Student-Token": "tok-p1" },
        body: JSON.stringify({
          ...syncBody,
          homeworkId: "hw-persist-2",
          score100: 84,
          savedAt: "2026-12-25T10:05:00.000Z",
        }),
      });
      await fetch(`${url}/api/v1/student/sync`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Student-Token": "tok-p1" },
        body: JSON.stringify({
          ...syncBody,
          savedAt: "2026-12-25T12:00:00.000Z",
        }),
      });

      // 5. 学生恢复连接后拉取通知，完整收到教师离线回复且 hw-persist-1 的复核分 88 仍在；
      // 同时当前步骤生效成绩应为最新真正重提的 hw-persist-2（84 分），不被旧重试打乱顺序
      const notifRes = await fetch(`${url}/api/v1/student/notifications?classId=class-2026-a&studentId=stu-p1`, {
        headers: { "X-Student-Token": "tok-p1" },
      });
      expect(notifRes.status).toBe(200);
      const notif = (await notifRes.json()) as {
        unreadCount: number;
        notifications: Array<{ score100: number; comment: string }>;
        reviews: Array<{ homeworkId: string; teacherReview: { score100: number } }>;
      };
      expect(notif.unreadCount).toBe(1);
      expect(notif.notifications[0]?.score100).toBe(88);
      expect(notif.reviews[0]?.teacherReview.score100).toBe(88);

      // 验证教师侧仅 1 条步骤记录（attempts=2，生效为最新重提的 84 分）与 1 条求助（零重复）
      const ov = (await (
        await fetch(`${url}/api/v1/teacher/overview?classId=class-2026-a`, {
          headers: { Authorization: "Bearer sketch-teacher-2026-a" },
        })
      ).json()) as { students: Array<{ steps: Array<{ score100: number; attempts: number }>; requests: unknown[] }> };
      expect(ov.students[0]?.steps.length).toBe(1);
      expect(ov.students[0]?.steps[0]?.score100).toBe(84);
      expect(ov.students[0]?.steps[0]?.attempts).toBe(2);
      expect(ov.students[0]?.requests.length).toBe(1);
    } finally {
      await server.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
