/**
 * Sketch × Blender 本机协议的类型与校验。
 * v0.2 是现行传输版本，v0.3 的课程场景读数作为可选增量。
 * 机读定义见 docs/local-blender/schema-v0.2.json 与 schema-v0.3.json。
 */

export const PROTOCOL_VERSION = "0.2" as const;
/**
 * 旧扩展仍可能报告 0.1，已保存的旧数据和原有指令仍按兼容格式读取。
 */
export const ACCEPTED_PROTOCOL_VERSIONS = ["0.1", "0.2"] as const;
export type AcceptedProtocolVersion = (typeof ACCEPTED_PROTOCOL_VERSIONS)[number];
export const TEMPLATE_ID = "light" as const;
export const TEMPLATE_VERSION = 1 as const;
export const API_PREFIX = "/local-blender/v1";

/** 连接器错误码，与现行机读定义的 error.code 枚举一致。 */
export type ErrorCode =
  | "invalid_request"
  | "unsupported_command"
  | "session_required"
  | "origin_forbidden"
  | "extension_unpaired"
  | "pairing_code_invalid"
  | "template_not_found"
  | "attempt_not_found"
  | "command_not_found"
  | "submission_not_found"
  | "frame_not_found"
  | "homework_not_found"
  | "homework_image_not_found"
  | "session_not_target"
  | "target_ambiguous"
  | "target_offline"
  | "extension_outdated"
  | "selection_required"
  | "selection_in_use"
  | "request_conflict"
  | "extension_busy"
  | "attempt_not_connected"
  | "receipt_conflict"
  | "version_mismatch"
  | "rate_limited"
  | "blender_unavailable"
  | "storage_failed"
  | "different_project"
  | "object_missing"
  | "duplicate_role"
  | "edit_in_progress"
  | "unsaved_changes"
  | "execution_unknown"
  | "save_failed"
  | "viewport_missing"
  | "answer_not_found"
  | "frame_unavailable"
  | "creation_adjustment"
  | "annotation_adjustment"
  | "annotation_frame_expired"
  | "startup_timeout";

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

export interface Snapshot {
  sessionId: string;
  attemptId: string;
  templateId: typeof TEMPLATE_ID;
  templateVersion: typeof TEMPLATE_VERSION;
  capturedAt: string;
  objects: Record<"camera-main", WorldTransform> &
    Partial<Record<"key-light" | "shape-cube" | "shape-sphere", WorldTransform>>;
  /** 场景相机的内参；v0.2 起随快照下发，老快照没有这一段。 */
  cameras?: Record<string, CameraIntrinsics>;
  added?: AddedObject[];
  outside?: Array<{
    name: string;
    location: Vec3;
    primitive?: string;
    dimensions?: Vec3;
    bounds?: BoundsReadback;
    renderVisible?: boolean;
    tableLocation?: Vec3;
    role?: string | null;
  }>;
  /** 台面中心（工作区底面）。学生物体的相对坐标 = 世界坐标 − 这个原点。 */
  tableOrigin?: Vec3;
  /** 场景灯光参数（按角色或灯光名索引）。 */
  lights?: Record<string, LightReadback>;
  /** 当前 3D 视口投影模式（PERSP／ORTHO／CAMERA）。 */
  viewport?: "PERSP" | "ORTHO" | "CAMERA";
  /** 当前 3D 视口朝向四元数。 */
  viewportRotation?: Quaternion;
  /** 当前 3D 视口是否接近前／右／顶视图。 */
  viewportCardinal?: "front" | "side" | "top" | "other";
  orthographicSubjectVisible?: boolean;
  /** 相机与当前视口的夹角（度）。 */
  cameraAlignDeg?: number;
  studioObservation?: StudioObservation;
}

interface StudioObservation {
  objects: Array<{ role: string; name: string }>;
  selectedRole: string | null;
  wallRightVisible?: boolean;
}

const primitives = ["cube", "uv_sphere", "cylinder", "cone", "unknown"] as const;
type AddedPrimitive = (typeof primitives)[number] | `asset-${string}`;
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

export interface AttemptView {
  sessionId: string;
  attemptId: string;
  templateId: typeof TEMPLATE_ID;
  templateVersion: typeof TEMPLATE_VERSION;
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

export interface StatusView {
  protocolVersion: typeof PROTOCOL_VERSION;
  blender: { state: BlenderState; version: string | null; problem: ProtocolErrorBody | null };
  extension: {
    state: ExtensionState;
    protectsPersonalWork?: boolean;
    lastSeenAt: string | null;
    problem: ProtocolErrorBody | null;
  };
  attempt: AttemptView | null;
}

export interface ExtensionDocument {
  /** 该插件在 Blender 主线程切换文件前复核未保存作品，包括尚未命名的文件。 */
  protectsPersonalWork?: boolean;
  /** 当前实际打开的 .blend 绝对路径；未保存的空白项目为 null。 */
  path: string | null;
  template: { templateId: typeof TEMPLATE_ID; templateVersion: typeof TEMPLATE_VERSION } | null;
}

/** 携带错误码与 HTTP 状态的一次性拒绝。 */
export class ProtocolError extends Error {
  readonly status: number;
  readonly code: ErrorCode;

  constructor(status: number, code: ErrorCode, message: string) {
    super(message);
    this.status = status;
    this.code = code;
    this.name = "ProtocolError";
  }

  toBody(): ProtocolErrorBody {
    return { code: this.code, message: this.message };
  }
}

/** 协议枚举之外的状态（405 等），只在 HTTP 层出现，不进入协议体。 */ export class HttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
    this.name = "HttpError";
  }
}

export function reject(status: number, message: string): never {
  throw new HttpError(status, message);
}

export function fail(status: number, code: ErrorCode, message: string): never {
  throw new ProtocolError(status, code, message);
}

