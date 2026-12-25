import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { randomUUID } from "node:crypto";
import { createDemoState } from "./demo-data.ts";
import {
  bandForScore100,
  bandLabel,
  ClassroomStore,
  computeStudentThreeMetrics,
  resolveStepSubmissions,
} from "./store.ts";
import type {
  HelpRequestRecord,
  LiveClassroomState,
  StudentNotification,
  StudentSubmission,
  TeacherAccount,
  TeacherPreferences,
} from "./types.ts";

export interface RealtimeServerOptions {
  dataFile: string;
  teachers?: TeacherAccount[];
}

export const DEFAULT_TEACHERS: TeacherAccount[] = [
  {
    teacherId: "teacher-01",
    teacherName: "王老师",
    token: "sketch-teacher-2026-a",
    authorizedClassIds: ["class-2026-a", "demo-2026-a"],
  },
];

function applyCors(request: IncomingMessage, response: ServerResponse): void {
  const origin = request.headers.origin ?? "*";
  response.setHeader("Access-Control-Allow-Origin", origin);
  response.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, OPTIONS");
  response.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Student-Token");
  response.setHeader("Vary", "Origin");
}

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  response.statusCode = status;
  response.setHeader("Content-Type", "application/json; charset=utf-8");
  response.end(payload);
}

async function readJson(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of request) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > 8 * 1024 * 1024) throw new Error("请求体过大（上限 8MB）。");
    chunks.push(buf);
  }
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
}

function readStudentToken(request: IncomingMessage): string {
  const raw = request.headers["x-student-token"];
  if (Array.isArray(raw)) return String(raw[0] ?? "").trim();
  return typeof raw === "string" ? raw.trim() : "";
}

function checkStudentAccess(
  state: LiveClassroomState,
  studentId: string,
  classId: string,
  token: string,
): { ok: true } | { ok: false; error: string } {
  const existing = state.students[studentId];
  if (!existing) return { ok: true };
  if (classId && existing.classId !== classId) {
    return { ok: false, error: "学生所属班级不匹配，拒绝跨班访问或覆盖。" };
  }
  if (existing.studentToken && existing.studentToken !== token) {
    return { ok: false, error: "学生身份校验未通过，无权访问或修改他人数据。" };
  }
  return { ok: true };
}

function requireTeacher(request: IncomingMessage, teachers: readonly TeacherAccount[]): TeacherAccount | null {
  const auth = request.headers.authorization ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  return teachers.find((t) => t.token === token) ?? null;
}

