import { useCallback, useEffect, useMemo, useState } from "react";

type GradeBand = "excellent" | "good" | "pass" | "below" | "ungraded";
type InvolvementLevel = "observe" | "on_demand" | "proactive";

interface ThreeMetrics {
  progressPct: number;
  attemptedSteps: number;
  attainmentScore: number | null;
  attainmentBand: GradeBand;
  attainmentLabel: string;
  coveragePct: number;
  gradedSteps: number;
  totalSteps: number;
}

interface StepItem {
  unitId: string;
  unitTitle: string;
  lessonId: string;
  stepId: string;
  stepTitle: string;
  homeworkId: string;
  score100: number | null;
  band: GradeBand;
  bandLabel: string;
  source: "teacher" | "auto" | "ungraded";
  latestUngraded: boolean;
  ungradedReason: string | null;
  attempts: number;
  savedAt: string;
  snapshotDataUrl: string | null;
  terms: Array<{ id: string; label?: string; hit: number; advice?: string }>;
  teacherReview: { score100?: number | null; comment: string; reviewedAt: string; teacherName: string } | null;
}

interface HelpRequestItem {
  requestId: string;
  studentId: string;
  studentName: string;
  unitId: string;
  unitTitle: string;
  lessonId: string;
  stepId: string;
  stepTitle: string;
  homeworkId?: string | null;
  kind: "help" | "review";
  status: "open" | "resolved";
  message: string;
  systemScore100: number | null;
  gradeStatus: "graded" | "ungraded";
  ungradedReason?: string | null;
  snapshotDataUrl?: string | null;
  createdAt: string;
  reply?: { comment: string; score100?: number | null; teacherName: string; repliedAt: string };
}

interface StudentItem {
  studentId: string;
  studentName: string;
  classId: string;
  lastActiveAt: string;
  metrics: ThreeMetrics;
  openRequestCount: number;
  belowCount: number;
  ungradedCount: number;
  steps: StepItem[];
  requests: HelpRequestItem[];
}

interface ClassOverviewData {
  mode: "live" | "demo";
  teacher: { teacherId: string; teacherName: string };
  classInfo: { classId: string; className: string };
  summary: {
    studentCount: number;
    openRequestCount: number;
    avgProgressPct: number;
    avgCoveragePct: number;
    avgAttainmentScore: number | null;
    avgAttainmentLabel: string;
  };
  commonIssues: Array<{
    unitId: string;
    unitTitle: string;
    lessonId: string;
    stepId: string;
    stepTitle: string;
    attemptedStudents: number;
    belowStudents: number;
    ungradedStudents: number;
    openRequests: number;
    avgScore: number | null;
  }>;
  students: StudentItem[];
  preferences: {
    involvementLevel: InvolvementLevel;
    followedStudentIds: string[];
    followedUnitIds: string[];
  };
}

interface ClassOption {
  classId: string;
  className: string;
  mode: "live" | "demo";
}

const DEFAULT_API = "http://127.0.0.1:47860";
const DEFAULT_TOKEN = "sketch-teacher-2026-a";

