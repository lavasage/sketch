/**
 * Sketch × Blender 本机协议的类型与校验。
 * v0.2 是现行传输版本，v0.3 的课程场景读数作为可选增量。
 * 本文件的类型与解析器是连接器的运行时协议依据。
 */

import { TEMPLATE_ID, TEMPLATE_VERSION, primitives } from "./protocol-contract.ts";
import type {
  ErrorCode, BrowserCommandType, RoleTag, ProtocolErrorBody, Vec3, Quaternion, WorldTransform,
  CameraIntrinsics, LightReadback, MaterialReadback, BoundsReadback, Snapshot, StudioObservation,
  AddedObject, ExtensionDocument, FrameReport, AnnotationRegions, FrameAnnotation, FrameSource,
  FrameStatus, FrameState, WindowReport, ViewState, ExtensionIdentity, AttachRequest,
  CapabilityEvent, HomeworkBody, HomeworkTerm, AnswerBody,
} from "./protocol-contract.ts";

export { TEMPLATE_ID, TEMPLATE_VERSION };
export type {
  ErrorCode, BrowserCommandType, CommandType, AttemptState, CommandState, BlenderState,
  ExtensionState, ProtocolErrorBody, Snapshot, AttemptView, ExtensionDocument, ExtensionCommandView,
  AnnotationRegions, FrameAnnotation, ViewRecord, SelectionState, SelectionView,
  SelectionCandidateView, HomeworkBody, HomeworkTerm, AnswerBody,
} from "./protocol-contract.ts";

export const PROTOCOL_VERSION = "0.2" as const;
/**
 * 旧扩展仍可能报告 0.1，已保存的旧数据和原有指令仍按兼容格式读取。
 */
const ACCEPTED_PROTOCOL_VERSIONS = ["0.1", "0.2"] as const;
type AcceptedProtocolVersion = (typeof ACCEPTED_PROTOCOL_VERSIONS)[number];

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

type Guard<T> = (value: unknown) => value is T;
type Guarded<G> = G extends Guard<infer T> ? T : never;

const str = (value: unknown): value is string => typeof value === "string";
const nonEmpty = (value: unknown): value is string => str(value) && value !== "";
const bool = (value: unknown): value is boolean => typeof value === "boolean";
const num = (value: unknown): value is number => Number.isFinite(value);
const positive = (value: unknown): value is number => num(value) && value > 0;
const nonNegative = (value: unknown): value is number => num(value) && value >= 0;
const fraction = (value: unknown): value is number => nonNegative(value) && value <= 1;
const safeCount = (value: unknown): value is number => nonNegative(value) && Number.isSafeInteger(value);
const int = (min: number, max = Infinity): Guard<number> =>
  (value): value is number => num(value) && Number.isInteger(value) && value >= min && value <= max;
const opt = <T>(guard: Guard<T>): Guard<T | undefined> =>
  (value): value is T | undefined => value === undefined || guard(value);
const nullable = <T>(guard: Guard<T>): Guard<T | null> =>
  (value): value is T | null => value === null || guard(value);
const enumVal = <T extends string>(choices: readonly T[]): Guard<T> =>
  (value): value is T => (choices as readonly unknown[]).includes(value);
const matching = (pattern: RegExp): Guard<string> =>
  (value): value is string => str(value) && pattern.test(value);
const arrayOf = <T>(guard: Guard<T>, length: number): Guard<T[]> =>
  (value): value is T[] => Array.isArray(value) && value.length === length && value.every(guard);
const shape = <Fields extends Record<string, Guard<unknown>>>(fields: Fields):
  Guard<{ [Key in keyof Fields]: Guarded<Fields[Key]> }> =>
  (value): value is { [Key in keyof Fields]: Guarded<Fields[Key]> } =>
    isPlainObject(value) && Object.entries(fields).every(([key, guard]) => guard(value[key]));