/** 扩展实际收到的指令形状。保存提交带托管制品路径，检查带视口图落盘路径。 */
export interface ExtensionCommandView {
  sessionId: string;
  attemptId: string;
  templateId: typeof TEMPLATE_ID;
  templateVersion: typeof TEMPLATE_VERSION;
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
  goalGhost?: { roles: string[] };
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

export function parseAnnotationRegions(value: unknown): AnnotationRegions | undefined {
  if (!isPlainObject(value)) return undefined;
  const { columns, rows, tiles } = value;
  if (
    typeof columns !== "number" || !Number.isInteger(columns) || columns < 1 || columns > 128 ||
    typeof rows !== "number" || !Number.isInteger(rows) || rows < 1 || rows > 128 ||
    typeof tiles !== "string" || tiles.length !== columns * rows || !/^[0-4]+$/.test(tiles)
  ) return undefined;
  return { columns, rows, tiles };
}

export function parseStepId(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !/^[a-z][a-z0-9-]{0,63}$/.test(value)) {
    fail(400, "invalid_request", "没有找到这个练习步骤。");
  }
  return value;
}

export type FrameSource = "viewport_area" | "viewport_window_crop";
export type FrameStatus = "ok" | "fallback" | "unavailable";

/** 截图没能出图时的状态回执：网页据此显示「重新截图」，不静默丢图。 */
export interface FrameState {
  status: FrameStatus;
  reason: string | null;
  source?: FrameSource | null;
}

const frameSources: readonly FrameSource[] = ["viewport_area", "viewport_window_crop"];
const frameStatuses: readonly FrameStatus[] = ["ok", "fallback", "unavailable"];