export function App() {
  const [serverUrl, setServerUrl] = useState(() => localStorage.getItem("sketch.admin.api") || DEFAULT_API);
  const [token, setToken] = useState(() => localStorage.getItem("sketch.admin.token") || DEFAULT_TOKEN);
  const [classes, setClasses] = useState<ClassOption[]>([]);
  const [selectedClassKey, setSelectedClassKey] = useState("live::class-2026-a");
  const [view, setView] = useState<"class" | "diagnosis">("class");
  const [data, setData] = useState<ClassOverviewData | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // 个体诊断状态
  const [filter, setFilter] = useState<"all" | "requests" | "below" | "ungraded" | "followed">("all");
  const [selectedStudentId, setSelectedStudentId] = useState<string>("");
  const [selectedHomeworkId, setSelectedHomeworkId] = useState<string>("");
  const [selectedRequestId, setSelectedRequestId] = useState<string>("");

  // 批复表单
  const [comment, setComment] = useState("");
  const [reviewScore, setReviewScore] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const [mode, classId] = useMemo(() => {
    const [m, id] = selectedClassKey.split("::");
    return [(m === "demo" ? "demo" : "live") as "live" | "demo", id || "class-2026-a"];
  }, [selectedClassKey]);

  const loadData = useCallback(async () => {
    setError("");
    const base = serverUrl.replace(/\/+$/, "");
    const headers = { Authorization: `Bearer ${token.trim()}` };
    try {
      const clsRes = await fetch(`${base}/api/v1/teacher/classes`, { headers });
      if (!clsRes.ok) {
        const body = (await clsRes.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || `授权失败 (${clsRes.status})`);
      }
      const clsJson = (await clsRes.json()) as { classes: ClassOption[] };
      setClasses(clsJson.classes);

      const ovRes = await fetch(
        `${base}/api/v1/teacher/overview?classId=${encodeURIComponent(classId)}&mode=${mode}`,
        { headers },
      );
      if (!ovRes.ok) {
        const body = (await ovRes.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || `读取班级数据失败 (${ovRes.status})`);
      }
      const ov = (await ovRes.json()) as ClassOverviewData;
      setData(ov);
      if (!selectedStudentId && ov.students.length > 0) {
        setSelectedStudentId(ov.students[0]!.studentId);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [serverUrl, token, classId, mode, selectedStudentId]);

  useEffect(() => {
    localStorage.setItem("sketch.admin.api", serverUrl);
    localStorage.setItem("sketch.admin.token", token);
    void loadData();
    const timer = window.setInterval(() => void loadData(), 6000);
    return () => window.clearInterval(timer);
  }, [loadData, serverUrl, token]);

  const filteredStudents = useMemo(() => {
    const list = data?.students ?? [];
    const followed = new Set(data?.preferences.followedStudentIds ?? []);
    return list.filter((s) => {
      if (filter === "requests") return s.openRequestCount > 0;
      if (filter === "below") return s.belowCount > 0;
      if (filter === "ungraded") return s.ungradedCount > 0;
      if (filter === "followed") return followed.has(s.studentId);
      return true;
    });
  }, [data, filter]);

  const currentStudent = useMemo(
    () => filteredStudents.find((s) => s.studentId === selectedStudentId) ?? filteredStudents[0] ?? null,
    [filteredStudents, selectedStudentId],
  );

  const activeRequest = useMemo(() => {
    if (!currentStudent) return null;
    return currentStudent.requests.find((r) => r.requestId === selectedRequestId)
      ?? currentStudent.requests.find((r) => r.status === "open")
      ?? null;
  }, [currentStudent, selectedRequestId]);

  const activeStep = useMemo(() => {
    if (!currentStudent) return null;
    if (selectedHomeworkId) {
      const hit = currentStudent.steps.find((s) => s.homeworkId === selectedHomeworkId);
      if (hit) return hit;
    }
    if (activeRequest?.homeworkId) {
      const hit = currentStudent.steps.find((s) => s.homeworkId === activeRequest.homeworkId);
      if (hit) return hit;
    }
    return currentStudent.steps[0] ?? null;
  }, [currentStudent, selectedHomeworkId, activeRequest]);

  async function savePreferences(patch: Partial<ClassOverviewData["preferences"]>) {
    if (!data) return;
    const next = { ...data.preferences, ...patch };
    const base = serverUrl.replace(/\/+$/, "");
    await fetch(`${base}/api/v1/teacher/preferences`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token.trim()}` },
      body: JSON.stringify({ mode, ...next }),
    });
    setNotice("参与度与关注范围已保存");
    void loadData();
  }

  async function toggleFollowStudent(studentId: string) {
    if (!data) return;
    const set = new Set(data.preferences.followedStudentIds);
    if (set.has(studentId)) set.delete(studentId);
    else set.add(studentId);
    await savePreferences({ followedStudentIds: [...set] });
  }

  async function submitFeedback() {
    if (!currentStudent || !comment.trim()) return;
    setSubmitting(true);
    setNotice("");
    setError("");
    const parsedScore = reviewScore.trim() === "" ? null : Number(reviewScore);
    try {
      const base = serverUrl.replace(/\/+$/, "");
      const res = await fetch(`${base}/api/v1/teacher/feedback`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token.trim()}` },
        body: JSON.stringify({
          mode,
          classId,
          studentId: currentStudent.studentId,
          requestId: activeRequest?.requestId ?? null,
          homeworkId: activeStep?.homeworkId ?? activeRequest?.homeworkId ?? null,
          unitId: activeStep?.unitId ?? activeRequest?.unitId ?? "studio",
          unitTitle: activeStep?.unitTitle ?? activeRequest?.unitTitle ?? "",
          lessonId: activeStep?.lessonId ?? activeRequest?.lessonId ?? "",
          stepId: activeStep?.stepId ?? activeRequest?.stepId ?? "",
          stepTitle: activeStep?.stepTitle ?? activeRequest?.stepTitle ?? "",
          score100: parsedScore !== null && Number.isFinite(parsedScore) ? parsedScore : null,
          comment: comment.trim(),
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || "发送反馈失败");
      }
      setComment("");
      setReviewScore("");
      setNotice(mode === "demo" ? "演示批复已生效（仅内存演示，不污染真实数据）" : "反馈与复核成绩已推送给学生");
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  }

  const followedSet = new Set(data?.preferences.followedStudentIds ?? []);

  return (
    <div className="admin-shell">
      <header className="admin-topbar">
        <div className="admin-brand">
          <h1>3D 光影画室 · 教师管理端</h1>
          <span className="mode-pill" data-mode={mode}>
            {mode === "demo" ? "独立演示数据（不污染真实数据）" : "真实课堂数据"}
          </span>
          {data?.teacher && <span style={{ color: "var(--muted)", fontSize: 13 }}>{data.teacher.teacherName}</span>}
        </div>

        <div className="admin-tabs">
          <button type="button" className={`btn${view === "class" ? " is-active" : ""}`} onClick={() => setView("class")}>
            班级全景
          </button>
          <button type="button" className={`btn${view === "diagnosis" ? " is-active" : ""}`} onClick={() => setView("diagnosis")}>
            个体诊断 {data && data.summary.openRequestCount > 0 ? `(${data.summary.openRequestCount})` : ""}
          </button>
        </div>

        <div className="admin-controls">
          <select
            aria-label="切换授权班级"
            value={selectedClassKey}
            onChange={(e) => {
              setSelectedClassKey(e.target.value);
              setSelectedStudentId("");
              setSelectedHomeworkId("");
              setSelectedRequestId("");
            }}
          >
            {classes.length > 0 ? (
              classes.map((c) => (
                <option key={`${c.mode}::${c.classId}`} value={`${c.mode}::${c.classId}`}>
                  {c.mode === "demo" ? `[演示] ${c.className}` : c.className}
                </option>
              ))
            ) : (
              <>
                <option value="live::class-2026-a">2026 素描实验班（真实课堂）</option>
                <option value="demo::demo-2026-a">[演示] 演示班 · 2026 秋季素描 1 班</option>
              </>
            )}
          </select>
          <input
            aria-label="协作服务地址"
            value={serverUrl}
            onChange={(e) => setServerUrl(e.target.value)}
            placeholder="http://服务器IP:47860"
            style={{ width: 175 }}
          />
          <input
            aria-label="教师授权令牌"
            type="password"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="教师令牌"
            style={{ width: 130 }}
          />
          <button type="button" className="btn" onClick={() => void loadData()}>刷新</button>
        </div>
      </header>

      <main className="admin-main">
        {error && <div className="status-banner is-error" role="alert">{error}</div>}
        {notice && <div className="status-banner" role="status">{notice}</div>}

        {data && view === "class" && (
          <>
            <section className="metrics-grid" aria-label="班级三维指标">
              <div className="metric-card">
                <small>班级平均学习进度（已尝试步骤占比）</small>
                <strong>{data.summary.avgProgressPct}%</strong>
              </div>
              <div className="metric-card">
                <small>教学目标达成度（已评价步骤均分）</small>
                <strong>
                  {data.summary.avgAttainmentScore === null
                    ? "暂无法评价"
                    : `${data.summary.avgAttainmentScore} 分 · ${data.summary.avgAttainmentLabel}`}
                </strong>
              </div>
              <div className="metric-card">
                <small>评价覆盖率（有效评价步骤占比）</small>
                <strong>{data.summary.avgCoveragePct}%</strong>
              </div>
              <div className="metric-card">
                <small>待回应求助 / 复核（学生总数 {data.summary.studentCount}）</small>
                <strong>{data.summary.openRequestCount} 条</strong>
              </div>
            </section>

            <section className="panel-card">
              <h2>共性教学难点排行（按尚未达成、暂无法评价与求助频次）</h2>
              {data.commonIssues.length === 0 ? (
                <p style={{ color: "var(--muted)", margin: 0 }}>当前班级尚无学生提交记录；可在右上角切换到「[演示] 演示班」预览典型课堂场景。</p>
              ) : (
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>单元与步骤</th>
                      <th>尝试人数</th>
                      <th>尚未达成 (&lt;60)</th>
                      <th>暂无法评价</th>
                      <th>待回应求助</th>
                      <th>步骤均分</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.commonIssues.map((item) => (
                      <tr key={`${item.lessonId}::${item.stepId}`} onClick={() => { setFilter("all"); setView("diagnosis"); }}>
                        <td><strong>{item.unitTitle}</strong> · {item.stepTitle || item.stepId}</td>
                        <td>{item.attemptedStudents}</td>
                        <td style={{ color: item.belowStudents ? "var(--below)" : undefined }}>{item.belowStudents}</td>
                        <td style={{ color: item.ungradedStudents ? "var(--ungraded)" : undefined }}>{item.ungradedStudents}</td>
                        <td>{item.openRequests}</td>
                        <td>{item.avgScore === null ? "暂无法评价" : `${item.avgScore} 分`}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>

            <section className="panel-card">
              <h2>班级学生全景（点击任意学生进入个体诊断）</h2>
              {data.students.length === 0 ? (
                <p style={{ color: "var(--muted)", margin: 0 }}>暂无学生加入当前真实班级。</p>
              ) : (
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>学生</th>
                      <th>学习进度</th>
                      <th>教学目标达成度</th>
                      <th>评价覆盖率</th>
                      <th>待回应求助/复核</th>
                      <th>关注</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.students.map((s) => (
                      <tr
                        key={s.studentId}
                        onClick={() => {
                          setSelectedStudentId(s.studentId);
                          setSelectedHomeworkId("");
                          setSelectedRequestId("");
                          setView("diagnosis");
                        }}
                      >
                        <td><strong>{s.studentName}</strong></td>
                        <td>{s.metrics.progressPct}%（{s.metrics.attemptedSteps}/{s.metrics.totalSteps}）</td>
                        <td>
                          <span className="band-badge" data-band={s.metrics.attainmentBand}>
                            {s.metrics.attainmentScore === null ? "暂无法评价" : `${s.metrics.attainmentScore} 分 · ${s.metrics.attainmentLabel}`}
                          </span>
                        </td>
                        <td>{s.metrics.coveragePct}%（{s.metrics.gradedSteps}/{s.metrics.totalSteps}）</td>
                        <td>{s.openRequestCount > 0 ? `${s.openRequestCount} 条待回应` : "—"}</td>
                        <td>
                          <button
                            type="button"
                            className="btn"
                            onClick={(e) => {
                              e.stopPropagation();
                              void toggleFollowStudent(s.studentId);
                            }}
                          >
                            {followedSet.has(s.studentId) ? "★ 已关注" : "☆ 关注"}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
          </>
        )}

        {data && view === "diagnosis" && (
          <section className="diagnosis-grid" aria-label="个体诊断三栏工作台">
            {/* 左栏：筛选、参与度设置与学生队列 */}
            <aside className="col-card">
              <div style={{ marginBottom: 10 }}>
                <label style={{ display: "block", fontSize: 12, color: "var(--muted)", marginBottom: 4 }}>
                  教师参与程度
                </label>
                <select
                  style={{ width: "100%", height: 32, borderRadius: 6, border: "1px solid var(--line)", padding: "0 8px" }}
                  value={data.preferences.involvementLevel}
                  onChange={(e) => void savePreferences({ involvementLevel: e.target.value as InvolvementLevel })}
                >
                  <option value="observe">仅观察进度</option>
                  <option value="on_demand">按需回应求助与复核</option>
                  <option value="proactive">主动跟进尚未达成与卡顿</option>
                </select>
              </div>

              <div className="filter-chips">
                {([
                  ["all", "全部"],
                  ["requests", "求助/复核"],
                  ["below", "尚未达成"],
                  ["ungraded", "暂无法评价"],
                  ["followed", "已关注"],
                ] as const).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    className={`btn${filter === key ? " is-active" : ""}`}
                    onClick={() => setFilter(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="student-list">
                {filteredStudents.map((s) => (
                  <button
                    key={s.studentId}
                    type="button"
                    className={`student-item${currentStudent?.studentId === s.studentId ? " is-selected" : ""}`}
                    onClick={() => {
                      setSelectedStudentId(s.studentId);
                      setSelectedHomeworkId("");
                      setSelectedRequestId("");
                    }}
                  >
                    <div className="student-item-top">
                      <strong>{s.studentName}</strong>
                      <span className="band-badge" data-band={s.metrics.attainmentBand}>
                        {s.metrics.attainmentScore === null ? "暂无法评价" : `${s.metrics.attainmentScore}分`}
                      </span>
                    </div>
                    <div className="student-item-meta">
                      <span>进度 {s.metrics.progressPct}%</span>
                      <span>覆盖 {s.metrics.coveragePct}%</span>
                      {s.openRequestCount > 0 && <span style={{ color: "var(--below)", fontWeight: 600 }}>待回应 {s.openRequestCount}</span>}
                    </div>
                  </button>
                ))}
                {filteredStudents.length === 0 && <p style={{ color: "var(--muted)", fontSize: 13 }}>当前筛选下暂无学生。</p>}
              </div>
            </aside>

            {/* 中栏：个体三维指标与各步骤成绩卡 */}
            <section className="col-card">
              {currentStudent ? (
                <>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
                    <h2 style={{ margin: 0 }}>{currentStudent.studentName} · 学习与成果诊断</h2>
                    <button type="button" className="btn" onClick={() => void toggleFollowStudent(currentStudent.studentId)}>
                      {followedSet.has(currentStudent.studentId) ? "★ 取消关注" : "☆ 加入关注"}
                    </button>
                  </div>
                  <div className="metrics-grid" style={{ gridTemplateColumns: "repeat(3, 1fr)", marginBottom: 12 }}>
                    <div className="metric-card">
                      <small>学习进度</small>
                      <strong>{currentStudent.metrics.progressPct}%</strong>
                    </div>
                    <div className="metric-card">
                      <small>目标达成度</small>
                      <strong>
                        {currentStudent.metrics.attainmentScore === null
                          ? "暂无法评价"
                          : `${currentStudent.metrics.attainmentScore}分 · ${currentStudent.metrics.attainmentLabel}`}
                      </strong>
                    </div>
                    <div className="metric-card">
                      <small>评价覆盖率</small>
                      <strong>{currentStudent.metrics.coveragePct}%</strong>
                    </div>
                  </div>

                  {currentStudent.requests.length > 0 && (
                    <div style={{ marginBottom: 12 }}>
                      <strong style={{ fontSize: 13 }}>求助与复核记录</strong>
                      <div className="step-cards">
                        {currentStudent.requests.map((req) => (
                          <button
                            key={req.requestId}
                            type="button"
                            className={`step-card${activeRequest?.requestId === req.requestId ? " is-selected" : ""}`}
                            onClick={() => {
                              setSelectedRequestId(req.requestId);
                              if (req.homeworkId) setSelectedHomeworkId(req.homeworkId);
                            }}
                          >
                            <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                              <strong>{req.kind === "review" ? "申请复核" : "遇到困难"}</strong>
                              <span style={{ fontSize: 12, color: req.status === "open" ? "var(--below)" : "var(--excellent)" }}>
                                {req.status === "open" ? "待回应" : "已回复"}
                              </span>
                            </div>
                            <div style={{ fontSize: 12, color: "var(--muted)" }}>{req.unitTitle} · {req.stepTitle}</div>
                            <div style={{ fontSize: 12, marginTop: 4 }}>{req.message}</div>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <strong style={{ fontSize: 13 }}>各步骤作业成果（点击查看快照与复核）</strong>
                  <div className="step-cards">
                    {currentStudent.steps.map((step) => (
                      <button
                        key={step.homeworkId}
                        type="button"
                        className={`step-card${activeStep?.homeworkId === step.homeworkId ? " is-selected" : ""}`}
                        onClick={() => setSelectedHomeworkId(step.homeworkId)}
                      >
                        <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                          <span style={{ fontSize: 12, color: "var(--muted)" }}>{step.unitTitle}</span>
                          <span className="band-badge" data-band={step.band}>
                            {step.score100 === null ? "暂无法评价" : `${step.score100}分 · ${step.bandLabel}`}
                          </span>
                        </div>
                        <strong style={{ display: "block", fontSize: 13 }}>{step.stepTitle || step.stepId}</strong>
                        <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 4 }}>
                          尝试 {step.attempts} 次 · {step.source === "teacher" ? "教师复核生效" : step.source === "auto" ? "系统评价" : "待复核"}
                        </div>
                      </button>
                    ))}
                  </div>
                </>
              ) : (
                <p style={{ color: "var(--muted)" }}>请从左栏选择一名学生。</p>
              )}
            </section>

            {/* 右栏：现场复盘、快照与教师批复 */}
            <aside className="col-card">
              <h2 style={{ margin: "0 0 10px", fontSize: 15 }}>现场复盘与教师指导</h2>
              {currentStudent && (activeStep || activeRequest) ? (
                <>
                  <div className="snapshot-box">
                    {(activeRequest?.snapshotDataUrl || activeStep?.snapshotDataUrl) ? (
                      <img src={(activeRequest?.snapshotDataUrl || activeStep?.snapshotDataUrl)!} alt="学生练习视口快照" />
                    ) : (
                      <span style={{ color: "#aaa", fontSize: 12 }}>本次记录未附带视口快照</span>
                    )}
                  </div>
                  <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 8 }}>
                    仅采集本次练习 Blender 3D 视口截图与本步评分明细
                  </div>

                  {activeRequest && (
                    <div style={{ padding: 10, background: "#f8f5ef", borderRadius: 6, marginBottom: 10 }}>
                      <strong style={{ fontSize: 13 }}>
                        学生{activeRequest.kind === "review" ? "复核申请" : "求助留言"}：
                      </strong>
                      <p style={{ margin: "4px 0 0", fontSize: 13 }}>{activeRequest.message}</p>
                      {activeRequest.reply && (
                        <p style={{ margin: "6px 0 0", fontSize: 12, color: "var(--excellent)" }}>
                          已回复：{activeRequest.reply.comment}
                          {typeof activeRequest.reply.score100 === "number" ? `（复核分 ${activeRequest.reply.score100} 分）` : ""}
                        </p>
                      )}
                    </div>
                  )}

                  {activeStep && (
                    <div style={{ fontSize: 13, marginBottom: 10 }}>
                      <div>
                        当前生效：{" "}
                        <span className="band-badge" data-band={activeStep.band}>
                          {activeStep.score100 === null ? "暂无法评价" : `${activeStep.score100} 分 · ${activeStep.bandLabel}`}
                        </span>
                        {activeStep.latestUngraded && activeStep.score100 !== null && (
                          <span style={{ marginLeft: 6, fontSize: 12, color: "var(--ungraded)" }}>
                            （最新作品暂无法评价，当前沿用历史有效成绩）
                          </span>
                        )}
                      </div>
                      {activeStep.ungradedReason && (
                        <p style={{ margin: "6px 0", color: "var(--ungraded)", fontSize: 12 }}>{activeStep.ungradedReason}</p>
                      )}
                      {activeStep.terms.length > 0 && (
                        <ul style={{ margin: "6px 0", paddingLeft: 18, fontSize: 12, color: "var(--muted)" }}>
                          {activeStep.terms.map((t) => (
                            <li key={t.id}>
                              {t.label || t.id}：{Math.round(t.hit * 100)}%{t.advice ? ` — ${t.advice}` : ""}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}

                  <div className="feedback-form">
                    <textarea
                      aria-label="教师文字指导"
                      placeholder="填写给学生的具体改进建议或复核认可说明…"
                      value={comment}
                      onChange={(e) => setComment(e.target.value)}
                    />
                    <div className="feedback-row">
                      <label htmlFor="review-score" style={{ fontSize: 12, color: "var(--muted)" }}>
                        人工复核分（可选 0–100）
                      </label>
                      <input
                        id="review-score"
                        type="number"
                        min={0}
                        max={100}
                        placeholder="留空不改分"
                        value={reviewScore}
                        onChange={(e) => setReviewScore(e.target.value)}
                      />
                    </div>
                    <button
                      type="button"
                      className="btn-primary"
                      disabled={submitting || !comment.trim()}
                      onClick={() => void submitFeedback()}
                    >
                      {submitting ? "正在发送…" : "发送反馈与复核结果"}
                    </button>
                  </div>
                </>
              ) : (
                <p style={{ color: "var(--muted)", fontSize: 13 }}>选择左侧学生或中间的练习卡片以查看现场快照与批复。</p>
              )}
            </aside>
          </section>
        )}
      </main>
    </div>
  );
}