function read<T>(value: unknown, guard: Guard<T>, message: string): T {
  if (!guard(value)) fail(400, "invalid_request", message);
  return value;
}

function present<K extends string, T>(key: K, value: T | undefined): Partial<Record<K, T>> {
  return value === undefined ? {} : { [key]: value } as Record<K, T>;
}

const positiveInt = int(1);
const rolePattern = /^[a-z][a-z0-9-]{0,63}$/;

function parseAnnotationRegions(value: unknown): AnnotationRegions | undefined {
  if (!isPlainObject(value)) return undefined;
  const { columns, rows, tiles } = value;
  if (
    !int(1, 128)(columns) ||
    !int(1, 128)(rows) ||
    typeof tiles !== "string" || tiles.length !== columns * rows || !/^[0-4]+$/.test(tiles)
  ) return undefined;
  return { columns, rows, tiles };
}

export function parseStepId(value: unknown): string | undefined {
  return read(value, opt(matching(rolePattern)), "没有找到这个练习步骤。");
}

const frameSources: readonly FrameSource[] = ["viewport_area", "viewport_window_crop"];
const frameStatuses: readonly FrameStatus[] = ["ok", "fallback", "unavailable"];
const isFrameSource = enumVal(frameSources);
const isFrameStatus = enumVal(frameStatuses);

export function parseFrameState(value: unknown): FrameState | null {
  if (!isPlainObject(value)) return null;
  const { status, reason, source } = value;
  return isFrameStatus(status)
    ? { status, reason: nonEmpty(reason) ? reason : null, source: isFrameSource(source) ? source : null }
    : null;
}

export function parseWindowReport(value: unknown): WindowReport | null {
  if (!isPlainObject(value)) return null;
  const flag = (key: string) => value[key] === true;
  const hwnd = value["hwnd"];
  if (!num(hwnd)) return null;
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
  const body = read(value, isPlainObject, "回执里的 frame 形状不对。");
  const { path, width, height, bytes, captureMs } = body;
  const framePath = read(path, nonEmpty, "视口图的 path 不能为空。");
  const dimension = (key: string, item: unknown) => read(item, positiveInt, `视口图的 ${key} 必须是正整数。`);
  const dimensions = { width: dimension("width", width), height: dimension("height", height), bytes: dimension("bytes", bytes) };
  const elapsed = read(captureMs, nonNegative, "视口图的 captureMs 必须是非负数。");
  const { source, status, reason } = body;
  const viewport = isPlainObject(body["viewport"])
    ? {
        x: Math.round(Number(body["viewport"]["x"])),
        y: Math.round(Number(body["viewport"]["y"])),
        width: Math.round(Number(body["viewport"]["width"])),
        height: Math.round(Number(body["viewport"]["height"])),
      }
    : undefined;
  const annotationRegions = parseAnnotationRegions(body["annotationRegions"]);
  return {
    path: framePath, ...dimensions, captureMs: elapsed,
    ...(isFrameSource(source) ? { source } : {}),
    ...(isFrameStatus(status) ? { status } : {}),
    ...(nonEmpty(reason) ? { reason } : {}),
    ...present("viewport", viewport), ...present("annotationRegions", annotationRegions),
  };
}

const isViewPerspective = enumVal(["PERSP", "ORTHO", "CAMERA"] as const);
const isViewportCardinal = enumVal(["front", "side", "top", "other"] as const);