export function parseFrameState(value: unknown): FrameState | null {
  if (!isPlainObject(value)) return null;
  const status = value["status"];
  if (typeof status !== "string" || !(frameStatuses as readonly string[]).includes(status)) {
    return null;
  }
  const reason = value["reason"];
  const source = value["source"];
  return {
    status: status as FrameStatus,
    reason: typeof reason === "string" && reason !== "" ? reason : null,
    source:
      typeof source === "string" && (frameSources as readonly string[]).includes(source)
        ? (source as FrameSource)
        : null,
  };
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

export function parseWindowReport(value: unknown): WindowReport | null {
  if (!isPlainObject(value)) return null;
  const flag = (key: string) => value[key] === true;
  const hwnd = value["hwnd"];
  if (typeof hwnd !== "number" || !Number.isFinite(hwnd)) return null;
  const rectValue = value["rect"];
  const rect = isPlainObject(rectValue)
    ? {
        x: Math.round(Number(rectValue["x"])),
        y: Math.round(Number(rectValue["y"])),
        w: Math.round(Number(rectValue["w"])),
        h: Math.round(Number(rectValue["h"])),
      }
    : null;
  return {
    hwnd: Math.round(hwnd),
    ...(typeof value["revision"] === "number" && Number.isSafeInteger(value["revision"])
      ? { revision: value["revision"] }
      : {}),
    pid: typeof value["pid"] === "number" ? Math.round(value["pid"] as number) : 0,
    visible: flag("visible"),
    minimized: flag("minimized"),
    foreground: flag("foreground"),
    onScreen: flag("onScreen"),
    rect: rect !== null && [rect.x, rect.y, rect.w, rect.h].every(Number.isFinite) ? rect : null,
    failure: typeof value["failure"] === "string" && value["failure"] !== "" ? (value["failure"] as string) : null,
  };
}

export function parseFrameReport(value: unknown): FrameReport {
  if (!isPlainObject(value)) fail(400, "invalid_request", "回执里的 frame 形状不对。");
  const path = value["path"];
  const width = value["width"];
  const height = value["height"];
  const bytes = value["bytes"];
  const captureMs = value["captureMs"];
  if (typeof path !== "string" || path === "") {
    fail(400, "invalid_request", "视口图的 path 不能为空。");
  }
  for (const [name, item] of [
    ["width", width],
    ["height", height],
    ["bytes", bytes],
  ] as const) {
    if (typeof item !== "number" || !Number.isInteger(item) || item <= 0) {
      fail(400, "invalid_request", `视口图的 ${name} 必须是正整数。`);
    }
  }
  if (typeof captureMs !== "number" || !Number.isFinite(captureMs) || captureMs < 0) {
    fail(400, "invalid_request", "视口图的 captureMs 必须是非负数。");
  }
  const source = value["source"];
  const status = value["status"];
  const reason = value["reason"];
  const viewport = isPlainObject(value["viewport"])
    ? {
        x: Math.round(Number(value["viewport"]["x"])),
        y: Math.round(Number(value["viewport"]["y"])),
        width: Math.round(Number(value["viewport"]["width"])),
        height: Math.round(Number(value["viewport"]["height"])),
      }
    : undefined;
  const annotationRegions = parseAnnotationRegions(value["annotationRegions"]);
  return {
    path,
    width: width as number,
    height: height as number,
    bytes: bytes as number,
    captureMs,
    ...(typeof source === "string" && (frameSources as readonly string[]).includes(source)
      ? { source: source as FrameSource }
      : {}),
    ...(typeof status === "string" && (frameStatuses as readonly string[]).includes(status)
      ? { status: status as FrameStatus }
      : {}),
    ...(typeof reason === "string" && reason !== "" ? { reason } : {}),
    ...(viewport ? { viewport } : {}),
    ...(annotationRegions ? { annotationRegions } : {}),
  };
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

const viewPerspectives = ["PERSP", "ORTHO", "CAMERA"] as const;

/** 校验扩展回报的视口状态；四元数与距离都要能用，宁缺毋滥。 */
export function parseViewState(value: unknown): ViewState {
  if (!isPlainObject(value)) fail(400, "invalid_request", "回执里的 view 形状不对。");
  const rotation = value["viewRotation"];
  const location = value["viewLocation"];
  const distance = value["viewDistance"];
  if (!isQuaternion(rotation)) fail(400, "invalid_request", "view.viewRotation 必须是四元数。");
  if (!isVec3(location)) fail(400, "invalid_request", "view.viewLocation 必须是三元数组。");
  if (typeof distance !== "number" || !Number.isFinite(distance) || distance <= 0) {
    fail(400, "invalid_request", "view.viewDistance 必须是正数。");
  }
  const perspective = value["viewPerspective"];
  if (
    perspective !== undefined &&
    !(viewPerspectives as readonly unknown[]).includes(perspective)
  ) {
    fail(400, "invalid_request", "view.viewPerspective 只能是 PERSP、ORTHO 或 CAMERA。");
  }
  const view: ViewState = {
    viewRotation: rotation,
    viewLocation: location,
    viewDistance: distance,
  };
  if (perspective !== undefined) {
    view.viewPerspective = perspective as NonNullable<ViewState["viewPerspective"]>;
  }
  return view;
}

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/; /** `C:\dir\file.blend` 或 `C:/dir/file.blend`，与 schema 的 managedWindowsFilePath 一致。 */
const managedPathPattern = /^[A-Za-z]:[\\/].+\.blend$/;
const versionPattern = /^[0-9]+\.[0-9]+\.[0-9]+$/;
const isoDateTimePattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;
const pairingCodePattern = /^[0-9]{6}$/;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && uuidPattern.test(value);
}

export function isManagedWindowsPath(value: unknown): value is string {
  if (typeof value !== "string") return false;
  if (value.length < 8 || value.length > 1024) return false;
  return managedPathPattern.test(value);
}

export function isSemanticVersion(value: unknown): value is string {
  return typeof value === "string" && versionPattern.test(value);
}

export function isIsoDateTime(value: unknown): value is string {
  if (typeof value !== "string" || !isoDateTimePattern.test(value)) return false;
  return !Number.isNaN(Date.parse(value));
}

export function isPairingCode(value: unknown): value is string {
  return typeof value === "string" && pairingCodePattern.test(value);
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

export function parseExtensionIdentity(body: Record<string, unknown>): ExtensionIdentity {
  const session = body["extensionSession"];
  if (session !== undefined && !isUuid(session)) {
    fail(400, "invalid_request", "字段 extensionSession 必须是 UUID。");
  }
  const addonVersion = body["addonVersion"];
  if (addonVersion !== undefined && !isSemanticVersion(addonVersion)) {
    fail(400, "invalid_request", "字段 addonVersion 必须是 x.y.z。");
  }
  const rawPid = body["hostPid"];
  if (
    rawPid !== undefined &&
    rawPid !== null &&
    (typeof rawPid !== "number" || !Number.isInteger(rawPid) || rawPid <= 0)
  ) {
    fail(400, "invalid_request", "字段 hostPid 必须是正整数。");
  }
  return {
    extensionSession: typeof session === "string" ? session : null,
    addonVersion: typeof addonVersion === "string" ? addonVersion : null,
    ...(typeof rawPid === "number" ? { hostPid: rawPid } : {}),
  };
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
export interface AttachRequest {
  instanceId: string;
  extensionSession: string;
  addonVersion: string | null;
  hostPid?: number | null;
  blenderVersion: string;
  document: ExtensionDocument;
  confirm: boolean;
}

/**
 * 校验接入请求。`instanceId` 与 `extensionSession` 必填：没有会话就没法说清
 * 「接的是哪一扇」，宁可让面板报错也不要认错窗口。
 */
export function parseAttachRequest(value: unknown): AttachRequest {
  const body = asBody(value);
  if (!isAcceptedProtocolVersion(body["protocolVersion"])) {
    fail(426, "version_mismatch", "扩展协议版本与本机连接器不一致。");
  }
  const instanceId = body["instanceId"];
  if (!isUuid(instanceId)) fail(400, "invalid_request", "字段 instanceId 必须是 UUID。");
  const session = body["extensionSession"];
  if (!isUuid(session)) {
    fail(400, "invalid_request", "字段 extensionSession 必须是 UUID。");
  }
  const addonVersion = body["addonVersion"];
  if (addonVersion !== undefined && !isSemanticVersion(addonVersion)) {
    fail(400, "invalid_request", "字段 addonVersion 必须是 x.y.z。");
  }
  const blenderVersion = body["blenderVersion"];
  if (!isSemanticVersion(blenderVersion)) {
    fail(400, "invalid_request", "字段 blenderVersion 必须是 x.y.z。");
  }
  if (!isSupportedBlenderSeries(blenderVersion)) {
    fail(426, "version_mismatch", `课堂需要 Blender 4.5.x，扩展报告 ${blenderVersion}。`);
  }
  const confirm = body["confirm"];
  if (confirm !== undefined && typeof confirm !== "boolean") {
    fail(400, "invalid_request", "字段 confirm 必须是布尔值。");
  }
  const rawPid = body["hostPid"];
  if (
    rawPid !== undefined &&
    rawPid !== null &&
    (typeof rawPid !== "number" || !Number.isInteger(rawPid) || rawPid <= 0)
  ) {
    fail(400, "invalid_request", "字段 hostPid 必须是正整数。");
  }
  return {
    instanceId,
    extensionSession: session,
    addonVersion: typeof addonVersion === "string" ? addonVersion : null,
    ...(typeof rawPid === "number" ? { hostPid: rawPid } : {}),
    blenderVersion,
    document: parseExtensionDocument(body["document"]),
    confirm: confirm === true,
  };
}

/** 扩展报的当前文档：路径可以省略为空文档，但形状必须对。 */
export function parseExtensionDocument(value: unknown): ExtensionDocument {
  if (!isPlainObject(value)) fail(400, "invalid_request", "字段 document 必须是对象。");
  const rawPath = value["path"];
  let path: string | null;
  if (rawPath === null || rawPath === undefined) path = null;
  else if (isManagedWindowsPath(rawPath)) path = rawPath;
  else fail(400, "invalid_request", "document.path 必须是 Windows 绝对路径或 null。");

  const template = value["template"];
  const guard = value["protectsPersonalWork"] === true ? { protectsPersonalWork: true } : {};
  if (template === null || template === undefined) return { path, template: null, ...guard };
  if (!isPlainObject(template)) {
    fail(400, "invalid_request", "document.template 必须是对象或 null。");
  }
  if (template["templateId"] !== TEMPLATE_ID || template["templateVersion"] !== TEMPLATE_VERSION) {
    fail(400, "invalid_request", "document.template 不是合法的课堂模板身份。");
  }
  return { path, template: { templateId: TEMPLATE_ID, templateVersion: TEMPLATE_VERSION }, ...guard };
}

/** 课堂支持的 Blender 系列；与 `blender.ts` 的探测口径一致。 */
export function isSupportedBlenderSeries(version: string): boolean {
  return version.startsWith("4.5.");
}

/** 能用「拍一张」的最低插件版本；更老的窗口会被要求升级，而不是被当成可拍摄。 */
export const CAPTURE_VIEW_MIN_VERSION = "0.2.2";
/** 比较 x.y.z；只认数字段，够用。 */
export function compareVersions(left: string, right: string): number {
  const a = left.split(".").map((part) => Number(part));
  const b = right.split(".").map((part) => Number(part));
  for (let index = 0; index < 3; index += 1) {
    const diff = (a[index] ?? 0) - (b[index] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export function supportsCaptureView(version: string | null): boolean {
  return version !== null && compareVersions(version, CAPTURE_VIEW_MIN_VERSION) >= 0;
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 取出请求体对象；不是 JSON 对象时按 invalid_request 拒绝。 */
export function asBody(value: unknown): Record<string, unknown> {
  if (!isPlainObject(value)) fail(400, "invalid_request", "请求体必须是 JSON 对象。");
  return value;
}

export function requireUuid(body: Record<string, unknown>, field: string): string {
  const value = body[field];
  if (!isUuid(value)) fail(400, "invalid_request", `字段 ${field} 必须是 UUID。`);
  return value;
}

/** 网页能排的全部指令。启动日志打出来，装错连接器时一眼能看出少了哪条。 */
export const BROWSER_COMMAND_TYPES: readonly BrowserCommandType[] = [
  "open_exercise",
  "select_key_light",
  "read_scene",
  "capture_view",
];

const browserCommandTypes: readonly CommandType[] = BROWSER_COMMAND_TYPES;

export function isBrowserCommandType(value: unknown): value is BrowserCommandType {
  return typeof value === "string" && (browserCommandTypes as readonly string[]).includes(value);
}

export function isCommandType(value: unknown): value is CommandType {
  return value === "save_submission" || isBrowserCommandType(value);
}

/** 只有这些角色标签能出现在快照里。 */
export const roleTags: readonly RoleTag[] = [
  "key-light",
  "camera-main",
  "shape-cube",
  "shape-sphere",
];

export function isVec3(value: unknown): value is Vec3 {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    value.every((item) => typeof item === "number" && Number.isFinite(item))
  );
}

export function isQuaternion(value: unknown): value is Quaternion {
  return (
    Array.isArray(value) &&
    value.length === 4 &&
    value.every((item) => typeof item === "number" && Number.isFinite(item))
  );
}

export function isWorldTransform(value: unknown): value is WorldTransform {
  if (!isPlainObject(value)) return false;
  return (
    isVec3(value["location"]) && isVec3(value["scale"]) && isQuaternion(value["rotationQuaternion"])
  );
}

/**
 * 校验扩展回传的快照：身份三元组必须与所在尝试一致，四个角色必须齐备。
 * 快照是课堂证据，宁可拒绝也不要接受缺角色的场景。
 */
export function parseSnapshot(value: unknown, lessonId?: string): Snapshot {
  if (!isPlainObject(value)) fail(400, "invalid_request", "快照必须是对象。");
  const objects = value["objects"];
  if (!isPlainObject(objects)) fail(400, "invalid_request", "快照缺少 objects。");
  const added = parseAddedObjects(value["added"]);
  const outside = parseOutsideObjects(value["outside"]);
  const studioObservation = parseStudioObservation(value["studioObservation"]);
  const captured: Partial<Record<RoleTag, WorldTransform>> = {};
  for (const role of roleTags) {
    if (lessonId === "creation-01" && role === "key-light" && objects[role] === undefined) continue;
    if (
      added !== undefined &&
      (role === "shape-cube" || role === "shape-sphere") &&
      objects[role] === undefined
    )
      continue;
    if (!isWorldTransform(objects[role])) {
      fail(400, "invalid_request", `快照缺少角色 ${role} 的世界变换。`);
    }
    captured[role] = objects[role];
  }
  if (!isUuid(value["sessionId"])) fail(400, "invalid_request", "快照 sessionId 无效。");
  if (!isUuid(value["attemptId"])) fail(400, "invalid_request", "快照 attemptId 无效。");
  if (value["templateId"] !== TEMPLATE_ID) fail(400, "invalid_request", "快照 templateId 无效。");
  if (value["templateVersion"] !== TEMPLATE_VERSION) {
    fail(400, "invalid_request", "快照 templateVersion 无效。");
  }
  if (!isIsoDateTime(value["capturedAt"])) {
    fail(400, "invalid_request", "快照 capturedAt 必须是 UTC 时间。");
  }
  const cameras = parseCameras(value["cameras"]);
  const tableOrigin = value["tableOrigin"];
  if (tableOrigin !== undefined && !isVec3(tableOrigin)) {
    fail(400, "invalid_request", "快照 tableOrigin 必须是三维坐标。");
  }
  const lights = parseLights(value["lights"]);
  const viewport = value["viewport"];
  if (viewport !== undefined && !(viewPerspectives as readonly unknown[]).includes(viewport)) {
    fail(400, "invalid_request", "快照 viewport 只能是 PERSP、ORTHO 或 CAMERA。");
  }
  const viewportRotation = value["viewportRotation"];
  if (viewportRotation !== undefined && !isQuaternion(viewportRotation)) {
    fail(400, "invalid_request", "快照 viewportRotation 必须是四元数。");
  }
  const viewportCardinal = value["viewportCardinal"];
  const orthographicSubjectVisible = value["orthographicSubjectVisible"];
  if (orthographicSubjectVisible !== undefined && typeof orthographicSubjectVisible !== "boolean") {
    fail(400, "invalid_request", "快照中的正交视口可见状态必须是布尔值。");
  }
  const cardinals = ["front", "side", "top", "other"] as const;
  if (
    viewportCardinal !== undefined &&
    !(cardinals as readonly unknown[]).includes(viewportCardinal)
  ) {
    fail(400, "invalid_request", "快照 viewportCardinal 无效。");
  }
  const cameraAlignDeg = value["cameraAlignDeg"];
  if (
    cameraAlignDeg !== undefined &&
    (typeof cameraAlignDeg !== "number" || !Number.isFinite(cameraAlignDeg) || cameraAlignDeg < 0)
  ) {
    fail(400, "invalid_request", "快照 cameraAlignDeg 必须是非负数。");
  }
  return {
    sessionId: value["sessionId"],
    attemptId: value["attemptId"],
    templateId: TEMPLATE_ID,
    templateVersion: TEMPLATE_VERSION,
    capturedAt: value["capturedAt"],
    objects: captured as Snapshot["objects"],
    ...(cameras === undefined ? {} : { cameras }),
    ...(added === undefined ? {} : { added }),
    ...(outside === undefined ? {} : { outside }),
    ...(tableOrigin === undefined ? {} : { tableOrigin }),
    ...(lights === undefined ? {} : { lights }),
    ...(viewport === undefined ? {} : { viewport: viewport as NonNullable<Snapshot["viewport"]> }),
    ...(viewportRotation === undefined ? {} : { viewportRotation }),
    ...(orthographicSubjectVisible === undefined ? {} : { orthographicSubjectVisible }),
    ...(viewportCardinal === undefined
      ? {}
      : { viewportCardinal: viewportCardinal as NonNullable<Snapshot["viewportCardinal"]> }),
    ...(cameraAlignDeg === undefined ? {} : { cameraAlignDeg }),
    ...(studioObservation === undefined ? {} : { studioObservation }),
  };
}

function parseLights(value: unknown): Record<string, LightReadback> | undefined {
  if (value === undefined) return undefined;
  if (!isPlainObject(value)) fail(400, "invalid_request", "快照的 lights 段必须是对象。");
  const lights: Record<string, LightReadback> = {};
  for (const [id, raw] of Object.entries(value)) {
    if (!isPlainObject(raw)) fail(400, "invalid_request", `灯光 ${id} 的读数不是对象。`);
    const { type, energy, color, size, location, direction } = raw;
    if (
      typeof type !== "string" ||
      !type ||
      typeof energy !== "number" ||
      !Number.isFinite(energy) ||
      !isVec3(color) ||
      typeof size !== "number" ||
      !Number.isFinite(size)
    ) {
      fail(400, "invalid_request", `灯光 ${id} 的类型、强度、颜色或大小无效。`);
    }
    if (location !== undefined && !isVec3(location)) {
      fail(400, "invalid_request", `灯光 ${id} 的位置无效。`);
    }
    if (direction !== undefined && !isVec3(direction)) {
      fail(400, "invalid_request", `灯光 ${id} 的朝向无效。`);
    }
    lights[id] = {
      type,
      energy,
      color,
      size,
      ...(location === undefined ? {} : { location }),
      ...(direction === undefined ? {} : { direction }),
    };
  }
  return lights;
}

function parseBounds(value: unknown): BoundsReadback | undefined {
  if (value === undefined) return undefined;
  if (!isPlainObject(value) || !isVec3(value["min"]) || !isVec3(value["max"])) {
    fail(400, "invalid_request", "物体包围盒必须包含三维 min 与 max。");
  }
  return { min: value["min"], max: value["max"] };
}

function parseMaterialReadback(value: unknown): MaterialReadback | undefined {
  if (value === undefined) return undefined;
  if (!isPlainObject(value)) fail(400, "invalid_request", "材质读数必须是对象。");
  const { value: val, roughness, metallic, transmission } = value;
  for (const [key, item] of [
    ["value", val],
    ["roughness", roughness],
    ["metallic", metallic],
    ["transmission", transmission],
  ] as const) {
    if (typeof item !== "number" || !Number.isFinite(item)) {
      fail(400, "invalid_request", `材质读数的 ${key} 必须是有限数字。`);
    }
  }
  return {
    value: val as number,
    roughness: roughness as number,
    metallic: metallic as number,
    transmission: transmission as number,
  };
}

function parseEdges(value: unknown): Array<[Vec3, Vec3]> | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) fail(400, "invalid_request", "added 项的 edges 必须是数组。");
  return value.map((segment) => {
    if (
      !Array.isArray(segment) ||
      segment.length !== 2 ||
      !isVec3(segment[0]) ||
      !isVec3(segment[1])
    ) {
      fail(400, "invalid_request", "edges 的每条棱必须是两个三维端点。");
    }
    return [segment[0], segment[1]];
  });
}

function parseStudioObservation(value: unknown): StudioObservation | undefined {
  if (value === undefined) return undefined;
  if (!isPlainObject(value) || !Array.isArray(value["objects"])) {
    fail(400, "invalid_request", "认一认必须提供台上静物清单。");
  }
  const roles = new Set(["shape-cube", "shape-sphere", "shape-cylinder", "shape-cone"]);
  const objects = value["objects"].map((item): StudioObservation["objects"][number] => {
    if (
      !isPlainObject(item) ||
      typeof item["role"] !== "string" ||
      !roles.delete(item["role"]) ||
      typeof item["name"] !== "string" ||
      !item["name"].trim()
    ) {
      fail(400, "invalid_request", "台上静物的名称或角色无效。");
    }
    return { role: item["role"], name: item["name"] };
  });
  const selectedRole = value["selectedRole"];
  if (
    selectedRole !== null &&
    (typeof selectedRole !== "string" || !objects.some(({ role }) => role === selectedRole))
  ) {
    fail(400, "invalid_request", "当前点选对象不在台上静物清单。");
  }
  const wallRightVisible = value["wallRightVisible"];
  if (wallRightVisible !== undefined && typeof wallRightVisible !== "boolean") {
    fail(400, "invalid_request", "右墙显隐读数必须是布尔值。");
  }
  return {
    objects,
    selectedRole,
    ...(wallRightVisible === undefined ? {} : { wallRightVisible }),
  };
}

function parseOutsideObjects(value: unknown): Snapshot["outside"] {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) fail(400, "invalid_request", "快照的 outside 段必须是数组。");
  return value.map((item) => {
    if (
      !isPlainObject(item) ||
      typeof item["name"] !== "string" ||
      !item["name"] ||
      !isVec3(item["location"])
    ) {
      fail(400, "invalid_request", "区域外物体必须有名称和位置。");
    }
    const primitive = item["primitive"];
    const dimensions = item["dimensions"];
    const bounds = parseBounds(item["bounds"]);
    const renderVisible = item["renderVisible"];
    const tableLocation = item["tableLocation"];
    const role = item["role"];
    return {
      name: item["name"],
      location: item["location"],
      ...(typeof primitive === "string" ? { primitive } : {}),
      ...(isVec3(dimensions) ? { dimensions } : {}),
      ...(bounds ? { bounds } : {}),
      ...(typeof renderVisible === "boolean" ? { renderVisible } : {}),
      ...(isVec3(tableLocation) ? { tableLocation } : {}),
      ...(typeof role === "string" || role === null ? { role } : {}),
    };
  });
}

function parseAddedObjects(value: unknown): AddedObject[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) fail(400, "invalid_request", "快照的 added 段必须是数组。");
  const assigned = new Set<string>();
  return value.map((item) => {
    if (!isPlainObject(item)) fail(400, "invalid_request", "added 项必须是网格对象。");
    const {
      name,
      primitive,
      role,
      parent,
      location,
      tableLocation,
      rotationDeg,
      dimensions,
      bounds,
      tableBounds,
      renderVisible,
      mesh,
      material,
      edges,
    } = item;
    if (tableLocation !== undefined && !isVec3(tableLocation)) {
      fail(400, "invalid_request", "added 项的台面相对坐标无效。");
    }
    if (parent !== undefined && parent !== null && typeof parent !== "string") {
      fail(400, "invalid_request", "added 项的 parent 必须是角色名或 null。");
    }
    if (renderVisible !== undefined && typeof renderVisible !== "boolean") {
      fail(400, "invalid_request", "added 项的渲染显隐读数无效。");
    }
    if (
      typeof name !== "string" ||
      !name ||
      (!primitives.includes(primitive as (typeof primitives)[number]) &&
        (typeof primitive !== "string" || !/^asset-[a-z][a-z0-9-]{0,56}$/.test(primitive))) ||
      (role !== null &&
        (typeof role !== "string" ||
          !/^[a-z][a-z0-9-]{0,63}$/.test(role) ||
          assigned.has(role) ||
          roleTags.some((reserved) => role === reserved))) ||
      !isVec3(location) ||
      !isVec3(rotationDeg) ||
      !isVec3(dimensions) ||
      dimensions.some((dimension) => dimension < 0)
    ) {
      fail(400, "invalid_request", "added 项的类型、角色或变换无效。");
    }
    if (role !== null) assigned.add(role);
    const readback = parseMeshReadback(mesh);
    const parsedBounds = parseBounds(bounds);
    const parsedTableBounds = parseBounds(tableBounds);
    const parsedMaterial = parseMaterialReadback(material);
    const parsedEdges = parseEdges(edges);
    return {
      name,
      primitive: primitive as AddedObject["primitive"],
      role,
      ...(parent === undefined ? {} : { parent: parent as string | null }),
      location,
      ...(tableLocation === undefined ? {} : { tableLocation }),
      rotationDeg,
      dimensions,
      ...(parsedBounds === undefined ? {} : { bounds: parsedBounds }),
      ...(parsedTableBounds === undefined ? {} : { tableBounds: parsedTableBounds }),
      ...(renderVisible === undefined ? {} : { renderVisible }),
      ...(readback === undefined ? {} : { mesh: readback }),
      ...(parsedMaterial === undefined ? {} : { material: parsedMaterial }),
      ...(parsedEdges === undefined ? {} : { edges: parsedEdges }),
    };
  });
}

function parseMeshReadback(value: unknown): AddedObject["mesh"] {
  if (value === undefined) return undefined;
  if (!isPlainObject(value)) fail(400, "invalid_request", "网格读数必须是对象。");
  const { vertexCount, faceCount, profile, bevelled, leftSpine, recessedRim, smooth } = value;
  if (
    typeof vertexCount !== "number" ||
    !Number.isSafeInteger(vertexCount) ||
    vertexCount < 0 ||
    typeof faceCount !== "number" ||
    !Number.isSafeInteger(faceCount) ||
    faceCount < 0 ||
    !Array.isArray(profile) ||
    profile.length !== 17 ||
    profile.some(
      (radius) => typeof radius !== "number" || !Number.isFinite(radius) || radius < 0,
    ) ||
    typeof bevelled !== "boolean" ||
    (leftSpine !== undefined && typeof leftSpine !== "boolean") ||
    (recessedRim !== undefined && typeof recessedRim !== "boolean") ||
    (smooth !== undefined && typeof smooth !== "boolean")
  ) {
    fail(400, "invalid_request", "网格读数缺少有效的计数、17 个半径或倒角状态。");
  }
  return {
    vertexCount,
    faceCount,
    profile,
    bevelled,
    ...(leftSpine === undefined ? {} : { leftSpine }),
    ...(recessedRim === undefined ? {} : { recessedRim }),
    ...(smooth === undefined ? {} : { smooth }),
  };
}

/** 快照里的相机内参：每个数都得是正数，判分要靠它们投画框。 */
export function parseCameras(value: unknown): Record<string, CameraIntrinsics> | undefined {
  if (value === undefined) return undefined;
  if (!isPlainObject(value)) fail(400, "invalid_request", "快照的 cameras 段必须是对象。");
  const cameras: Record<string, CameraIntrinsics> = {};
  for (const [id, raw] of Object.entries(value)) {
    if (!isPlainObject(raw)) fail(400, "invalid_request", `相机 ${id} 的内参不是对象。`);
    const entry: Partial<CameraIntrinsics> = {};
    for (const key of ["lens", "sensorWidth", "aspect"] as const) {
      const item = raw[key];
      if (typeof item !== "number" || !Number.isFinite(item) || item <= 0) {
        fail(400, "invalid_request", `相机 ${id} 的 ${key} 必须是正数。`);
      }
      entry[key] = item;
    }
    const projection = raw["projection"];
    if (projection !== undefined) {
      const isPair = (point: unknown): point is [number, number] =>
        Array.isArray(point) && point.length === 2 && point.every(Number.isFinite);
      if (
        !isPlainObject(projection) ||
        (projection.type !== "PERSP" && projection.type !== "ORTHO") ||
        !isPair(projection.min) ||
        !isPair(projection.max) ||
        projection.min[0] >= projection.max[0] ||
        projection.min[1] >= projection.max[1]
      ) {
        fail(400, "invalid_request", `相机 ${id} 的画框读数无效。`);
      }
      entry.projection = { type: projection.type, min: projection.min, max: projection.max };
    }
    const rawDof = raw["dof"];
    if (rawDof !== undefined) {
      if (!isPlainObject(rawDof)) fail(400, "invalid_request", `相机 ${id} 的景深读数不是对象。`);
      const { enabled, focus, aperture } = rawDof;
      if (
        typeof enabled !== "boolean" ||
        (focus !== null && typeof focus !== "string") ||
        typeof aperture !== "number" ||
        !Number.isFinite(aperture) ||
        aperture <= 0
      ) {
        fail(400, "invalid_request", `相机 ${id} 的景深读数无效。`);
      }
      entry.dof = { enabled, focus, aperture };
    }
    cameras[id] = entry as CameraIntrinsics;
  }
  return cameras;
}

/** 错误码到 HTTP 状态的对照，供扩展与网页按同一口径恢复。 */
export const statusByCode: Partial<Record<ErrorCode, number>> = {
  invalid_request: 400,
  unsupported_command: 400,
  session_required: 401,
  extension_unpaired: 401,
  origin_forbidden: 403,
  pairing_code_invalid: 403,
  template_not_found: 404,
  attempt_not_found: 404,
  command_not_found: 404,
  submission_not_found: 404,
  homework_not_found: 404,
  homework_image_not_found: 404,
  session_not_target: 409,
  target_ambiguous: 409,
  target_offline: 409,
  extension_outdated: 409,
  selection_required: 409,
  selection_in_use: 409,
  request_conflict: 409,
  extension_busy: 409,
  attempt_not_connected: 409,
  receipt_conflict: 409,
  version_mismatch: 426,
  rate_limited: 429,
  blender_unavailable: 503,
  storage_failed: 503,
};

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
 * 能力 ID 形如 `transform.move`、`transform.axisY`：点分小写开头，
 * 段内允许驼峰（轴向这类后缀带字母更清楚），与插件 detect.py 的取值一致。
 */
export const capabilityIdPattern = /^[a-z][a-zA-Z0-9]*(?:\.[a-zA-Z0-9]+)*$/;
/** 一批最多 200 条，超过说明扩展的缓冲逻辑失控。 */
export const MAX_CAPABILITY_EVENTS = 200;

export function isAcceptedProtocolVersion(value: unknown): value is AcceptedProtocolVersion {
  return (
    typeof value === "string" && (ACCEPTED_PROTOCOL_VERSIONS as readonly string[]).includes(value)
  );
}

export function isCapabilityId(value: unknown): value is string {
  return typeof value === "string" && value.length <= 64 && capabilityIdPattern.test(value);
}

// ----------------------------------------------------------------- 作业归档 v0.2 第 7 节

export const CLASSROOM_ADDON_VERSION = "0.2.53";
export const CREATION_ASSESSMENTS: readonly string[] = [
  "构图主次明确", "光影层次清楚", "材质对比自然", "贴合所选主题",
];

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

function parseFrameAnnotation(value: unknown): FrameAnnotation | undefined {
  if (value === undefined) return undefined;
  if (!isPlainObject(value) || !isUuid(value.frameId) ||
      !Array.isArray(value.marks) || value.marks.length < 1 || value.marks.length > 4) {
    fail(400, "annotation_adjustment", "请在这一张画面上完成全部标记。");
  }
  const marks = value.marks.map((mark): FrameAnnotation["marks"][number] => {
    if (!isPlainObject(mark) || typeof mark.label !== "string" ||
        (mark.kind !== "point" && mark.kind !== "rect") || !isImagePoint(mark.at) ||
        (mark.kind === "rect" && (!isImagePoint(mark.size) ||
          mark.size[0] <= 0 || mark.size[1] <= 0 ||
          mark.at[0] + mark.size[0] > 1 || mark.at[1] + mark.size[1] > 1))) {
      fail(400, "annotation_adjustment", "请把每处标记放在照片范围内。");
    }
    return {
      label: mark.label,
      kind: mark.kind,
      at: mark.at,
      ...(mark.kind === "rect" && isImagePoint(mark.size) ? { size: mark.size } : {}),
    };
  });
  return { frameId: value.frameId, marks };
}

function isImagePoint(value: unknown): value is [number, number] {
  return Array.isArray(value) && value.length === 2 &&
    value.every((item) => typeof item === "number" && Number.isFinite(item) && item >= 0 && item <= 1);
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

/** 判分项 ID 与关卡配置同一个口径：小写字母开头，可带数字与连字符。 */
const homeworkTermIdPattern = /^[a-z][a-z0-9-]{0,31}$/;

interface AnswerIdentity {
  questionId: string;
  unitId: string;
}

export type AnswerBody = AnswerIdentity &
  (
    | { kind: "look" | "transfer"; choice: number; answer: number }
    | { kind: "predict"; choice: number }
    | { kind: "reflect"; text: string; selfCheck: number[] }
  );

const questionIdPattern = /^[a-z][a-z0-9-]{0,63}:[a-z][a-z0-9-]{0,31}$/;

export function parseAnswerBody(value: unknown): AnswerBody {
  const body = asBody(value);
  const questionId = body["questionId"];
  if (typeof questionId !== "string" || !questionIdPattern.test(questionId)) {
    fail(400, "invalid_request", "字段 questionId 必须形如「单元:题目」。");
  }
  const [unitId, suffix] = questionId.split(":") as [string, string];
  if (body["unitId"] !== undefined && body["unitId"] !== unitId) {
    fail(400, "invalid_request", "unitId 必须与 questionId 的单元前缀一致。");
  }
  const kind = body["kind"] === undefined ? "look" : body["kind"];
  if (kind !== "look" && kind !== "predict" && kind !== "reflect" && kind !== "transfer") {
    fail(400, "invalid_request", "字段 kind 不是支持的作答类型。");
  }
  if (body["kind"] !== undefined && suffix !== kind) {
    fail(400, "invalid_request", "显式指定 kind 时，questionId 必须形如「单元:kind」。");
  }
  if (
    body["kind"] === undefined &&
    suffix !== "look" &&
    (suffix === "predict" || suffix === "reflect" || suffix === "transfer")
  ) {
    fail(400, "invalid_request", "这道题必须指定对应的 kind。");
  }
  const identity = { questionId, unitId };
  const option = (field: "choice" | "answer"): number => {
    const raw = body[field];
    if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 0 || raw > 63) {
      fail(400, "invalid_request", `字段 ${field} 必须是 0–63 的整数。`);
    }
    return raw;
  };
  if (kind === "reflect") {
    const rawText = typeof body["text"] === "string" ? body["text"] : "";
    const text = rawText.trim();
    const selfCheck = body["selfCheck"];
    if (!text || [...rawText].length > 200) {
      fail(400, "invalid_request", "字段 text 须为 1–200 个字符。");
    }
    if (
      !Array.isArray(selfCheck) ||
      selfCheck.some((index) => !Number.isSafeInteger(index) || index < 0)
    ) {
      fail(400, "invalid_request", "字段 selfCheck 须为非负整数序号数组。");
    }
    return {
      ...identity,
      kind,
      text,
      selfCheck: [...new Set<number>(selfCheck)].sort((a, b) => a - b),
    };
  }
  if (kind === "predict") return { ...identity, kind, choice: option("choice") };
  return { ...identity, kind, choice: option("choice"), answer: option("answer") };
}

/**
 * 校验归档请求体。分数用 0–1 的比例（进度条与星级同源），星数是可选的 0–5 整数。
 * 宁可拒绝一份写错的请求，也不要在本机留下一条对不上成绩的作业。
 */
export function parseHomeworkBody(value: unknown): HomeworkBody {
  const body = asBody(value);
  const homeworkId = requireUuid(body, "homeworkId");
  const commandId = requireUuid(body, "commandId");
  const score = body["score"];
  if (typeof score !== "number" || !Number.isFinite(score) || score < 0 || score > 1) {
    fail(400, "invalid_request", "字段 score 必须是 0–1 之间的数。");
  }
  const stars = body["stars"];
  if (
    stars !== undefined &&
    (typeof stars !== "number" || !Number.isInteger(stars) || stars < 0 || stars > 5)
  ) {
    fail(400, "invalid_request", "字段 stars 必须是 0–5 的整数。");
  }
  const passed = body["passed"];
  if (typeof passed !== "boolean") fail(400, "invalid_request", "字段 passed 必须是布尔值。");
  const lessonId = body["lessonId"];
  if (lessonId !== undefined && (typeof lessonId !== "string" || lessonId === "")) {
    fail(400, "invalid_request", "字段 lessonId 必须是非空字符串。");
  }
  const terms = parseHomeworkTerms(body["terms"]);
  const stepId = parseStepId(body["stepId"]);
  const annotation = parseFrameAnnotation(body["annotation"]);
  return {
    homeworkId,
    commandId,
    score,
    passed,
    ...(lessonId === undefined ? {} : { lessonId }),
    ...(stars === undefined ? {} : { stars }),
    ...(terms === undefined ? {} : { terms }),
    ...(stepId === undefined ? {} : { stepId }),
    ...(annotation === undefined ? {} : { annotation }),
  };
}

/**
 * 判分项明细。省略或 `null` 表示这条作业没有明细（旧作业），不补写、不推测。
 *
 * 拒绝的口径（Leader 批准）：同一条作业内 ID 唯一；`hit` 是 0–1 的有限数；
 * `weight` 只是可选展示信息，若给就必须是非负数。
 */
export function parseHomeworkTerms(value: unknown): HomeworkTerm[] | undefined {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value)) fail(400, "invalid_request", "字段 terms 必须是数组。");
  if (value.length === 0) fail(400, "invalid_request", "字段 terms 给了就不能是空数组。");
  const seen = new Set<string>();
  const terms: HomeworkTerm[] = [];
  value.forEach((item, index) => {
    const label = `terms[${index}]`;
    if (!isPlainObject(item)) fail(400, "invalid_request", `${label} 必须是对象。`);
    const id = item["id"];
    if (typeof id !== "string" || !homeworkTermIdPattern.test(id)) {
      fail(400, "invalid_request", `${label}.id 必须是判分项 ID（小写字母开头）。`);
    }
    // 同一作业里重复报同一项，会让证据算重，直接拒绝而不是悄悄合并。
    if (seen.has(id)) fail(400, "invalid_request", `${label}.id 重复：${id}。`);
    seen.add(id);
    const hit = item["hit"];
    if (typeof hit !== "number" || !Number.isFinite(hit) || hit < 0 || hit > 1) {
      fail(400, "invalid_request", `${label}.hit 必须是 0–1 之间的数。`);
    }
    const weight = item["weight"];
    if (
      weight !== undefined &&
      (typeof weight !== "number" || !Number.isFinite(weight) || weight < 0)
    ) {
      fail(400, "invalid_request", `${label}.weight 必须是非负数。`);
    }
    const displayLabel = item["label"];
    const advice = item["advice"];
    terms.push({
      id, hit,
      ...(weight === undefined ? {} : { weight }),
      ...(typeof displayLabel === "string" && displayLabel.trim() ? { label: displayLabel.trim().slice(0, 120) } : {}),
      ...(typeof advice === "string" && advice.trim() ? { advice: advice.trim().slice(0, 500) } : {}),
    });
  });
  return terms;
}

