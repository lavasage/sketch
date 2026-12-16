/**
 * 连接器内部共享类型、常量与纯工具函数。
 */

import { CLASSROOM_TIMING } from "../protocol.ts";
import { createHash } from "node:crypto";
import { join, resolve } from "node:path";
import type { ClassroomStartup, LaunchedProcess } from "../blender.ts";
import type { BlenderState, ExtensionDocument, ProtocolErrorBody } from "../protocol.ts";
import type { StateStore } from "../store.ts";
import type { ViewportBridge } from "../viewport-bridge.ts";
import type { ActiveGuideUpdate } from "./active-guide.ts";

/** 心跳间隔 2 秒，超过 8 秒视为失联。 */
export const HEARTBEAT_TIMEOUT_MS = 8_000;
/** 指令租约：取走后 15 秒内必须回执，否则按「执行情况未知」处理。 */
export const LEASE_MS = CLASSROOM_TIMING.command;
export const LIT_FRAME_LEASE_MS = CLASSROOM_TIMING.lighting;
export const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
export const SESSION_REFRESH_MS = 6 * 60 * 60 * 1000;
export const PAIRING_CODE_TTL_MS = 120_000;
export const PAIRING_CODE_MAX_FAILURES = 5;
export const MAX_BODY_BYTES = 256 * 1024;
/** 去重 ID 只留最近这批，防止一次长实练把状态文件撑大。 */
export const MAX_CAPABILITY_EVENT_IDS = 4000;
/** 一份练习最多留 12 张检查画面，多的按时间从旧到新删，别把状态目录堆满。 */
export const MAX_FRAMES = 12;
export const RENDER_WAIT_MS = 20_000;
/**
 * 一份练习最多留这么多次「拍一张」。走进画室只要三个位置，多出来的按顺序丢掉最旧的，
 * 免得学生一直按把状态文件撑大。
 */
export const MAX_VIEWS = 24;

export const COOKIE_NAME = "sketch_local_session";
export const COOKIE_PATH = "/local-blender/v1";
export const API_PREFIX = "/local-blender/v1";
const STUDENT_CACHE_DIR = "student-cache";
/** 老插件不报会话，所有轮询都记在这一个键下：只能按「单窗口」解析，分不出窗口数。 */
export const LEGACY_SESSION_KEY = "legacy";

export type UnitName = "light" | "studio" | "composition" | "perspective" | "material" | "space" | "creation";

export interface ConnectorHooks {
  now(): Date;
  newId(): string;
  probeBlender(executable: string): Promise<string>;
  ensureExtension(executable: string, updatesDir: string): Promise<void>;
  launchBlender(
    executable: string,
    exercisePath?: string,
    startup?: ClassroomStartup,
  ): Promise<LaunchedProcess>;
  pickBlender(): Promise<string | null>;
}

export interface ConnectorOptions {
  dataDir: string;
  webRoot: string;
  templatesDir: string;
  /** 已确认可用且版本合法的 Blender 路径；来自本机配置或启动参数。 */
  blenderPath?: string;
  /** 在没有有效本机配置时尝试的安装目录，独立 Windows 入口提供。 */
  blenderCandidates?: readonly string[] | (() => Promise<readonly string[]>);
  /**
   * 本机登记的 profile（第 9.1 节）。给了才写登记文件：`student` 用
   * `classroom.json`，开发与 QA 必须用别的名字，绝不写进学生那份。
   */
  profile?: string;
  /** 登记目录，默认 `%LOCALAPPDATA%\Sketch`；测试与隔离试产指到自己的目录。 */
  registryDir?: string;
  /** 随包更新目录（第 10 节）；缺省时按 webRoot/downloads 找。 */
  updatesDir?: string;
  /** 同包复用检查使用的离线包内容标识。 */
  packageBuild?: string;
  /** 允许跨站访问本机连接器的远程课程域名列表（兼容未来部署到自有域名服务器）。 */
  allowedOrigins?: readonly string[];
  allowPrivateNetwork?: boolean;
  /** 原生 Blender 视窗贴合助手路径；传 null 时停用（单测默认停用，避免操作真实桌面窗口）。 */
  viewportHostPath?: string | null;
  hooks?: Partial<ConnectorHooks>;
}

export interface ExtensionRuntime {
  sceneGuidePassed?: { exercisePath: string; commandId: string; passed: true };
  /** 老插件（不发会话）的全局心跳；有会话时一律按 `sessions` 算。 */
  lastSeenAt: string | null;
  document: ExtensionDocument | null;
  problem: ProtocolErrorBody | null;
  /** 最近一次派发后等待回执，避免同一实例并发执行两条指令。 */
  inFlight: { commandId: string; leaseId: string; leaseExpiresAt: string } | null;
  dispatching: boolean;
  /**
   * 这次运行里见过的扩展会话（第 8、9 节）：`lastSeenAt` 只说「还活着」，
   * 归属另看 `pairing.targetSession`。带上的文档只用来在状态里显示文件名。
   */
  sessions: Record<
    string,
    {
      lastSeenAt: string;
      addonVersion: string | null;
      nativePractice?: boolean;
      hostPid?: number | null;
      document: ExtensionDocument | null;
    }
  >;
}

export interface BlenderRuntime {
  rescan?: Promise<void>;
  extensionSync?: Promise<string | null>;
  state: BlenderState;
  version: string | null;
  problem: ProtocolErrorBody | null;
  process: { pid: number | null } | null;
  picking: boolean;
}

export interface ConnectorContext {
  readonly options: ConnectorOptions;
  readonly hooks: ConnectorHooks;
  readonly store: StateStore;
  readonly extension: ExtensionRuntime;
  readonly blender: BlenderRuntime;
  readonly viewport: ViewportBridge;
  readonly exerciseTemplateKey: string;
  readonly courseTemplateDigest: string | null;
  readonly roomTemplates: ReadonlySet<string>;
  port: number;
  activeGuide?: ActiveGuideUpdate;
  nativeStep?: { session: string; revision: string; lessonId: string; stepId: string; unit?: string; index?: number; choiceId?: string };
  progressWriteQueue: Promise<unknown>;
  progressRevision: number;
  address(): string;
}

export function studentCacheDir(ctx: ConnectorContext): string {
  return join(ctx.options.dataDir, STUDENT_CACHE_DIR);
}

export function iso(moment: Date): string {
  return moment.toISOString();
}

export function samePath(left: string, right: string): boolean {
  const normalize = (value: string) => resolve(value).replaceAll("\\", "/").toLowerCase();
  return normalize(left) === normalize(right);
}

export function tokenHash(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function parseCookies(header: string | undefined): Map<string, string> {
  const result = new Map<string, string>();
  if (!header) return result;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    const name = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (name.length > 0) result.set(name, value);
  }
  return result;
}
