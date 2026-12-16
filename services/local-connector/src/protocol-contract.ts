/** Shared Sketch × Blender wire contract. Runtime checks are in protocol.ts. */

export const TEMPLATE_ID = "light" as const;

export const TEMPLATE_VERSION = 1 as const;

/** 连接器与插件回执使用的错误码；数组本身也是运行时白名单。 */
export const ERROR_CODES = [
  "invalid_request", "unsupported_command", "session_required", "origin_forbidden",
  "extension_unpaired", "pairing_code_invalid", "template_not_found", "attempt_not_found",
  "command_not_found", "submission_not_found", "frame_not_found", "homework_not_found",
  "homework_image_not_found", "session_not_target", "target_ambiguous", "target_offline",
  "extension_outdated", "selection_required", "selection_in_use", "request_conflict",
  "extension_busy", "attempt_not_connected", "receipt_conflict", "version_mismatch",
  "rate_limited", "blender_unavailable", "storage_failed", "different_project",
  "object_missing", "duplicate_role", "edit_in_progress", "unsaved_changes",
  "execution_unknown", "save_failed", "viewport_missing", "answer_not_found",
  "frame_unavailable", "creation_adjustment", "annotation_adjustment",
  "annotation_frame_expired", "startup_timeout",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export type BrowserCommandType =
  "open_exercise" | "select_key_light" | "read_scene" | "capture_view";

export type CommandType = BrowserCommandType | "save_submission";

export type AttemptState =
  | "created"
  | "opening"
  | "connected"
  | "disconnected"
  | "different_project"
  | "error"
  | "submitted";

export type CommandState = "queued" | "running" | "succeeded" | "failed";

export type BlenderState =
  "unconfigured" | "picking" | "ready" | "incompatible" | "starting" | "running";

export type ExtensionState = "unpaired" | "online" | "offline" | "incompatible";

export type RoleTag = "key-light" | "camera-main" | "shape-cube" | "shape-sphere";

interface TemplateIdentity {
  templateId: typeof TEMPLATE_ID;
  templateVersion: typeof TEMPLATE_VERSION;
}

interface AttemptIdentity extends TemplateIdentity {
  sessionId: string;
  attemptId: string;
}

export interface ProtocolErrorBody {
  code: ErrorCode;
  message: string;
}

/** 与 schema 一致：位置和缩放是三元数组，不是对象。 */
export type Vec3 = [number, number, number];

/** Blender 的 [w, x, y, z]，比较姿态时 q 与 -q 等价。 */
export type Quaternion = [number, number, number, number];

export interface WorldTransform {
  location: Vec3;
  rotationQuaternion: Quaternion;
  scale: Vec3;
}

/** 相机景深读数（协议 v0.3 增量）。 */
export interface CameraDofReadback {
  enabled: boolean;
  focus: string | null;
  aperture: number;
}

/** 相机内参（协议 v0.2 增量）：判分用它把静物投到画框上，不靠渲染比对。 */
export interface CameraIntrinsics {
  /** 焦距，毫米。 */
  lens: number;
  /** 传感器宽度，毫米；Blender 默认 36。 */
  sensorWidth: number;
  /** 画幅比例（宽／高）。 */
  aspect: number;
  /** Blender 实际取景界限。透视为斜率，正交为相机空间长度。 */
  projection?: { type: "PERSP" | "ORTHO"; min: [number, number]; max: [number, number] };
  /** 景深开关、对焦角色与光圈。 */
  dof?: CameraDofReadback;
}

/** 灯光参数读数（协议 v0.3 增量）。 */
export interface LightReadback {
  type: string;
  energy: number;
  color: Vec3;
  size: number;
  location?: Vec3;
  direction?: Vec3;
}

/** 原理化材质四项教学旋钮（协议 v0.3 增量）。 */
export interface MaterialReadback {
  /** 色彩选择器的线性 HSV 明度。 */
  value: number;
  roughness: number;
  metallic: number;
  transmission: number;
}

/** 物体的真实轴对齐包围盒（世界或相对台面坐标）。 */
export interface BoundsReadback {
  min: Vec3;
  max: Vec3;
}

export interface Snapshot extends AttemptIdentity {
  capturedAt: string;
  objects: Record<"camera-main", WorldTransform> &
    Partial<Record<"key-light" | "shape-cube" | "shape-sphere", WorldTransform>>;
  /** 场景相机的内参；v0.2 起随快照下发，老快照没有这一段。 */
  cameras?: Record<string, CameraIntrinsics>;
  added?: AddedObject[];
  outside?: Array<Pick<AddedObject, "name" | "location" | "bounds" | "renderVisible" | "tableLocation">
    & Partial<Pick<AddedObject, "dimensions" | "role">>
    & { primitive?: string }>;
  /** 台面中心（工作区底面）。学生物体的相对坐标 = 世界坐标 − 这个原点。 */
  tableOrigin?: Vec3;
  /** 场景灯光参数（按角色或灯光名索引）。 */
  lights?: Record<string, LightReadback>;
  /** 当前 3D 视口投影模式（PERSP／ORTHO／CAMERA）。 */
  viewport?: NonNullable<ViewState["viewPerspective"]>;
  /** 当前 3D 视口朝向四元数。 */
  viewportRotation?: Quaternion;
  /** 当前 3D 视口是否接近前／右／顶视图。 */
  viewportCardinal?: "front" | "side" | "top" | "other";
  orthographicSubjectVisible?: boolean;
  perspectiveSubjectVisible?: boolean;
  verticalPointVisible?: boolean;
  /** 相机与当前视口的夹角（度）。 */
  cameraAlignDeg?: number;
  studioObservation?: StudioObservation;
}

export interface StudioObservation {
  objects: Array<{ role: string; name: string }>;
  selectedRole: string | null;
  wallRightVisible?: boolean;
}

export const primitives = ["cube", "uv_sphere", "cylinder", "cone", "unknown"] as const;

export type AddedPrimitive = (typeof primitives)[number] | `asset-${string}`;

export interface AddedObject {
  name: string;
  primitive: AddedPrimitive;
  role: string | null;
  parent?: string | null;
  location: Vec3;
  /** 相对台面中心的位置。没有台面原点的旧快照不带这一段。 */
  tableLocation?: Vec3;
  rotationDeg: Vec3;
  dimensions: Vec3;
  bounds?: BoundsReadback;
  tableBounds?: BoundsReadback;
  renderVisible?: boolean;
  mesh?: {
    vertexCount: number;
    faceCount: number;
    profile: number[];
    bevelled: boolean;
    leftSpine?: boolean;
    recessedRim?: boolean;
    smooth?: boolean;
  };
  material?: MaterialReadback;
  edges?: Array<[Vec3, Vec3]>;
}

export interface AttemptView extends AttemptIdentity {
  /** 请求里给的关卡 ID；省略时不下发。 */
  lessonId?: string;
  /** 这份副本属于哪个单元。三份老副本的 `templateId` 都是 `light`，靠它区分。 */
  unit?: "light" | "studio" | "composition" | "perspective" | "material" | "space" | "creation";
  state: AttemptState;
  initialSnapshot: Snapshot | null;
  submissionId: string | null;
  problem: ProtocolErrorBody | null;
  /** 这份练习里学生「拍一张」过的观察位置，按回执顺序；v0.2 起下发。 */
  views?: ViewRecord[];
}

export interface ExtensionDocument {
  /** 该插件在 Blender 主线程切换文件前复核未保存作品，包括尚未命名的文件。 */
  protectsPersonalWork?: boolean;
  /** 当前实际打开的 .blend 绝对路径；未保存的空白项目为 null。 */
  path: string | null;
  template: TemplateIdentity | null;
}

type GuideRole = { role: string; primitive: string; location: number[] };
type GuideShape = GuideRole & { dimensions: number[] };

export type SceneGuide =
  | { kind: "lamp"; radius: number; objects: GuideShape[] }
  | { kind: "placement"; objects: (GuideShape & { radius: number })[] }
  | { kind: "structure"; objects: (GuideShape & { radius?: number; profile?: number[]; allowEditedMesh?: boolean })[];
      bindRoles?: boolean }
  | { kind: "layers"; objects: (GuideRole & { region: number[]; allowAssets: boolean })[] };

/** 扩展实际收到的指令形状。保存提交带托管制品路径，检查带视口图落盘路径。 */
export interface ExtensionCommandView extends AttemptIdentity {
  commandId: string;
  leaseId: string;
  leaseExpiresAt: string;
  type: CommandType;
  exercisePath: string;
  practiceLessonId?: "studio-02-identify" | "studio-01-walk-around" | "space-05-finish" | "creation-01";
  stepId?: string;
  creationRenderPath?: string;
  creationProjectPath?: string;
  artifactPath?: string;
  lessonId?: string;
  sceneGuide?: SceneGuide;
  intentId?: string | string[];
  /** 只读检查时给出：扩展把视口图写到这个路径，回执里报回来。 */
  framePath?: string;
  annotationCapture?: true;
  renderPath?: string;
}

/** 扩展回报的一张视口图。连接器只认自己指定的那个路径。 */
export interface FrameReport {
  path: string;
  width: number;
  height: number;
  bytes: number;
  captureMs: number;
  /** 实机截图的取图方式：区域截图／整窗裁切。 */
  source?: FrameSource;
  /** ok：原图；fallback：退了一级仍拿到原图；unavailable 不出 frame，另走 frameState。 */
  status?: FrameStatus;
  reason?: string | null;
  viewport?: { x: number; y: number; width: number; height: number };
  annotationRegions?: AnnotationRegions;
}

export interface AnnotationRegions {
  columns: number;
  rows: number;
  tiles: string;
}

export interface FrameAnnotation {
  frameId: string;
  marks: Array<{
    label: string;
    kind: "point" | "rect";
    at: [number, number];
    size?: [number, number];
  }>;
}

export type FrameSource = "viewport_area" | "viewport_window_crop";

export type FrameStatus = "ok" | "fallback" | "unavailable";

/** 截图没能出图时的状态回执：网页据此显示「重新截图」，不静默丢图。 */
export interface FrameState {
  status: FrameStatus;
  reason: string | null;
  source?: FrameSource | null;
}

/** 扩展心跳里带的窗口实测状态。字段缺一眼就当没报，不许猜。 */
export interface WindowReport {
  revision?: number;
  hwnd: number;
  pid: number;
  visible: boolean;
  minimized: boolean;
  foreground: boolean;
  onScreen: boolean;
  rect: { x: number; y: number; w: number; h: number } | null;
  failure: string | null;
}

/**
 * 「拍一张」读回的学生视口状态（协议 v0.2 第 6 节）。
 *
 * 只描述观察位置，不带场景内容：`viewLocation` 是视口旋转中心，眼睛在它沿视图 +Z
 * 退 `viewDistance` 的位置——与 `tools/score-frame.mjs` 的 `viewEye` 同口径。
 */
export interface ViewState {
  viewRotation: Quaternion;
  viewLocation: Vec3;
  viewDistance: number;
  /** 视口当时是透视／正交／相机视图；判分不用，给学生画面留个来历。 */
  viewPerspective?: "PERSP" | "ORTHO" | "CAMERA";
}

/** 连接器留档的一次观察：回执 ID + 视口状态。 */
export interface ViewRecord extends ViewState {
  /** 「拍一张」指令 ID，也就是这次观察的回执 ID；按它去重。 */
  commandId: string;
  capturedAt: string;
}

// ----------------------------------------------------------------- 会话归属 v0.2 第 8 节

/**
 * 扩展上报的会话身份（第 8 节增量，三个字段都可省略）。
 *
 * - `extensionSession`：每个 Blender 进程启动时随机生成一个 UUID，这一次运行里不变。
 *   它是「哪扇窗口」的唯一凭据，连接器靠它把指令、回执与能力事件归到同一个目标。
 * - `addonVersion`：内存里实际加载的插件版本，用来判断这扇窗口会不会做「拍一张」。
 *
 * 老插件两个都不发，连接器按旧协议单窗口解析（见 `layer` 的 null 分支）。
 */
export interface ExtensionIdentity {
  extensionSession: string | null;
  addonVersion: string | null;
  hostPid?: number | null;
}

// ----------------------------------------------------------------- 选定窗口 v0.2 第 9 节

/**
 * 「谁在被使用」与「谁还活着」分开之后的三种状态（第 9.5 节）。
 *
 * `waiting`：还没有选定窗口（或选定被清掉），网页显示两个入口；
 * `selected_online`：选定窗口在线，可以拍照、检查；
 * `selected_offline`：选定窗口掉线，**不自动改派**给别的窗口。
 */
export type SelectionState = "waiting" | "selected_online" | "selected_offline";

export interface SelectionView {
  state: SelectionState;
  sessionId: string | null;
  addonVersion: string | null;
  lastSeenAt: string | null;
  document: { name: string | null; exerciseOpen: boolean };
  captureView: boolean;
}

/** 候选窗口只作诊断：网页据此显示「本机还连着几扇窗口」，永远不拿来接管。 */
export interface SelectionCandidateView {
  sessionId: string;
  addonVersion: string | null;
  lastSeenAt: string;
  documentName?: string | null;
}

/**
 * 「接入此窗口」的请求体（第 9.3 节）。
 *
 * 与 `extension/pair` 的差别：没有短码，靠本机登记找到连接器；`extensionSession`
 * 与 `instanceId` 都必填——接入的前提是连接器能把这扇窗口认出来。
 */
export interface AttachRequest extends ExtensionIdentity {
  instanceId: string;
  extensionSession: string;
  blenderVersion: string;
  document: ExtensionDocument;
  confirm: boolean;
}

// ----------------------------------------------------------------- 能力账本 v0.2

/**
 * 一条能力事件：学生在实练里真的用了某项原生操作。
 *
 * 只带能力 ID、时间与「是否开启一个操作段」，**不带任何场景内容**——
 * 姿态、坐标、画面都不上传，账本只回答「用过没有」。
 */
export interface CapabilityEvent {
  /** 去重用；扩展重发同一批时不会重复计数。 */
  eventId: string;
  capabilityId: string;
  at: string;
  startsStep: boolean;
}

/**
 * 网页归档一条作业时报的字段（协议 v0.2 第 7 节）。
 *
 * 只报「哪一次检查、多少分、归到哪一关」，**不带任何画面**：图片由连接器按
 * `commandId` 从本机检查图里另存一份。`lessonId` 可省略，省略时按这份练习自己的关卡。
 * `terms` 是 P0-25 的判分项明细，可省略；省略即为没有明细的作业。
 */
export interface HomeworkBody {
  homeworkId: string;
  commandId: string;
  lessonId?: string;
  score: number;
  stars?: number;
  passed: boolean;
  terms?: HomeworkTerm[];
  /** 单步检查的步骤。省略表示整关作业。 */
  stepId?: string;
  annotation?: FrameAnnotation;
}

/**
 * 一条判分项得分（P0-25，Leader 2026-11-20 批准）。
 *
 * 只报「哪一项、得几分」，**不做知识点映射**：映射由网页按课程知识树做，连接器只负责
 * 原样落库与读回。`id` 与关卡配置 `scoring.terms[].id` 同名（如 `cover`、`tip-band`）。
 * `weight` 是可选展示信息，网页算总权重时已用过，存下来只为讲评时能显示。
 */
export interface HomeworkTerm {
  id: string;
  hit: number;
  weight?: number;
  label?: string;
  advice?: string;
}

export interface AnswerIdentity {
  questionId: string;
  unitId: string;
}

export type AnswerBody = AnswerIdentity &
  (
    | { kind: "look" | "transfer"; choice: number; answer: number }
    | { kind: "predict"; choice: number }
    | { kind: "reflect"; text: string; selfCheck: number[] }
  );