function buildClassOverview(state: LiveClassroomState, classId: string, teacherId: string) {
  const cls = state.classes[classId] ?? { classId, className: classId };
  const studentsInClass = Object.values(state.students).filter((s) => s.classId === classId);
  const subsInClass = state.submissions.filter((s) => s.classId === classId);
  const reqsInClass = state.helpRequests.filter((r) => r.classId === classId);

  // 个体诊断数据
  const students = studentsInClass.map((student) => {
    const subs = subsInClass.filter((s) => s.studentId === student.studentId);
    const reqs = reqsInClass.filter((r) => r.studentId === student.studentId);
    const metrics = computeStudentThreeMetrics(subs);
    const openRequests = reqs.filter((r) => r.status === "open");
    const byStep = new Map<string, StudentSubmission[]>();
    for (const s of subs) {
      const k = `${s.lessonId}::${s.stepId}`;
      const list = byStep.get(k) ?? [];
      list.push(s);
      byStep.set(k, list);
    }
    const steps = [...byStep.values()].map((list) => {
      const resolved = resolveStepSubmissions(list);
      return {
        unitId: resolved.latest.unitId,
        unitTitle: resolved.latest.unitTitle,
        lessonId: resolved.latest.lessonId,
        stepId: resolved.latest.stepId,
        stepTitle: resolved.latest.stepTitle,
        homeworkId: resolved.latest.homeworkId,
        score100: resolved.score100,
        band: resolved.band,
        bandLabel: bandLabel(resolved.band),
        source: resolved.source,
        latestUngraded: resolved.latestUngraded,
        ungradedReason: resolved.latest.ungradedReason ?? null,
        attempts: resolved.attempts,
        savedAt: resolved.latest.savedAt,
        snapshotDataUrl: resolved.latest.snapshotDataUrl ?? null,
        terms: resolved.latest.terms,
        teacherReview: resolved.effective.teacherReview ?? null,
      };
    });
    const belowCount = steps.filter((s) => s.score100 !== null && s.score100 < 60).length;
    const ungradedCount = steps.filter((s) => s.score100 === null || s.latestUngraded).length;
    const { studentToken: _stripped, ...safeStudent } = student;
    return {
      ...safeStudent,
      metrics,
      openRequestCount: openRequests.length,
      belowCount,
      ungradedCount,
      steps,
      requests: reqs.sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    };
  });

  // 班级全景：三独立指标聚合 + 共性困难步骤排行
  const studentCount = students.length;
  const avgProgressPct = studentCount
    ? Math.round(students.reduce((sum, s) => sum + s.metrics.progressPct, 0) / studentCount)
    : 0;
  const avgCoveragePct = studentCount
    ? Math.round(students.reduce((sum, s) => sum + s.metrics.coveragePct, 0) / studentCount)
    : 0;
  const gradedStudents = students.filter((s) => s.metrics.attainmentScore !== null);
  const avgAttainmentScore = gradedStudents.length
    ? Math.round(gradedStudents.reduce((sum, s) => sum + (s.metrics.attainmentScore as number), 0) / gradedStudents.length)
    : null;

  const hotspotMap = new Map<string, {
    unitId: string;
    unitTitle: string;
    lessonId: string;
    stepId: string;
    stepTitle: string;
    attemptedStudents: number;
    belowStudents: number;
    ungradedStudents: number;
    openRequests: number;
    scores: number[];
  }>();
  for (const stu of students) {
    for (const step of stu.steps) {
      const key = `${step.lessonId}::${step.stepId}`;
      const entry = hotspotMap.get(key) ?? {
        unitId: step.unitId,
        unitTitle: step.unitTitle,
        lessonId: step.lessonId,
        stepId: step.stepId,
        stepTitle: step.stepTitle,
        attemptedStudents: 0,
        belowStudents: 0,
        ungradedStudents: 0,
        openRequests: 0,
        scores: [],
      };
      entry.attemptedStudents += 1;
      if (step.score100 === null || step.latestUngraded) entry.ungradedStudents += 1;
      else {
        entry.scores.push(step.score100);
        if (step.score100 < 60) entry.belowStudents += 1;
      }
      hotspotMap.set(key, entry);
    }
    for (const req of stu.requests) {
      if (req.status !== "open") continue;
      const key = `${req.lessonId}::${req.stepId}`;
      const entry = hotspotMap.get(key);
      if (entry) entry.openRequests += 1;
    }
  }
  const commonIssues = [...hotspotMap.values()]
    .map((h) => ({
      unitId: h.unitId,
      unitTitle: h.unitTitle,
      lessonId: h.lessonId,
      stepId: h.stepId,
      stepTitle: h.stepTitle,
      attemptedStudents: h.attemptedStudents,
      belowStudents: h.belowStudents,
      ungradedStudents: h.ungradedStudents,
      openRequests: h.openRequests,
      avgScore: h.scores.length ? Math.round(h.scores.reduce((a, b) => a + b, 0) / h.scores.length) : null,
      difficultyWeight: h.belowStudents * 3 + h.openRequests * 2 + h.ungradedStudents * 2,
    }))
    .sort((a, b) => b.difficultyWeight - a.difficultyWeight);

  const prefs: TeacherPreferences = state.preferences[teacherId] ?? {
    teacherId,
    involvementLevel: "on_demand",
    followedStudentIds: [],
    followedUnitIds: [],
    updatedAt: new Date().toISOString(),
  };

  return {
    classInfo: cls,
    summary: {
      studentCount,
      openRequestCount: reqsInClass.filter((r) => r.status === "open").length,
      avgProgressPct,
      avgCoveragePct,
      avgAttainmentScore,
      avgAttainmentLabel: bandLabel(bandForScore100(avgAttainmentScore)),
    },
    commonIssues,
    students,
    preferences: prefs,
  };
}

