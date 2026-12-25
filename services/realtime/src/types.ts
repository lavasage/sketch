export type GradeStatus = "graded" | "ungraded";
export type GradeBand = "excellent" | "good" | "pass" | "below" | "ungraded";
export type InvolvementLevel = "observe" | "on_demand" | "proactive";
export type HelpKind = "help" | "review";
export type HelpStatus = "open" | "resolved";

export interface TeacherReviewPayload {
  score100?: number | null;
  comment: string;
  reviewedAt: string;
  teacherId: string;
  teacherName: string;
}

export interface SubmissionTerm {
  id: string;
  label?: string;
  hit: number;
  advice?: string;
}

export interface StudentSubmission {
  homeworkId: string;
  studentId: string;
  studentName: string;
  classId: string;
  unitId: string;
  unitTitle: string;
  lessonId: string;
  stepId: string;
  stepTitle: string;
  score100: number | null;
  gradeStatus: GradeStatus;
  band: GradeBand;
  ungradedReason?: string | null;
  terms: SubmissionTerm[];
  /** 仅采集当前练习的 Blender 视口截图（Data URL 或受控相对路径），绝不采集整机屏幕或个人目录。 */
  snapshotDataUrl?: string | null;
  snapshotScopeNotice?: string;
  savedAt: string;
  teacherReview?: TeacherReviewPayload;
}

export interface HelpRequestRecord {
  requestId: string;
  clientRequestId?: string | null;
  classId: string;
  studentId: string;
  studentName: string;
  unitId: string;
  unitTitle: string;
  lessonId: string;
  stepId: string;
  stepTitle: string;
  homeworkId?: string | null;
  kind: HelpKind;
  status: HelpStatus;
  message: string;
  systemScore100: number | null;
  gradeStatus: GradeStatus;
  ungradedReason?: string | null;
  snapshotDataUrl?: string | null;
  /** 学生明确知情确认仅采集当前练习视口截图与本步评分明细。 */
  consentAcknowledged: boolean;
  createdAt: string;
  reply?: {
    comment: string;
    score100?: number | null;
    teacherId: string;
    teacherName: string;
    repliedAt: string;
  };
}

export interface StudentNotification {
  notificationId: string;
  classId: string;
  studentId: string;
  requestId?: string | null;
  homeworkId?: string | null;
  unitId: string;
  unitTitle: string;
  lessonId: string;
  stepId: string;
  stepTitle: string;
  teacherName: string;
  comment: string;
  score100?: number | null;
  createdAt: string;
  read: boolean;
}

export interface TeacherPreferences {
  teacherId: string;
  involvementLevel: InvolvementLevel;
  followedStudentIds: string[];
  followedUnitIds: string[];
  updatedAt: string;
}

export interface TeacherAccount {
  teacherId: string;
  teacherName: string;
  token: string;
  authorizedClassIds: string[];
}

export interface ThreeMetrics {
  progressPct: number;
  attemptedSteps: number;
  attainmentScore: number | null;
  attainmentBand: GradeBand;
  attainmentLabel: string;
  coveragePct: number;
  gradedSteps: number;
  totalSteps: number;
}

export interface LiveClassroomState {
  classes: Record<string, { classId: string; className: string }>;
  students: Record<
    string,
    { studentId: string; studentName: string; classId: string; lastActiveAt: string; studentToken?: string }
  >;
  submissions: StudentSubmission[];
  helpRequests: HelpRequestRecord[];
  notifications: StudentNotification[];
  preferences: Record<string, TeacherPreferences>;
}