/** 校验扩展回报的视口状态；四元数与距离都要能用，宁缺毋滥。 */
export function parseViewState(value: unknown): ViewState {
  const body = read(value, isPlainObject, "回执里的 view 形状不对。");
  const { viewRotation, viewLocation, viewDistance } = body;
  return {
    viewRotation: read(viewRotation, isQuaternion, "view.viewRotation 必须是四元数。"),
    viewLocation: read(viewLocation, isVec3, "view.viewLocation 必须是三元数组。"),
    viewDistance: read(viewDistance, positive, "view.viewDistance 必须是正数。"),
    ...present("viewPerspective", read(body["viewPerspective"], opt(isViewPerspective),
      "view.viewPerspective 只能是 PERSP、ORTHO 或 CAMERA。")),
  };
}

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/; /** `C:\dir\file.blend` 或 `C:/dir/file.blend`，与 schema 的 managedWindowsFilePath 一致。 */
const managedPathPattern = /^[A-Za-z]:[\\/].+\.blend$/;
const versionPattern = /^[0-9]+\.[0-9]+\.[0-9]+$/;
const isoDateTimePattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && uuidPattern.test(value);
}

function isManagedWindowsPath(value: unknown): value is string {
  if (typeof value !== "string") return false;
  if (value.length < 8 || value.length > 1024) return false;
  return managedPathPattern.test(value);
}

export function isSemanticVersion(value: unknown): value is string {
  return typeof value === "string" && versionPattern.test(value);
}

function isIsoDateTime(value: unknown): value is string {
  if (typeof value !== "string" || !isoDateTimePattern.test(value)) return false;
  return !Number.isNaN(Date.parse(value));
}

const readAddonVersion = (body: Record<string, unknown>) =>
  read(body["addonVersion"], opt(isSemanticVersion), "字段 addonVersion 必须是 x.y.z。") ?? null;

function readHostPid(body: Record<string, unknown>): number | undefined {
  return read(body["hostPid"], opt(nullable(positiveInt)), "字段 hostPid 必须是正整数。") ?? undefined;
}