export class ClassroomRealtimeServer {
  private readonly store: ClassroomStore;
  private readonly demoState: LiveClassroomState;
  private readonly teachers: TeacherAccount[];
  private readonly server: Server;

  private constructor(store: ClassroomStore, teachers: TeacherAccount[]) {
    this.store = store;
    this.demoState = createDemoState();
    this.teachers = teachers;
    this.server = createServer((req, res) => {
      void this.handle(req, res).catch((err: unknown) => {
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
      });
    });
  }

  static async open(options: RealtimeServerOptions): Promise<ClassroomRealtimeServer> {
    const store = await ClassroomStore.open(options.dataFile);
    return new ClassroomRealtimeServer(store, options.teachers ?? DEFAULT_TEACHERS);
  }

  async listen(port: number, host = "0.0.0.0"): Promise<{ port: number; host: string; url: string }> {
    await new Promise<void>((resolve, reject) => {
      this.server.once("error", reject);
      this.server.listen(port, host, () => resolve());
    });
    const addr = this.server.address();
    const actualPort = typeof addr === "object" && addr ? addr.port : port;
    return { port: actualPort, host, url: `http://${host === "0.0.0.0" ? "127.0.0.1" : host}:${actualPort}` };
  }

  async close(): Promise<void> {
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    applyCors(request, response);
    if (request.method === "OPTIONS") {
      response.statusCode = 204;
      response.end();
      return;
    }
    const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "127.0.0.1"}`);
    const path = url.pathname;
    const method = request.method ?? "GET";

    if (method === "GET" && path === "/api/v1/health") {
      return sendJson(response, 200, { ok: true, service: "sketch-classroom-realtime" });
    }

    // ------------------- 学生端接口（不依赖教师在线，随时可离线自学） -------------------
    if (method === "POST" && path === "/api/v1/student/sync") {
      const body = await readJson(request);
      const classId = String(body["classId"] ?? "class-2026-a").trim() || "class-2026-a";
      const studentId = String(body["studentId"] ?? "").trim();
      const studentName = String(body["studentName"] ?? "未命名学生").trim() || "未命名学生";
      const homeworkId = String(body["homeworkId"] ?? randomUUID());
      if (!studentId) return sendJson(response, 400, { error: "缺少 studentId" });
      const studentToken = readStudentToken(request);
      const currentState = this.store.read();
      const access = checkStudentAccess(currentState, studentId, classId, studentToken);
      if (!access.ok) return sendJson(response, 403, { error: access.error });
      const existingHw = currentState.submissions.find((s) => s.homeworkId === homeworkId);
      if (existingHw && existingHw.studentId !== studentId) {
        return sendJson(response, 403, { error: "无权覆盖其他学生的作业记录。" });
      }
      const rawScore = body["score100"];
      const score100 = typeof rawScore === "number" && Number.isFinite(rawScore) ? Math.max(0, Math.min(100, Math.round(rawScore))) : null;
      const gradeStatus = body["gradeStatus"] === "ungraded" || score100 === null ? "ungraded" : "graded";
      const now = new Date().toISOString();
      const submission: StudentSubmission = {
        homeworkId,
        studentId,
        studentName,
        classId,
        unitId: String(body["unitId"] ?? "studio"),
        unitTitle: String(body["unitTitle"] ?? "01 走进画室"),
        lessonId: String(body["lessonId"] ?? ""),
        stepId: String(body["stepId"] ?? ""),
        stepTitle: String(body["stepTitle"] ?? ""),
        score100,
        gradeStatus,
        band: bandForScore100(score100),
        ungradedReason: typeof body["ungradedReason"] === "string" ? body["ungradedReason"] : null,
        terms: Array.isArray(body["terms"]) ? (body["terms"] as StudentSubmission["terms"]) : [],
        snapshotDataUrl: typeof body["snapshotDataUrl"] === "string" ? body["snapshotDataUrl"] : null,
        snapshotScopeNotice: "仅采集当前练习 Blender 3D 视口截图与本步评分明细",
        savedAt: typeof body["savedAt"] === "string" ? body["savedAt"] : now,
      };
      await this.store.mutate((draft) => {
        if (!draft.classes[classId]) draft.classes[classId] = { classId, className: classId };
        const prevStudent = draft.students[studentId];
        const boundToken = prevStudent?.studentToken || studentToken || undefined;
        draft.students[studentId] = {
          studentId,
          studentName,
          classId,
          lastActiveAt: now,
          ...(boundToken ? { studentToken: boundToken } : {}),
        };
        const idx = draft.submissions.findIndex((s) => s.homeworkId === homeworkId);
        if (idx >= 0) {
          // 保留既有教师复核记录与原始提交时间戳，防止延迟重试篡改 teacherReview 或打乱历史顺序
          const prev = draft.submissions[idx]!;
          draft.submissions[idx] = {
            ...prev,
            ...submission,
            savedAt: prev.savedAt,
            ...(prev.teacherReview ? { teacherReview: prev.teacherReview } : {}),
          };
        } else {
          draft.submissions.push(submission);
        }
      });
      return sendJson(response, 200, { ok: true, submission });
    }

    if (method === "POST" && path === "/api/v1/student/help-requests") {
      const body = await readJson(request);
      const classId = String(body["classId"] ?? "class-2026-a").trim() || "class-2026-a";
      const studentId = String(body["studentId"] ?? "").trim();
      const studentName = String(body["studentName"] ?? "未命名学生").trim() || "未命名学生";
      const message = String(body["message"] ?? "").trim();
      if (!studentId || !message) return sendJson(response, 400, { error: "请填写求助或复核说明。" });
      const studentToken = readStudentToken(request);
      const currentState = this.store.read();
      const access = checkStudentAccess(currentState, studentId, classId, studentToken);
      if (!access.ok) return sendJson(response, 403, { error: access.error });
      const clientRequestId =
        typeof body["clientRequestId"] === "string" && body["clientRequestId"].trim()
          ? body["clientRequestId"].trim()
          : null;
      if (clientRequestId) {
        const dup = currentState.helpRequests.find(
          (r) => r.studentId === studentId && r.clientRequestId === clientRequestId,
        );
        if (dup) {
          return sendJson(response, 200, { ok: true, request: dup, deduplicated: true });
        }
      }
      const now = new Date().toISOString();
      const rawScore = body["systemScore100"];
      const systemScore100 = typeof rawScore === "number" && Number.isFinite(rawScore) ? Math.round(rawScore) : null;
      const record: HelpRequestRecord = {
        requestId: randomUUID(),
        clientRequestId,
        classId,
        studentId,
        studentName,
        unitId: String(body["unitId"] ?? "studio"),
        unitTitle: String(body["unitTitle"] ?? ""),
        lessonId: String(body["lessonId"] ?? ""),
        stepId: String(body["stepId"] ?? ""),
        stepTitle: String(body["stepTitle"] ?? ""),
        homeworkId: typeof body["homeworkId"] === "string" ? body["homeworkId"] : null,
        kind: body["kind"] === "review" ? "review" : "help",
        status: "open",
        message,
        systemScore100,
        gradeStatus: body["gradeStatus"] === "ungraded" || systemScore100 === null ? "ungraded" : "graded",
        ungradedReason: typeof body["ungradedReason"] === "string" ? body["ungradedReason"] : null,
        snapshotDataUrl: typeof body["snapshotDataUrl"] === "string" ? body["snapshotDataUrl"] : null,
        consentAcknowledged: Boolean(body["consentAcknowledged"] ?? true),
        createdAt: now,
      };
      await this.store.mutate((draft) => {
        if (!draft.classes[classId]) draft.classes[classId] = { classId, className: classId };
        const prevStudent = draft.students[studentId];
        const boundToken = prevStudent?.studentToken || studentToken || undefined;
        draft.students[studentId] = {
          studentId,
          studentName,
          classId,
          lastActiveAt: now,
          ...(boundToken ? { studentToken: boundToken } : {}),
        };
        draft.helpRequests.push(record);
      });
      return sendJson(response, 201, { ok: true, request: record });
    }

    if (method === "GET" && path === "/api/v1/student/notifications") {
      const studentId = url.searchParams.get("studentId")?.trim() ?? "";
      const classId = url.searchParams.get("classId")?.trim() ?? "";
      if (!studentId) return sendJson(response, 400, { error: "缺少 studentId" });
      const studentToken = readStudentToken(request);
      const state = this.store.read();
      const access = checkStudentAccess(state, studentId, classId, studentToken);
      if (!access.ok) return sendJson(response, 403, { error: access.error });
      const list = state.notifications
        .filter((n) => n.studentId === studentId && (!classId || n.classId === classId))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      const reviews = state.submissions
        .filter((s) => s.studentId === studentId && (!classId || s.classId === classId) && s.teacherReview)
        .map((s) => ({ homeworkId: s.homeworkId, lessonId: s.lessonId, stepId: s.stepId, teacherReview: s.teacherReview }));
      return sendJson(response, 200, {
        notifications: list,
        unreadCount: list.filter((n) => !n.read).length,
        reviews,
      });
    }

    if (method === "POST" && path === "/api/v1/student/notifications/read") {
      const body = await readJson(request);
      const studentId = String(body["studentId"] ?? "").trim();
      const classId = String(body["classId"] ?? "").trim();
      const studentToken = readStudentToken(request);
      const access = checkStudentAccess(this.store.read(), studentId, classId, studentToken);
      if (!access.ok) return sendJson(response, 403, { error: access.error });
      const ids = Array.isArray(body["notificationIds"]) ? new Set(body["notificationIds"].map(String)) : null;
      await this.store.mutate((draft) => {
        for (const n of draft.notifications) {
          if (n.studentId === studentId && (!ids || ids.has(n.notificationId))) {
            n.read = true;
          }
        }
      });
      return sendJson(response, 200, { ok: true });
    }

    // ------------------- 教师端接口（严格鉴权 + 授权班级隔离 + 演示态零污染） -------------------
    if (path.startsWith("/api/v1/teacher/")) {
      const teacher = requireTeacher(request, this.teachers);
      if (!teacher) return sendJson(response, 401, { error: "教师身份未授权，请检查访问令牌。" });

      if (method === "GET" && path === "/api/v1/teacher/classes") {
        const liveState = this.store.read();
        const liveClasses = Object.values(liveState.classes)
          .filter((c) => teacher.authorizedClassIds.includes(c.classId))
          .map((c) => ({ ...c, mode: "live" as const }));
        const demoClasses = Object.values(this.demoState.classes)
          .filter((c) => teacher.authorizedClassIds.includes(c.classId))
          .map((c) => ({ ...c, mode: "demo" as const }));
        return sendJson(response, 200, {
          teacher: { teacherId: teacher.teacherId, teacherName: teacher.teacherName },
          classes: [...liveClasses, ...demoClasses],
        });
      }

      if (method === "GET" && path === "/api/v1/teacher/overview") {
        const mode = url.searchParams.get("mode") === "demo" ? "demo" : "live";
        const classId = url.searchParams.get("classId")?.trim() || (mode === "demo" ? "demo-2026-a" : teacher.authorizedClassIds[0] ?? "");
        if (!teacher.authorizedClassIds.includes(classId)) {
          return sendJson(response, 403, { error: "无权查看该班级的数据。" });
        }
        const state = mode === "demo" ? this.demoState : this.store.read();
        return sendJson(response, 200, {
          mode,
          teacher: { teacherId: teacher.teacherId, teacherName: teacher.teacherName },
          ...buildClassOverview(state, classId, teacher.teacherId),
        });
      }

      if (method === "PUT" && path === "/api/v1/teacher/preferences") {
        const body = await readJson(request);
        const mode = body["mode"] === "demo" ? "demo" : "live";
        const level = body["involvementLevel"];
        const involvementLevel = level === "observe" || level === "proactive" ? level : "on_demand";
        const pref: TeacherPreferences = {
          teacherId: teacher.teacherId,
          involvementLevel,
          followedStudentIds: Array.isArray(body["followedStudentIds"]) ? body["followedStudentIds"].map(String) : [],
          followedUnitIds: Array.isArray(body["followedUnitIds"]) ? body["followedUnitIds"].map(String) : [],
          updatedAt: new Date().toISOString(),
        };
        if (mode === "demo") {
          this.demoState.preferences[teacher.teacherId] = pref;
        } else {
          await this.store.mutate((draft) => {
            draft.preferences[teacher.teacherId] = pref;
          });
        }
        return sendJson(response, 200, { ok: true, preferences: pref });
      }

      if (method === "POST" && path === "/api/v1/teacher/feedback") {
        const body = await readJson(request);
        const mode = body["mode"] === "demo" ? "demo" : "live";
        const classId = String(body["classId"] ?? "").trim();
        const studentId = String(body["studentId"] ?? "").trim();
        const comment = String(body["comment"] ?? "").trim();
        if (!classId || !teacher.authorizedClassIds.includes(classId)) {
          return sendJson(response, 403, { error: "无权向该班级发送反馈。" });
        }
        if (!studentId || !comment) return sendJson(response, 400, { error: "请填写反馈指导内容。" });
        const targetState = mode === "demo" ? this.demoState : this.store.read();
        const targetStudent = targetState.students[studentId];
        if (targetStudent && targetStudent.classId !== classId) {
          return sendJson(response, 403, { error: "该学生不属于当前授权班级，拒绝跨班复核。" });
        }
        const rawScore = body["score100"];
        const score100 =
          typeof rawScore === "number" && Number.isFinite(rawScore)
            ? Math.max(0, Math.min(100, Math.round(rawScore)))
            : null;
        const requestId = typeof body["requestId"] === "string" ? body["requestId"] : null;
        const homeworkId = typeof body["homeworkId"] === "string" ? body["homeworkId"] : null;
        const now = new Date().toISOString();

        const applyFeedback = (draft: LiveClassroomState) => {
          let unitId = String(body["unitId"] ?? "studio");
          let unitTitle = String(body["unitTitle"] ?? "");
          let lessonId = String(body["lessonId"] ?? "");
          let stepId = String(body["stepId"] ?? "");
          let stepTitle = String(body["stepTitle"] ?? "");
          let targetHomeworkId = homeworkId;

          if (requestId) {
            const req = draft.helpRequests.find(
              (r) => r.requestId === requestId && r.classId === classId && r.studentId === studentId,
            );
            if (req) {
              req.status = "resolved";
              req.reply = {
                comment,
                score100,
                teacherId: teacher.teacherId,
                teacherName: teacher.teacherName,
                repliedAt: now,
              };
              unitId = req.unitId;
              unitTitle = req.unitTitle;
              lessonId = req.lessonId;
              stepId = req.stepId;
              stepTitle = req.stepTitle;
              targetHomeworkId = targetHomeworkId ?? req.homeworkId ?? null;
            }
          }
          if (targetHomeworkId) {
            const sub = draft.submissions.find(
              (s) => s.homeworkId === targetHomeworkId && s.classId === classId && s.studentId === studentId,
            );
            if (sub) {
              sub.teacherReview = {
                score100,
                comment,
                reviewedAt: now,
                teacherId: teacher.teacherId,
                teacherName: teacher.teacherName,
              };
              unitId = sub.unitId;
              unitTitle = sub.unitTitle;
              lessonId = sub.lessonId;
              stepId = sub.stepId;
              stepTitle = sub.stepTitle;
            }
          }
          const note: StudentNotification = {
            notificationId: randomUUID(),
            classId,
            studentId,
            requestId,
            homeworkId: targetHomeworkId,
            unitId,
            unitTitle,
            lessonId,
            stepId,
            stepTitle,
            teacherName: teacher.teacherName,
            comment,
            score100,
            createdAt: now,
            read: false,
          };
          draft.notifications.push(note);
          return note;
        };

        let notification: StudentNotification;
        if (mode === "demo") {
          // 演示数据仅改内存态，绝不落盘污染真实教学数据。
          notification = applyFeedback(this.demoState);
        } else {
          let created!: StudentNotification;
          await this.store.mutate((draft) => {
            created = applyFeedback(draft);
          });
          notification = created;
        }
        return sendJson(response, 200, { ok: true, notification });
      }
    }

    sendJson(response, 404, { error: "未找到对应接口。" });
  }
}