/**
 * 校验一批能力事件。宁可整批拒绝，也不要把半份数据写进账本：
 * 账本会进单元结束卡，错一条比少一条更糟。
 */
export function parseCapabilityEvents(value: unknown): CapabilityEvent[] {
  if (!Array.isArray(value)) fail(400, "invalid_request", "events 必须是数组。");
  if (value.length === 0) fail(400, "invalid_request", "events 不能为空。");
  if (value.length > MAX_CAPABILITY_EVENTS) {
    fail(400, "invalid_request", `一批能力事件不能超过 ${MAX_CAPABILITY_EVENTS} 条。`);
  }
  return value.map((item, index) => {
    if (!isPlainObject(item)) fail(400, "invalid_request", `第 ${index + 1} 条能力事件不是对象。`);
    if (!isUuid(item["eventId"])) {
      fail(400, "invalid_request", `第 ${index + 1} 条能力事件缺少 eventId。`);
    }
    if (!isCapabilityId(item["capabilityId"])) {
      fail(400, "invalid_request", `第 ${index + 1} 条能力事件的 capabilityId 不合法。`);
    }
    if (!isIsoDateTime(item["at"])) {
      fail(400, "invalid_request", `第 ${index + 1} 条能力事件的 at 必须是 UTC 时间。`);
    }
    if (typeof item["startsStep"] !== "boolean") {
      fail(400, "invalid_request", `第 ${index + 1} 条能力事件缺少 startsStep。`);
    }
    return {
      eventId: item["eventId"],
      capabilityId: item["capabilityId"],
      at: item["at"],
      startsStep: item["startsStep"],
    };
  });
}