export function parseExtensionIdentity(body: Record<string, unknown>): ExtensionIdentity {
  return {
    extensionSession: read(body["extensionSession"], opt(isUuid), "字段 extensionSession 必须是 UUID。") ?? null,
    addonVersion: readAddonVersion(body),
    ...present("hostPid", readHostPid(body)),
  };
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
  const instanceId = requireUuid(body, "instanceId");
  const extensionSession = requireUuid(body, "extensionSession");
  const addonVersion = readAddonVersion(body);
  const blenderVersion = read(body["blenderVersion"], isSemanticVersion, "字段 blenderVersion 必须是 x.y.z。");
  if (!isSupportedBlenderSeries(blenderVersion)) {
    fail(426, "version_mismatch", `课堂需要 Blender 4.5.x，扩展报告 ${blenderVersion}。`);
  }
  const confirm = read(body["confirm"], opt(bool), "字段 confirm 必须是布尔值。");
  const hostPid = readHostPid(body);
  return {
    instanceId, extensionSession, addonVersion, ...present("hostPid", hostPid),
    blenderVersion, document: parseExtensionDocument(body["document"]), confirm: confirm === true,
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
function isSupportedBlenderSeries(version: string): boolean {
  return version.startsWith("4.5.");
}

/** 能用「拍一张」的最低插件版本；更老的窗口会被要求升级，而不是被当成可拍摄。 */
const CAPTURE_VIEW_MIN_VERSION = "0.2.2";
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

function requireUuid(body: Record<string, unknown>, field: string): string {
  return read(body[field], isUuid, `字段 ${field} 必须是 UUID。`);
}

/** 网页能排的全部指令。启动日志打出来，装错连接器时一眼能看出少了哪条。 */
export const BROWSER_COMMAND_TYPES: readonly BrowserCommandType[] = [
  "open_exercise",
  "select_key_light",
  "read_scene",
  "capture_view",
];

export function isBrowserCommandType(value: unknown): value is BrowserCommandType {
  return enumVal(BROWSER_COMMAND_TYPES)(value);
}

/** 只有这些角色标签能出现在快照里。 */
const roleTags: readonly RoleTag[] = [
  "key-light",
  "camera-main",
  "shape-cube",
  "shape-sphere",
];

const isVec3 = arrayOf(num, 3) as Guard<Vec3>;

const isQuaternion = arrayOf(num, 4) as Guard<Quaternion>;

const isWorldTransform: Guard<WorldTransform> = shape({
  location: isVec3, scale: isVec3, rotationQuaternion: isQuaternion,
});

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
  const tableOrigin = read(value["tableOrigin"], opt(isVec3), "快照 tableOrigin 必须是三维坐标。");
  const lights = parseLights(value["lights"]);
  const viewport = read(value["viewport"], opt(isViewPerspective), "快照 viewport 只能是 PERSP、ORTHO 或 CAMERA。");
  const viewportRotation = read(value["viewportRotation"], opt(isQuaternion), "快照 viewportRotation 必须是四元数。");
  const viewportCardinal = value["viewportCardinal"];
  const orthographicSubjectVisible = read(value["orthographicSubjectVisible"], opt(bool), "快照中的正交视口可见状态必须是布尔值。");
  const cardinal = read(viewportCardinal, opt(isViewportCardinal), "快照 viewportCardinal 无效。");
  const cameraAlignDeg = read(value["cameraAlignDeg"], opt(nonNegative), "快照 cameraAlignDeg 必须是非负数。");
  return {
    sessionId: value["sessionId"],
    attemptId: value["attemptId"],
    templateId: TEMPLATE_ID,
    templateVersion: TEMPLATE_VERSION,
    capturedAt: value["capturedAt"],
    objects: captured as Snapshot["objects"],
    ...present("cameras", cameras),
    ...present("added", added),
    ...present("outside", outside),
    ...present("tableOrigin", tableOrigin),
    ...present("lights", lights),
    ...present("viewport", viewport),
    ...present("viewportRotation", viewportRotation),
    ...present("orthographicSubjectVisible", orthographicSubjectVisible),
    ...present("viewportCardinal", cardinal),
    ...present("cameraAlignDeg", cameraAlignDeg),
    ...present("studioObservation", studioObservation),
  };
}

const lightCore = shape({ type: nonEmpty, energy: num, color: isVec3, size: num });

function parseLights(value: unknown): Record<string, LightReadback> | undefined {
  if (value === undefined) return undefined;
  const rawLights = read(value, isPlainObject, "快照的 lights 段必须是对象。");
  const lights: Record<string, LightReadback> = {};
  for (const [id, raw] of Object.entries(rawLights)) {
    const body = read(raw, isPlainObject, `灯光 ${id} 的读数不是对象。`);
    const { type, energy, color, size } = read(body, lightCore, `灯光 ${id} 的类型、强度、颜色或大小无效。`);
    const location = read(body["location"], opt(isVec3), `灯光 ${id} 的位置无效。`);
    const direction = read(body["direction"], opt(isVec3), `灯光 ${id} 的朝向无效。`);
    lights[id] = { type, energy, color, size, ...present("location", location), ...present("direction", direction) };
  }
  return lights;
}

const hasBounds = shape({ min: isVec3, max: isVec3 });

function parseBounds(value: unknown): BoundsReadback | undefined {
  if (value === undefined) return undefined;
  const { min, max } = read(value, hasBounds, "物体包围盒必须包含三维 min 与 max。");
  return { min, max };
}

function parseMaterialReadback(value: unknown): MaterialReadback | undefined {
  if (value === undefined) return undefined;
  const raw = read(value, isPlainObject, "材质读数必须是对象。");
  const field = (key: string) => read(raw[key], num, `材质读数的 ${key} 必须是有限数字。`);
  return { value: field("value"), roughness: field("roughness"), metallic: field("metallic"), transmission: field("transmission") };
}

function parseEdges(value: unknown): Array<[Vec3, Vec3]> | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) fail(400, "invalid_request", "added 项的 edges 必须是数组。");
  return value.map((segment) => {
    if (!Array.isArray(segment) || segment.length !== 2 || !isVec3(segment[0]) || !isVec3(segment[1])) {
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
  if (wallRightVisible !== undefined && !bool(wallRightVisible)) {
    fail(400, "invalid_request", "右墙显隐读数必须是布尔值。");
  }
  return {
    objects,
    selectedRole,
    ...present("wallRightVisible", wallRightVisible),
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
      name, primitive, role, parent, location, tableLocation, rotationDeg, dimensions,
      bounds, tableBounds, renderVisible, mesh, material, edges,
    } = item;
    if (tableLocation !== undefined && !isVec3(tableLocation)) {
      fail(400, "invalid_request", "added 项的台面相对坐标无效。");
    }
    if (!opt(nullable(str))(parent)) {
      fail(400, "invalid_request", "added 项的 parent 必须是角色名或 null。");
    }
    if (renderVisible !== undefined && !bool(renderVisible)) {
      fail(400, "invalid_request", "added 项的渲染显隐读数无效。");
    }
    if (
      !nonEmpty(name) ||
      (!primitives.includes(primitive as (typeof primitives)[number]) &&
        (typeof primitive !== "string" || !/^asset-[a-z][a-z0-9-]{0,56}$/.test(primitive))) ||
      (role !== null &&
        (typeof role !== "string" ||
          !rolePattern.test(role) ||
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
      ...present("parent", parent),
      location,
      ...present("tableLocation", tableLocation),
      rotationDeg,
      dimensions,
      ...present("bounds", parsedBounds),
      ...present("tableBounds", parsedTableBounds),
      ...present("renderVisible", renderVisible),
      ...present("mesh", readback),
      ...present("material", parsedMaterial),
      ...present("edges", parsedEdges),
    };
  });
}

const hasMesh = shape({
  vertexCount: safeCount, faceCount: safeCount, profile: arrayOf(nonNegative, 17), bevelled: bool,
  leftSpine: opt(bool), recessedRim: opt(bool), smooth: opt(bool),
});

function parseMeshReadback(value: unknown): AddedObject["mesh"] {
  if (value === undefined) return undefined;
  const raw = read(value, isPlainObject, "网格读数必须是对象。");
  const { vertexCount, faceCount, profile, bevelled, leftSpine, recessedRim, smooth } =
    read(raw, hasMesh, "网格读数缺少有效的计数、17 个半径或倒角状态。");
  return {
    vertexCount, faceCount, profile, bevelled,
    ...present("leftSpine", leftSpine), ...present("recessedRim", recessedRim), ...present("smooth", smooth),
  };
}

/** 快照里的相机内参：每个数都得是正数，判分要靠它们投画框。 */
const pair = arrayOf(num, 2) as Guard<[number, number]>;
const projectionShape = shape({ type: enumVal(["PERSP", "ORTHO"] as const), min: pair, max: pair });
const dofShape = shape({ enabled: bool, focus: nullable(str), aperture: positive });

function parseCameras(value: unknown): Record<string, CameraIntrinsics> | undefined {
  if (value === undefined) return undefined;
  const rawCameras = read(value, isPlainObject, "快照的 cameras 段必须是对象。");
  const cameras: Record<string, CameraIntrinsics> = {};
  for (const [id, raw] of Object.entries(rawCameras)) {
    const body = read(raw, isPlainObject, `相机 ${id} 的内参不是对象。`);
    const field = (key: string) => read(body[key], positive, `相机 ${id} 的 ${key} 必须是正数。`);
    const entry: CameraIntrinsics = { lens: field("lens"), sensorWidth: field("sensorWidth"), aspect: field("aspect") };
    if (body["projection"] !== undefined) {
      const { type, min, max } = read(body["projection"], projectionShape, `相机 ${id} 的画框读数无效。`);
      if (min[0] >= max[0] || min[1] >= max[1]) fail(400, "invalid_request", `相机 ${id} 的画框读数无效。`);
      entry.projection = { type, min, max };
    }
    if (body["dof"] !== undefined) {
      const rawDof = read(body["dof"], isPlainObject, `相机 ${id} 的景深读数不是对象。`);
      const { enabled, focus, aperture } = read(rawDof, dofShape, `相机 ${id} 的景深读数无效。`);
      entry.dof = { enabled, focus, aperture };
    }
    cameras[id] = entry;
  }
  return cameras;
}

/**
 * 能力 ID 形如 `transform.move`、`transform.axisY`：点分小写开头，
 * 段内允许驼峰（轴向这类后缀带字母更清楚），与插件 detect.py 的取值一致。
 */
const capabilityIdPattern = /^[a-z][a-zA-Z0-9]*(?:\.[a-zA-Z0-9]+)*$/;
/** 一批最多 200 条，超过说明扩展的缓冲逻辑失控。 */
const MAX_CAPABILITY_EVENTS = 200;

export function isAcceptedProtocolVersion(value: unknown): value is AcceptedProtocolVersion {
  return enumVal(ACCEPTED_PROTOCOL_VERSIONS)(value);
}

function isCapabilityId(value: unknown): value is string {
  return typeof value === "string" && value.length <= 64 && capabilityIdPattern.test(value);
}

export const CLASSROOM_ADDON_VERSION = "0.2.54";
export const CREATION_ASSESSMENTS: readonly string[] = [
  "构图主次明确", "光影层次清楚", "材质对比自然", "贴合所选主题",
];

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

const isImagePoint = arrayOf(fraction, 2) as Guard<[number, number]>;

/** 判分项 ID 与关卡配置同一个口径：小写字母开头，可带数字与连字符。 */
const homeworkTermIdPattern = /^[a-z][a-z0-9-]{0,31}$/;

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
    if (!int(0, 63)(raw)) {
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
  const score = read(body["score"], fraction, "字段 score 必须是 0–1 之间的数。");
  const stars = read(body["stars"], opt(int(0, 5)), "字段 stars 必须是 0–5 的整数。");
  const passed = read(body["passed"], bool, "字段 passed 必须是布尔值。");
  const lessonId = read(body["lessonId"], opt(nonEmpty), "字段 lessonId 必须是非空字符串。");
  return {
    homeworkId, commandId, score, passed, ...present("lessonId", lessonId), ...present("stars", stars),
    ...present("terms", parseHomeworkTerms(body["terms"])),
    ...present("stepId", parseStepId(body["stepId"])),
    ...present("annotation", parseFrameAnnotation(body["annotation"])),
  };
}

/**
 * 判分项明细。省略或 `null` 表示这条作业没有明细（旧作业），不补写、不推测。
 *
 * 拒绝的口径（Leader 批准）：同一条作业内 ID 唯一；`hit` 是 0–1 的有限数；
 * `weight` 只是可选展示信息，若给就必须是非负数。
 */
function parseHomeworkTerms(value: unknown): HomeworkTerm[] | undefined {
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
    if (!fraction(hit)) {
      fail(400, "invalid_request", `${label}.hit 必须是 0–1 之间的数。`);
    }
    const weight = item["weight"];
    if (
      weight !== undefined &&
      (!nonNegative(weight))
    ) {
      fail(400, "invalid_request", `${label}.weight 必须是非负数。`);
    }
    const displayLabel = item["label"];
    const advice = item["advice"];
    terms.push({
      id, hit,
      ...present("weight", weight),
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
    const prefix = `第 ${index + 1} 条能力事件`;
    const raw = read(item, isPlainObject, prefix + "不是对象。");
    return {
      eventId: read(raw["eventId"], isUuid, prefix + "缺少 eventId。"),
      capabilityId: read(raw["capabilityId"], isCapabilityId, prefix + "的 capabilityId 不合法。"),
      at: read(raw["at"], isIsoDateTime, prefix + "的 at 必须是 UTC 时间。"),
      startsStep: read(raw["startsStep"], bool, prefix + "缺少 startsStep。"),
    };
  });
}
