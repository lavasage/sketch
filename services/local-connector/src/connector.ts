/**
 * 本机连接器。
 *
 * 一个进程、一个环回端口，同时提供：
 *   1. 课程静态页（断网可开课）；
 *   2. 浏览器本机接口 `/local-blender/v1`（同源会话 + 白名单指令）；
 *   3. 扩展接口（bearer + 配对，轮询取指令、回执确认）。
 *
 * 关键口径：进程启动 ≠ 练习已打开。`blender.state` 到 `running` 只说明操作系统接受了进程，
 * 只有携带同一托管路径的扩展回执才能把练习变成 `connected`。
 */

import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createReadStream, existsSync, readFileSync } from "node:fs";
import { copyFile, mkdir, open, readFile, rm, stat, writeFile } from "node:fs/promises";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import type { ClassroomStartup, LaunchedProcess } from "./blender.ts";
import {
  isSupportedVersion,
  launchBlender as defaultLaunchBlender,
  pickBlenderExecutable as defaultPickBlender,
  probeBlenderVersion as defaultProbeBlender,
} from "./blender.ts";
import {
  ViewportBridge,
  type ViewportMode,
  type ViewportRect,
  type ViewportSlot,
} from "./viewport-bridge.ts";
// score.mjs 是判分参考实现，连接器只在承接时调用，不另写一份摆放规则。
// @ts-expect-error 该模块没有声明文件，由 Node 直接加载。
import { checkSetup } from "../../../docs/design/levels/tools/score.mjs";
import {
  type AttemptState,
  type AttemptView,
  type BlenderState,
  type BrowserCommandType,
  type CommandType,
  type CompositionSource,
  type ErrorCode,
  type ExtensionCommandView,
  type ExtensionDocument,
  type ExtensionState,
  type ProtocolErrorBody,
  type Snapshot,
  asBody,
  fail,
  HttpError,
  isBrowserCommandType,
  isManagedWindowsPath,
  isSemanticVersion,
  isUuid,
  parseSnapshot,
  parseViewState,
  ProtocolError,
  PROTOCOL_VERSION,
  isAcceptedProtocolVersion,
  parseAttachRequest,
  parseAnswerBody,
  parseCapabilityEvents,
  parseExtensionIdentity,
  parseFrameReport,
  parseFrameState,
  parseHomeworkBody,
  parseWindowReport,
  supportsCaptureView,
  compareVersions,
  BROWSER_COMMAND_TYPES,
  reject,
  TEMPLATE_ID,
  TEMPLATE_VERSION,
  type SelectionCandidateView,
  type SelectionView,
  type ViewRecord,
} from "./protocol.ts";
import {
  attemptCapabilityView as viewAttemptCapabilities,
  summarize as summarizeCapabilities,
} from "./capability-ledger.ts";
import {
  COMPOSITION_ROOM,
  PLACE,
  isCompositionLesson,
  parseCompositionCommand,
} from "./composition.ts";
import { serveStatic } from "./static.ts";
import { removeOwnRegistry, writeRegistry } from "./registry.ts";
import {
  StateStore,
  type AnswerRecord,
  type AttemptRecord,
  type CommandRecord,
  type FrameRecord,
  type HomeworkRecord,
} from "./store.ts";

/** 心跳间隔 2 秒，超过 8 秒视为失联。 */
const HEARTBEAT_TIMEOUT_MS = 8_000;
/** 指令租约：取走后 15 秒内必须回执，否则按「执行情况未知」处理。 */
const LEASE_MS = 15_000;
const LIT_FRAME_LEASE_MS = 50_000;
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const SESSION_REFRESH_MS = 6 * 60 * 60 * 1000;
const PAIRING_CODE_TTL_MS = 120_000;
const PAIRING_CODE_MAX_FAILURES = 5;
const MAX_BODY_BYTES = 256 * 1024;
/** 去重 ID 只留最近这批，防止一次长实练把状态文件撑大。 */
const MAX_CAPABILITY_EVENT_IDS = 4000;
/** 一份练习最多留 12 张检查画面，多的按时间从旧到新删，别把状态目录堆满。 */
const MAX_FRAMES = 12;
const RENDER_WAIT_MS = 20_000;
/**
 * 一份练习最多留这么多次「拍一张」。走进画室只要三个位置，多出来的按顺序丢掉最旧的，
 * 免得学生一直按把状态文件撑大。
 */
const MAX_VIEWS = 24;

const COOKIE_NAME = "sketch_local_session";
const COOKIE_PATH = "/local-blender/v1";
const API_PREFIX = "/local-blender/v1";
/** 老插件不报会话，所有轮询都记在这一个键下：只能按「单窗口」解析，分不出窗口数。 */
const LEGACY_SESSION_KEY = "legacy";

/** 课程页当前用到的四份练习；v1 协议只对光影课开口。 */
const knownLessons = new Set(["volume", "perspective", "light", "material"]);
const shadowTileTemplate = "light-01-shadow-tile";
const roomShadowTileTemplate = "studio-room-shadow-tile";
const shadowWorkSlot = "studio-room-shadow-tile-composition";
const roomWalkTemplate = "studio-room-walk-around";
// 结构单元的静物台：与画室同一套场景，只差台面上的东西。
const structureRoomTemplate = "studio-room-structure";
// 结构单元按顺序练：第 2 关接第 1 关的副本，第 3 关接第 2 关；副本里的东西原样带下去。
const structureChain: Record<string, string> = {
  "structure-02-jar": "structure-01-lamp-frame",
  "structure-03-book": "structure-02-jar",
  "structure-04-bull": "structure-03-book",
};
const perspectiveChain: Record<string, string> = {
  "perspective-01-face": "perspective-00-box",
  "perspective-02-corner": "perspective-01-face",
  "perspective-03-pitch": "perspective-02-corner",
  "perspective-04-ortho": "perspective-03-pitch",
};
const lessonCarry: Record<string, string> = {
  ...structureChain,
  ...perspectiveChain,
  "material-01-value": "structure-03-book",
  "material-02-roughness": "structure-03-book",
  "material-03-metal": "structure-03-book",
  "material-04-glass": "structure-03-book",
  "material-05-assign": "structure-03-book",
  "space-01-layers": "structure-03-book",
  "space-02-overlap": "space-01-layers",
  "space-03-depth-of-field": "space-02-overlap",
  "space-04-mark-layers": "space-03-depth-of-field",
  "space-05-finish": "space-04-mark-layers",
};
/** 没有上一关副本时，从构图作业另存一份，不写回构图原件。 */
const forksComposition = new Set([
  "structure-01-lamp-frame",
  "perspective-00-box",
  "perspective-01-face",
  "light-04-three-planes",
  "light-04-kinds",
  "light-06-real-source",
  "light-07-contrast",
  "material-01-value",
  "material-02-roughness",
  "material-03-metal",
  "material-04-glass",
  "material-05-assign",
  "space-01-layers",
]);
const SPACE_LAYER_ROLES = [
  { role: "front", primitive: "cube", location: [0, -0.25, 0.08] },
  { role: "middle", primitive: "uv_sphere", location: [0, 0, 0.08] },
  { role: "back", primitive: "cylinder", location: [0, 0.25, 0.08] },
].map((item) => ({ ...item, allowAssets: true }));
const spaceCheckpointLessons = new Set([
  "space-01-layers",
  "space-02-overlap",
  "space-03-depth-of-field",
  "space-04-mark-layers",
]);
const studioRoomSample = "p048-composition-sample";

type UnitName = "light" | "studio" | "composition" | "perspective" | "material" | "space";

/**
 * 关卡 → 练习副本与当前练习槽。键是 `docs/design/levels/*.levels.json` 里的关卡 ID。
 *
 * - `template`：`templatesDir` 下的副本文件名（不含扩展名），起始机位与镜头的差异
 *   烘焙在副本里，连接器不再另传一份关卡配置。
 * - `slot`：这一关的当前练习槽。同一槽再次请求复用同一份，不同关卡各占一槽，
 *   两个构图关因此不会互相顶掉。
 *
 * 明暗三关仍共用第一关的副本与槽：省略 `lessonId` 的 v0.1 老入口行为一字不差。
 */
const lessonTemplates: Record<
  string,
  {
    template: string;
    unit: UnitName;
    slot: string;
    setup?: { objects: unknown[]; isolate?: string[] };
  }
> = {
  // 结构单元：第 2、3 关接着上一关的副本练，别每次从空台面重来。

  [PLACE]: { template: COMPOSITION_ROOM, unit: "composition", slot: COMPOSITION_ROOM },
  "light-01-shadow-tile": { template: shadowTileTemplate, unit: "light", slot: shadowTileTemplate },
  "light-02-rembrandt-key": {
    template: shadowTileTemplate,
    unit: "light",
    slot: shadowTileTemplate,
  },
  "light-03-ask-the-agent": {
    template: shadowTileTemplate,
    unit: "light",
    slot: shadowTileTemplate,
  },
  "studio-01-walk-around": {
    template: "unit-studio",
    unit: "studio",
    slot: "studio-01-walk-around",
  },
  "composition-01-how-big": {
    template: "unit-composition-how-big",
    unit: "composition",
    slot: "composition-01-how-big",
  },
  "composition-02-where": {
    template: "unit-composition-where",
    unit: "composition",
    slot: "composition-02-where",
  },
  [studioRoomSample]: {
    template: "studio-room-composition-sample",
    unit: "composition",
    slot: studioRoomSample,
  },
  // 结构三关共用画室静物台。角色表由每关的 setup 在开练时重写，不另做三份空台面。
  // 第 2、3 关从上一关已归档的副本接续（见 structureChain）。
  "structure-01-lamp-frame": {
    template: "studio-room-structure",
    unit: "studio",
    slot: "structure-01-lamp-frame",
    setup: {
      objects: [
        { role: "lamp-base", primitive: "cube", location: [0, -0.12, 0.015] },
        { role: "lamp-rod", primitive: "cylinder", location: [0, -0.12, 0.13] },
      ],
    },
  },
  "structure-02-jar": {
    template: "studio-room-structure",
    unit: "studio",
    slot: "structure-02-jar",
    setup: { objects: [{ role: "jar", primitive: "cylinder", location: [0, -0.12, 0.1] }] },
  },
  "structure-03-book": {
    template: "studio-room-structure",
    unit: "studio",
    slot: "structure-03-book",
    setup: { objects: [{ role: "book", primitive: "cube", location: [0, -0.12, 0.015] }] },
  },
  "structure-04-bull": {
    template: "studio-room-structure",
    unit: "studio",
    slot: "structure-04-bull",
    setup: { objects: [] },
  },
  "perspective-00-box": {
    template: "studio-room-composition",
    unit: "perspective",
    slot: "perspective-00-box",
    setup: {
      objects: [{ role: "subject-cube", primitive: "cube", location: [0, 0, 0.07] }],
    },
  },
  "perspective-01-face": {
    template: "studio-room-composition",
    unit: "perspective",
    slot: "perspective-01-face",
    setup: { objects: [] },
  },
  "perspective-02-corner": {
    template: "studio-room-composition",
    unit: "perspective",
    slot: "perspective-02-corner",
    setup: { objects: [] },
  },
  "perspective-03-pitch": {
    template: "studio-room-composition",
    unit: "perspective",
    slot: "perspective-03-pitch",
    setup: { objects: [] },
  },
  "perspective-04-ortho": {
    template: "studio-room-composition",
    unit: "perspective",
    slot: "perspective-04-ortho",
    setup: { objects: [] },
  },
  "light-04-three-planes": {
    template: "studio-room-shadow-tile",
    unit: "light",
    slot: "light-04-three-planes",
    setup: {
      objects: [
        {
          role: "subject-cube",
          primitive: "cube",
          location: [-0.3, 0.105, 0.12],
          dimensions: [0.24, 0.24, 0.24],
        },
      ],
      isolate: ["subject-cube"],
    },
  },
  "light-04-kinds": {
    template: "studio-room-shadow-tile",
    unit: "light",
    slot: "light-04-kinds",
    setup: { objects: [], isolate: ["subject-cube"] },
  },
  "material-01-value": {
    template: "studio-room-structure",
    unit: "material",
    slot: "material-01-value",
    setup: { objects: [], isolate: ["jar"] },
  },
  "light-06-real-source": {
    template: "studio-room-shadow-tile",
    unit: "light",
    slot: "light-06-real-source",
    setup: {
      objects: [
        {
          role: "subject-cube",
          primitive: "cube",
          location: [-0.3, 0.105, 0.12],
          dimensions: [0.24, 0.24, 0.24],
        },
      ],
      isolate: ["subject-cube"],
    },
  },
  "light-07-contrast": {
    template: "studio-room-shadow-tile",
    unit: "light",
    slot: "light-07-contrast",
    setup: { objects: [], isolate: ["subject-cube"] },
  },
  "material-02-roughness": {
    template: "studio-room-structure",
    unit: "material",
    slot: "material-02-roughness",
    setup: { objects: [], isolate: ["jar"] },
  },
  "material-03-metal": {
    template: "studio-room-structure",
    unit: "material",
    slot: "material-03-metal",
    setup: { objects: [], isolate: ["jar"] },
  },
  "material-04-glass": {
    template: "studio-room-structure",
    unit: "material",
    slot: "material-04-glass",
    setup: { objects: [], isolate: ["jar", "cup"] },
  },
  "material-05-assign": {
    template: "studio-room-structure",
    unit: "material",
    slot: "material-05-assign",
    setup: { objects: [] },
  },
  "space-01-layers": {
    template: "studio-room-structure",
    unit: "space",
    slot: "space-01-layers",
    setup: {
      objects: SPACE_LAYER_ROLES,
    },
  },
  "space-02-overlap": {
    template: "studio-room-structure",
    unit: "space",
    slot: "space-02-overlap",
    setup: { objects: SPACE_LAYER_ROLES },
  },
  "space-03-depth-of-field": {
    template: "studio-room-structure",
    unit: "space",
    slot: "space-03-depth-of-field",
    setup: { objects: SPACE_LAYER_ROLES },
  },
  "space-04-mark-layers": {
    template: "studio-room-structure",
    unit: "space",
    slot: "space-04-mark-layers",
    setup: { objects: SPACE_LAYER_ROLES },
  },
  "space-05-finish": {
    template: "studio-room-structure",
    unit: "space",
    slot: "space-05-finish",
    setup: { objects: SPACE_LAYER_ROLES },
  },
  "studio-02-identify": {
    template: "studio-room-walk-around",
    unit: "studio",
    slot: "studio-02-identify",
    setup: { objects: [] },
  },
};

export interface ConnectorHooks {
  now(): Date;
  newId(): string;
  probeBlender(executable: string): Promise<string>;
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
  /** 原生 Blender 视窗贴合助手路径；传 null 时停用（单测默认停用，避免操作真实桌面窗口）。 */
  viewportHostPath?: string | null;
  hooks?: Partial<ConnectorHooks>;
}

interface ExtensionRuntime {
  /** 老插件（不发会话）的全局心跳；有会话时一律按 `sessions` 算。 */
  lastSeenAt: string | null;
  document: ExtensionDocument | null;
  problem: ProtocolErrorBody | null;
  /** 最近一次派发后等待回执，避免同一实例并发执行两条指令。 */
  inFlight: { commandId: string; leaseId: string; leaseExpiresAt: string } | null;
  /**
   * 这次运行里见过的扩展会话（第 8、9 节）：`lastSeenAt` 只说「还活着」，
   * 归属另看 `pairing.targetSession`。带上的文档只用来在状态里显示文件名。
   */
  sessions: Record<
    string,
    {
      lastSeenAt: string;
      addonVersion: string | null;
      hostPid?: number | null;
      document: ExtensionDocument | null;
    }
  >;
}

interface BlenderRuntime {
  state: BlenderState;
  version: string | null;
  problem: ProtocolErrorBody | null;
  process: { pid: number | null } | null;
  picking: boolean;
}

function iso(moment: Date): string {
  return moment.toISOString();
}

function samePath(left: string, right: string): boolean {
  const normalize = (value: string) => resolve(value).replaceAll("\\", "/").toLowerCase();
  return normalize(left) === normalize(right);
}

function tokenHash(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function parseCookies(header: string | undefined): Map<string, string> {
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

let placeSetupCache: { objects: unknown[] } | null = null;

function compositionPlaceSetup(): { objects: unknown[] } {
  if (placeSetupCache) return placeSetupCache;
  const path = join(
    import.meta.dirname,
    "..",
    "..",
    "..",
    "docs",
    "design",
    "levels",
    "modeling.levels.json",
  );
  const levels = JSON.parse(readFileSync(path, "utf8")) as {
    levels: Array<{ id: string; setup?: { objects: unknown[] } }>;
  };
  const setup = levels.levels.find((level) => level.id === "composition-00-place")?.setup;
  if (!setup) throw new Error("摆静物关卡没有 setup。");
  placeSetupCache = setup;
  return setup;
}

export class Connector {
  private readonly options: ConnectorOptions;
  private readonly hooks: ConnectorHooks;
  private readonly store: StateStore;
  private readonly server: Server;
  private readonly extension: ExtensionRuntime = {
    lastSeenAt: null,
    document: null,
    problem: null,
    inFlight: null,
    sessions: {},
  };
  private readonly blender: BlenderRuntime;
  private readonly viewport: ViewportBridge;
  private readonly exerciseTemplateKey: string;
  private readonly courseTemplateDigest: string | null;
  private readonly roomTemplates: ReadonlySet<string>;
  private registryWritten = false;
  private port = 0;
  private sweepTimer: NodeJS.Timeout | null = null;
  private attemptCreationQueue: Promise<unknown> = Promise.resolve();

  private constructor(
    options: ConnectorOptions,
    store: StateStore,
    courseTemplateDigest: string | null,
    roomTemplates: ReadonlySet<string>,
  ) {
    this.options = options;
    this.store = store;
    this.courseTemplateDigest = courseTemplateDigest;
    this.roomTemplates = roomTemplates;
    this.exerciseTemplateKey = roomTemplates.has(roomShadowTileTemplate)
      ? roomShadowTileTemplate
      : courseTemplateDigest === null
        ? TEMPLATE_ID
        : shadowTileTemplate;
    this.hooks = {
      now: options.hooks?.now ?? (() => new Date()),
      newId: options.hooks?.newId ?? (() => randomUUID()),
      probeBlender: options.hooks?.probeBlender ?? defaultProbeBlender,
      launchBlender: options.hooks?.launchBlender ?? defaultLaunchBlender,
      pickBlender: options.hooks?.pickBlender ?? defaultPickBlender,
    };
    const state = store.read();
    this.blender = {
      state: state.blenderPath === null ? "unconfigured" : "ready",
      version: state.blenderVersion,
      problem: null,
      process: null,
      picking: false,
    };
    const hostArg =
      options.viewportHostPath !== undefined
        ? options.viewportHostPath
        : options.hooks
          ? null
          : undefined;
    this.viewport = new ViewportBridge(hostArg);
    this.server = createServer((request, response) => {
      void this.handle(request, response);
    });
  }

  static async open(options: ConnectorOptions): Promise<Connector> {
    const templatePath = (key: string) => join(options.templatesDir, `${key}.blend`);
    const hasTemplate = async (key: string) =>
      (
        await stat(templatePath(key)).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== "ENOENT") throw error;
          return null;
        })
      )?.isFile() === true;
    const roomTemplates = new Set<string>();
    for (const key of [
      roomShadowTileTemplate,
      roomWalkTemplate,
      COMPOSITION_ROOM,
      structureRoomTemplate,
    ]) {
      if (await hasTemplate(key)) roomTemplates.add(key);
    }
    const coursePath = templatePath(shadowTileTemplate);
    const courseTemplateDigest = (await hasTemplate(shadowTileTemplate))
      ? createHash("sha256")
          .update(await readFile(coursePath))
          .digest("hex")
      : null;
    const store = await StateStore.open(options.dataDir);
    const connector = new Connector(options, store, courseTemplateDigest, roomTemplates);
    if (options.blenderPath && options.blenderPath !== store.read().blenderPath) {
      await connector.configureBlender(options.blenderPath, { silent: true });
    }
    return connector;
  }

  async listen(port = 0): Promise<number> {
    await new Promise<void>((resolveListen, rejectListen) => {
      this.server.once("error", rejectListen);
      this.server.listen(port, "127.0.0.1", () => {
        this.server.removeListener("error", rejectListen);
        resolveListen();
      });
    });
    const address = this.server.address() as AddressInfo;
    this.port = address.port;
    this.startSweep();
    await this.announceEndpoint();
    await this.announceRegistry();
    return this.port;
  }

  /**
   * 挂进别人的进程（开发服务器）时用它告知对外端口。
   *
   * 挂载模式下连接器不自己 listen，但它要靠端口算同源 Host，否则浏览器
   * 和扩展发来的请求都会被 403 挡掉。宿主的端口是多少，这里就写成多少。
   */
  adoptPort(port: number): void {
    this.port = port;
    this.startSweep();
    void this.announceEndpoint();
    void this.announceRegistry();
  }

  /** 把同一套请求处理交给宿主挂载；调用方负责在收到请求时调用返回值。 */
  handler(): (request: IncomingMessage, response: ServerResponse) => void {
    return (request, response) => {
      void this.handle(request, response);
    };
  }

  private startSweep(): void {
    if (this.sweepTimer) return;
    this.sweepTimer = setInterval(() => {
      void this.sweep().catch(() => undefined);
    }, 2_000);
    this.sweepTimer.unref();
  }

  /**
   * 把当前地址写进状态目录。
   *
   * 端口只有一个：挂载模式跟着网页走，独立运行时默认 47821（见 TEAM.md 的端口表）。
   * 学生不该被要求记住这件事：扩展的配对框留空时会读这个文件。写不下来也不影响上课，还有手填地址这条退路。
   */
  private async announceEndpoint(): Promise<void> {
    try {
      await mkdir(this.options.dataDir, { recursive: true });
      const payload = { baseUrl: this.address, updatedAt: iso(this.hooks.now()) };
      await writeFile(
        join(this.options.dataDir, "endpoint.json"),
        `${JSON.stringify(payload, null, 2)}\n`,
        "utf8",
      );
    } catch {
      // 目录只读、磁盘满之类的情况：静默跳过，不阻断开课。
    }
  }

  get address(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  /**
   * 写本机登记（第 9.1 节）：插件靠它找到课堂，学生不输入地址。
   *
   * 只有显式给了 `profile` 才写——自动化测试与隔离试产不给，就不会在学生那份
   * 登记里留下自己的端口。写不下来也不阻断开课，插件还有手填地址这条退路。
   */
  private async announceRegistry(): Promise<void> {
    const profile = this.options.profile;
    const dir = this.options.registryDir;
    if (profile === undefined || dir === undefined) return;
    this.registryWritten = true;
    try {
      await writeRegistry(dir, {
        profile,
        baseUrl: this.address,
        dataDir: this.options.dataDir,
        startedAt: iso(this.hooks.now()),
      });
    } catch {
      // 目录只读、磁盘满：静默跳过。
    }
  }

  async close(): Promise<void> {
    if (this.sweepTimer) clearInterval(this.sweepTimer);
    await this.viewport.close().catch(() => undefined);
    await new Promise<void>((resolveClose) => this.server.close(() => resolveClose()));
    if (this.registryWritten && this.options.profile && this.options.registryDir) {
      // 只删本进程写的那一份：同 profile 已经起了新连接器时，登记归它。
      await removeOwnRegistry(this.options.registryDir, this.options.profile).catch(
        () => undefined,
      );
    }
    await this.store.release();
  }

  // ---------------------------------------------------------------- HTTP 外壳

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    try {
      const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "127.0.0.1"}`);
      if (url.pathname === API_PREFIX || url.pathname.startsWith(`${API_PREFIX}/`)) {
        await this.handleApi(request, response, url);
        return;
      }
      if (url.pathname.startsWith("/local-blender/")) {
        await this.handleLegacy(request, response, url);
        return;
      }
      if (request.method !== "GET" && request.method !== "HEAD") {
        reject(405, "该路径只接受读取。");
      }
      const served = await serveStatic(this.options.webRoot, url.pathname, response);
      if (!served) {
        response.writeHead(404, { "Cache-Control": "no-store" }).end();
      }
    } catch (error) {
      this.writeError(response, error);
    }
  }

  private writeError(response: ServerResponse, error: unknown): void {
    if (response.headersSent) {
      response.end();
      return;
    }
    if (error instanceof ProtocolError) {
      this.sendJson(response, error.status, { error: error.toBody() });
      return;
    }
    if (error instanceof HttpError) {
      this.sendJson(response, error.status, {
        error: { code: "invalid_request" satisfies ErrorCode, message: error.message },
      });
      return;
    }
    this.sendJson(response, 500, {
      error: {
        code: "storage_failed" satisfies ErrorCode,
        message: error instanceof Error ? error.message : "连接器内部错误。",
      },
    });
  }

  private sendJson(response: ServerResponse, status: number, body: unknown): void {
    const text = JSON.stringify(body);
    response.writeHead(status, {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Length": String(Buffer.byteLength(text)),
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    response.end(text);
  }

  /**
   * 环回、Host、来源三重校验。跨站请求在拿到会话之前就被拒，不留下任何记录。
   */
  private assertLocal(request: IncomingMessage): string {
    const remote = request.socket.remoteAddress;
    if (remote !== "127.0.0.1" && remote !== "::ffff:127.0.0.1" && remote !== "::1") {
      fail(403, "origin_forbidden", "本机接口只接受环回地址访问。");
    }
    const host = request.headers.host ?? "";
    if (host !== `127.0.0.1:${this.port}` && host !== `localhost:${this.port}`) {
      fail(403, "origin_forbidden", "请从本机课程页面操作。");
    }
    return host;
  }

  private isAllowedRemoteOrigin(origin: string | undefined): boolean {
    if (!origin) return false;
    if (/^https:\/\/([a-z0-9-]+\.)?sheencity\.(com|cn)(:\d+)?$/i.test(origin)) return true;
    return (this.options.allowedOrigins ?? []).includes(origin);
  }

  private applyCorsHeaders(request: IncomingMessage, response: ServerResponse): void {
    const origin = request.headers.origin;
    if (!origin || !this.isAllowedRemoteOrigin(origin)) return;
    response.setHeader("Access-Control-Allow-Origin", origin);
    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    response.setHeader("Access-Control-Allow-Private-Network", "true");
    response.setHeader("Vary", "Origin");
  }

  /** 浏览器写请求必须同源（或经授权的光辉城市域名）且是 JSON；扩展走 bearer，不受此限。 */
  private assertBrowserRequest(request: IncomingMessage, host: string): void {
    const origin = request.headers.origin;
    const remoteAllowed = this.isAllowedRemoteOrigin(origin);
    if (request.headers["sec-fetch-site"] === "cross-site" && !remoteAllowed) {
      fail(403, "origin_forbidden", "请从本机课程页面操作。");
    }
    const method = request.method ?? "GET";
    if (method === "POST") {
      if (origin !== `http://${host}` && !remoteAllowed) {
        fail(403, "origin_forbidden", "请从本机课程页面操作。");
      }
      const contentType = request.headers["content-type"] ?? "";
      const length = Number(request.headers["content-length"] ?? "0");
      if (length > 0 && !contentType.toLowerCase().startsWith("application/json")) {
        fail(400, "invalid_request", "写请求必须是 application/json。");
      }
    }
  }

  private async readBody(request: IncomingMessage): Promise<unknown> {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of request) {
      const buffer = chunk as Buffer;
      size += buffer.length;
      if (size > MAX_BODY_BYTES) fail(400, "invalid_request", "请求体过大。");
      chunks.push(buffer);
    }
    if (size === 0) return undefined;
    try {
      return JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      fail(400, "invalid_request", "请求体不是合法 JSON。");
    }
  }

  // ----------------------------------------------------------------- 会话

  private requireSessionId(request: IncomingMessage): string {
    const cookies = parseCookies(request.headers.cookie);
    const sessionId = cookies.get(COOKIE_NAME);
    if (!sessionId) fail(401, "session_required", "请先建立本机会话。");
    const session = this.store.read().sessions[sessionId];
    if (!session) fail(401, "session_required", "本机会话已失效，请刷新页面。");
    if (Date.parse(session.expiresAt) <= this.hooks.now().getTime()) {
      fail(401, "session_required", "本机会话已过期，请刷新页面。");
    }
    return sessionId;
  }

  private async touchSession(sessionId: string): Promise<void> {
    const session = this.store.read().sessions[sessionId];
    if (!session) return;
    const remaining = Date.parse(session.expiresAt) - this.hooks.now().getTime();
    if (remaining > SESSION_REFRESH_MS) return;
    const expiresAt = iso(new Date(this.hooks.now().getTime() + SESSION_TTL_MS));
    await this.store.mutate((state) => {
      const record = state.sessions[sessionId];
      if (record) record.expiresAt = expiresAt;
    });
  }

  private requireExtensionToken(request: IncomingMessage): void {
    const header = request.headers.authorization ?? "";
    const match = /^Bearer (.+)$/.exec(header);
    if (!match?.[1]) fail(401, "extension_unpaired", "需要扩展配对凭据。");
    const pairing = this.store.read().pairing;
    if (!pairing) fail(401, "extension_unpaired", "本机尚未配对 Blender 扩展。");
    const presented = tokenHash(match[1]);
    // 「接入此窗口」换窗后，原窗口的凭据仍然有效（它只是不再是选定窗口），
    // 这样它还能继续轮询、出现在 candidates 里；显式重配才把旧凭据一并撤掉。
    if (presented !== pairing.tokenHash && !pairing.retiredTokenHashes.includes(presented)) {
      fail(401, "extension_unpaired", "配对凭据无效，请在 Blender 面板重新配对。");
    }
  }

  /**
   * 扩展报的实例标识必须是本机认得的。
   *
   * 认的是一个集合而不是单个值：「接入此窗口」换窗时可能带来另一个 Blender 安装的
   * 实例标识，而原窗口还在轮询——只认最新那个会把原窗口当场 401 掉。
   */
  private requireKnownInstance(value: unknown): string {
    const pairing = this.store.read().pairing;
    if (!pairing) fail(401, "extension_unpaired", "本机尚未配对 Blender 扩展。");
    const instanceId = typeof value === "string" ? value : "";
    if (instanceId !== pairing.instanceId && !pairing.trustedInstanceIds.includes(instanceId)) {
      fail(401, "extension_unpaired", "这个 Blender 实例不是当前配对的实例。");
    }
    return instanceId;
  }

  // ----------------------------------------------------------------- 路由

  private async handleApi(
    request: IncomingMessage,
    response: ServerResponse,
    url: URL,
  ): Promise<void> {
    const host = this.assertLocal(request);
    const path = url.pathname.slice(API_PREFIX.length);
    const method = request.method ?? "GET";

    // 扩展接口自带 bearer，先于浏览器同源校验。
    if (path.startsWith("/extension/")) {
      return this.handleExtension(request, response, path, method);
    }

    this.applyCorsHeaders(request, response);
    if (method === "OPTIONS") {
      if (this.isAllowedRemoteOrigin(request.headers.origin)) {
        response.writeHead(204).end();
        return;
      }
      fail(403, "origin_forbidden", "请从本机课程页面操作。");
    }

    this.assertBrowserRequest(request, host);

    if (path === "/browser/session" && method === "POST") {
      await this.readBody(request);
      const sessionId = this.hooks.newId();
      const now = this.hooks.now();
      const expiresAt = iso(new Date(now.getTime() + SESSION_TTL_MS));
      await this.store.mutate((state) => {
        state.sessions[sessionId] = { createdAt: iso(now), expiresAt };
      });
      const isHttpsRemote = Boolean(
        request.headers.origin?.startsWith("https://") &&
          this.isAllowedRemoteOrigin(request.headers.origin),
      );
      const sameSite = isHttpsRemote ? "SameSite=None; Secure" : "SameSite=Strict";
      response.setHeader(
        "Set-Cookie",
        `${COOKIE_NAME}=${sessionId}; HttpOnly; ${sameSite}; Path=${COOKIE_PATH}; Max-Age=${Math.floor(
          SESSION_TTL_MS / 1000,
        )}`,
      );
      if (this.options.packageBuild) {
        response.setHeader("X-Sketch-Package-Build", this.options.packageBuild);
      }
      this.sendJson(response, 200, { protocolVersion: PROTOCOL_VERSION, expiresAt });
      return;
    }

    const sessionId = this.requireSessionId(request);
    await this.sweep();

    if (path === "/status" && method === "GET") {
      // 不带 `lessonId` 时只看默认模板槽，与 v0.1 一致；带上学区就按关卡找那一份。
      this.sendJson(response, 200, this.statusView(sessionId, url.searchParams.get("lessonId")));
      await this.touchSession(sessionId);
      return;
    }

    if (path === "/viewport" && method === "GET") {
      this.sendJson(response, 200, this.viewport.status(this.activeBlenderPid()));
      return;
    }

    if (path === "/viewport" && method === "POST") {
      const body = asBody(await this.readBody(request));
      const mode = body["mode"];
      if (mode !== "inline" && mode !== "fullscreen" && mode !== "hidden" && mode !== "detached") {
        fail(400, "invalid_request", "字段 mode 必须是 inline、fullscreen、hidden 或 detached。");
      }
      let rect: ViewportRect | undefined;
      if (body["rect"] !== undefined) {
        const rawRect = asBody(body["rect"]);
        const x = Number(rawRect["x"]);
        const y = Number(rawRect["y"]);
        const width = Number(rawRect["width"]);
        const height = Number(rawRect["height"]);
        if (![x, y, width, height].every((item) => Number.isFinite(item))) {
          fail(400, "invalid_request", "视窗坐标 rect 必须是有限数字。");
        }
        rect = { x, y, width, height };
      }
      let slot: ViewportSlot | undefined;
      if (body["slot"] !== undefined) {
        const rawSlot = asBody(body["slot"]);
        const left = Number(rawSlot["left"]);
        const top = Number(rawSlot["top"]);
        const width = Number(rawSlot["width"]);
        const height = Number(rawSlot["height"]);
        if (
          ![left, top, width, height].every((item) => Number.isFinite(item)) ||
          left < 0 ||
          top < 0 ||
          width <= 0 ||
          height <= 0 ||
          left + width > 1.001 ||
          top + height > 1.001
        ) {
          fail(400, "invalid_request", "视窗 slot 必须是客户区内的 0 到 1 比例。");
        }
        slot = { left, top, width, height };
      }
      const hostTitle = typeof body["hostTitle"] === "string" ? body["hostTitle"] : undefined;
      // 缺省和显式 false 要分开：「独立窗口」不带 focus 时按「叫到前面」处理。
      const focus = body["focus"] === undefined ? undefined : body["focus"] === true;
      const status = this.viewport.sync(this.activeBlenderPid(), {
        mode: mode as ViewportMode,
        ...(slot ? { slot } : {}),
        ...(rect ? { rect } : {}),
        ...(hostTitle ? { hostTitle } : {}),
        ...(focus === undefined ? {} : { focus }),
      });
      this.sendJson(response, 200, status);
      return;
    }

    if (path === "/setup/blender-picker" && method === "POST") {
      await this.readBody(request);
      await this.startPicker(response);
      return;
    }

    if (path === "/setup/blender-launch" && method === "POST") {
      await this.readBody(request);
      this.sendJson(response, 200, await this.launchClassroomBlender());
      return;
    }

    if (path === "/pairing-codes" && method === "POST") {
      await this.readBody(request);
      const code = await this.issuePairingCode();
      this.sendJson(response, 200, code);
      return;
    }

    if (path === "/attempts" && method === "POST") {
      const body = asBody(await this.readBody(request));
      // Keep the current-attempt comparison and copy creation in one serial operation.
      const creation = this.attemptCreationQueue.then(() =>
        this.createOrReuseAttempt(sessionId, body),
      );
      this.attemptCreationQueue = creation.catch(() => undefined);
      const view = await creation;
      this.sendJson(response, 200, view);
      return;
    }

    if (path === "/submissions" && method === "GET") {
      const lessonId = url.searchParams.get("lessonId");
      if (lessonId !== null && lessonTemplates[lessonId] === undefined) {
        fail(400, "invalid_request", "没有这门课的提交列表。");
      }
      this.sendJson(response, 200, this.submissionList(lessonId));
      return;
    }

    if (path === "/capabilities" && method === "GET") {
      this.sendJson(response, 200, {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: summarizeCapabilities(Object.values(this.store.read().attempts)),
      });
      await this.touchSession(sessionId);
      return;
    }

    const segments = path.split("/").filter((segment) => segment.length > 0);

    if (segments[0] === "attempts" && segments.length >= 2) {
      const attemptId = segments[1];
      if (!isUuid(attemptId)) fail(404, "attempt_not_found", "没有这份练习。");
      const attempt = this.store.read().attempts[attemptId];
      if (!attempt) fail(404, "attempt_not_found", "没有这份练习。");

      if (segments.length === 2 && method === "GET") {
        this.sendJson(
          response,
          200,
          this.attemptView(attempt, sessionId, url.searchParams.get("lessonId")),
        );
        await this.touchSession(sessionId);
        return;
      }

      if (segments.length === 3 && segments[2] === "commands" && method === "POST") {
        const body = asBody(await this.readBody(request));
        const command = await this.enqueueCommand(attempt, body);
        this.sendJson(response, 202, this.commandView(command));
        return;
      }

      if (segments.length === 3 && segments[2] === "capabilities" && method === "GET") {
        this.sendJson(response, 200, viewAttemptCapabilities(attempt));
        await this.touchSession(sessionId);
        return;
      }

      if (segments.length === 3 && segments[2] === "outcome" && method === "POST") {
        const body = asBody(await this.readBody(request));
        const view = await this.recordOutcome(attempt, body);
        this.sendJson(response, 200, view);
        return;
      }

      if (segments.length === 3 && segments[2] === "frames" && method === "GET") {
        this.sendJson(response, 200, {
          attemptId: attempt.attemptId,
          frames: await Promise.all(
            attempt.frames.map((frame) => this.frameView(attempt.attemptId, frame)),
          ),
        });
        await this.touchSession(sessionId);
        return;
      }

      if (segments.length === 4 && segments[2] === "frames" && method === "GET") {
        const fileName = segments[3] ?? "";
        const commandId = fileName.endsWith(".png") ? fileName.slice(0, -4) : "";
        const frame = attempt.frames.find((item) => item.commandId === commandId);
        if (!frame) fail(404, "frame_not_found", "没有这张画面。");
        // `image=frame` 固定取「点击检查那一刻的实机原图」，不让随后的正式渲染顶替它。
        if (url.searchParams.get("image") === "frame") {
          const info = await stat(frame.filePath).catch(() => null);
          if (!info?.isFile() || info.size === 0) {
            fail(404, "frame_not_found", "这次检查的实机画面不在本机了，重新点一次检查即可重拍。");
          }
          await this.sendFrameFile(response, frame.filePath);
          return;
        }
        const picture = await this.picture(attemptId, commandId, frame.filePath, frame.render);
        if (!picture.path) fail(404, "frame_not_found", "这张画面仍在生成或已不在本机。");
        await this.sendFrameFile(response, picture.path);
        return;
      }

      if (segments.length === 3 && segments[2] === "homework" && method === "POST") {
        const body = asBody(await this.readBody(request));
        const archived = await this.archiveHomework(attempt, body);
        this.sendJson(response, archived.status, archived.view);
        return;
      }

      if (segments.length === 3 && segments[2] === "homework" && method === "GET") {
        this.sendJson(response, 200, {
          attemptId: attempt.attemptId,
          homework: await this.homeworkViews(
            Object.values(this.store.read().homework).filter(
              (homework) => homework.attemptId === attempt.attemptId,
            ),
          ),
        });
        await this.touchSession(sessionId);
        return;
      }

      if (segments.length === 3 && segments[2] === "submissions" && method === "POST") {
        const body = asBody(await this.readBody(request));
        const command = await this.enqueueSubmission(attempt, body);
        this.sendJson(response, 202, this.commandView(command));
        return;
      }

      if (segments.length === 4 && segments[2] === "commands" && method === "GET") {
        const commandId = segments[3];
        if (!isUuid(commandId)) fail(404, "command_not_found", "没有这条指令。");
        const command = this.store.read().commands[commandId];
        if (!command || command.attemptId !== attempt.attemptId) {
          fail(404, "command_not_found", "没有这条指令。");
        }
        this.sendJson(response, 200, this.commandView(command));
        return;
      }
    }

    if (segments[0] === "submissions" && segments.length >= 2) {
      const submissionId = segments[1];
      if (!isUuid(submissionId)) fail(404, "submission_not_found", "没有这份提交。");
      const submission = this.store.read().submissions[submissionId];
      if (!submission) fail(404, "submission_not_found", "没有这份提交。");

      if (segments.length === 2 && method === "GET") {
        this.sendJson(response, 200, {
          sessionId,
          attemptId: submission.attemptId,
          templateId: submission.templateId,
          templateVersion: submission.templateVersion,
          submissionId: submission.submissionId,
          savedAt: submission.savedAt,
          explanation: submission.explanation,
          initialSnapshot: submission.initialSnapshot,
          finalSnapshot: submission.finalSnapshot,
        });
        return;
      }

      if (segments.length === 3 && segments[2] === "file" && method === "GET") {
        await this.sendSubmissionFile(response, submission.submissionId);
        return;
      }
    }

    if (segments[0] === "homework" && segments.length <= 3 && method === "GET") {
      if (segments.length === 1) {
        const lessonId = url.searchParams.get("lessonId");
        if (lessonId === null) {
          fail(400, "invalid_request", "按关卡查作业要带 lessonId。");
        }
        if (lessonTemplates[lessonId] === undefined) {
          fail(400, "invalid_request", "没有这门课的作业列表。");
        }
        // 按关卡跨练习汇总：学生换过练习、重开过副本，同一关的作业仍是同一条线。
        this.sendJson(response, 200, {
          lessonId,
          homework: await this.homeworkViews(
            Object.values(this.store.read().homework).filter(
              (homework) => homework.lessonId === lessonId,
            ),
          ),
        });
        await this.touchSession(sessionId);
        return;
      }

      const homeworkId = segments[1] ?? "";
      if (!isUuid(homeworkId)) fail(404, "homework_not_found", "没有这条作业。");
      const homework = this.store.read().homework[homeworkId];
      if (!homework) fail(404, "homework_not_found", "没有这条作业。");

      if (segments.length === 2) {
        this.sendJson(response, 200, await this.homeworkView(homework));
        await this.touchSession(sessionId);
        return;
      }

      if (segments[2] === "image.png") {
        await this.sendHomeworkFile(response, homework);
        return;
      }
    }

    if (segments[0] === "answers" && segments.length <= 2) {
      if (method === "POST" && segments.length === 1) {
        const answer = parseAnswerBody(await this.readBody(request));
        const record = await this.store.mutate((next): AnswerRecord => {
          const previous = next.answers[answer.questionId];
          if (previous) {
            if ((previous.kind ?? "look") !== answer.kind) {
              fail(409, "request_conflict", "该题号已有另一种作答记录。");
            }
            if (previous.kind !== "reflect" || answer.kind !== "reflect") return previous;
            if (
              previous.text === answer.text &&
              previous.selfCheck.length === answer.selfCheck.length &&
              previous.selfCheck.every((item, index) => item === answer.selfCheck[index])
            ) {
              return previous;
            }
            next.reflectionHistory ??= {};
            (next.reflectionHistory[answer.questionId] ??= []).push(previous);
          }
          const common = { answeredAt: iso(this.hooks.now()) };
          const current =
            "answer" in answer
              ? { ...answer, ...common, passed: answer.choice === answer.answer }
              : { ...answer, ...common };
          next.answers[answer.questionId] = current;
          return current;
        });
        this.sendJson(response, 200, this.answerView(record));
        await this.touchSession(sessionId);
        return;
      }

      if (method === "GET") {
        const state = this.store.read();
        if (segments.length === 2) {
          const questionId = decodeURIComponent(segments[1] ?? "");
          const found = Object.hasOwn(state.answers, questionId)
            ? state.answers[questionId]
            : undefined;
          if (!found) fail(404, "answer_not_found", "这道题还没有作答记录。");
          const view = this.answerView(found);
          this.sendJson(
            response,
            200,
            url.searchParams.get("history") === "true"
              ? { answers: [...(state.reflectionHistory?.[questionId] ?? []), view] }
              : view,
          );
          await this.touchSession(sessionId);
          return;
        }
        const answers = Object.values(state.answers).map((item) => this.answerView(item));
        const unitId = url.searchParams.get("unitId");
        const filtered =
          unitId === null ? answers : answers.filter((item) => item.unitId === unitId);
        this.sendJson(response, 200, {
          ...(unitId === null ? {} : { unitId }),
          answers: filtered.sort((left, right) => right.answeredAt.localeCompare(left.answeredAt)),
        });
        await this.touchSession(sessionId);
        return;
      }
    }

    fail(404, "invalid_request", "没有这个接口。");
  }

  private answerView(record: AnswerRecord) {
    return {
      ...record,
      kind: record.kind ?? "look",
      unitId: record.questionId.split(":")[0] ?? record.unitId,
    };
  }

  private async handleExtension(
    request: IncomingMessage,
    response: ServerResponse,
    path: string,
    method: string,
  ): Promise<void> {
    if (method !== "POST")
      fail(405 as unknown as number, "invalid_request", "扩展接口只接受 POST。");

    if (path === "/extension/pair") {
      const body = asBody(await this.readBody(request));
      const result = await this.pairExtension(body);
      this.sendJson(response, 200, result);
      return;
    }

    // 「接入此窗口」自带身份、不要旧凭据：它本身就是来换一份新 bearer 的。
    if (path === "/extension/attach") {
      const body = asBody(await this.readBody(request));
      const result = await this.attachWindow(body);
      this.sendJson(response, result.status, result.body);
      return;
    }

    this.requireExtensionToken(request);
    const pairing = this.store.read().pairing;
    if (!pairing) fail(401, "extension_unpaired", "本机尚未配对 Blender 扩展。");

    if (path === "/extension/poll") {
      const body = asBody(await this.readBody(request));
      const result = await this.poll(body);
      this.sendJson(response, 200, result);
      return;
    }

    if (path === "/extension/capability-events") {
      const body = asBody(await this.readBody(request));
      const result = await this.receiveCapabilityEvents(body);
      this.sendJson(response, 200, result);
      return;
    }

    if (path === "/extension/receipts") {
      const body = asBody(await this.readBody(request));
      await this.receiveReceipt(body);
      this.sendJson(response, 200, { accepted: true });
      return;
    }

    fail(404, "invalid_request", "没有这个扩展接口。");
  }

  /** 旧课程页仍在用的 `POST /local-blender/:lesson`，只负责把个人副本交给 Blender。 */
  private async handleLegacy(
    request: IncomingMessage,
    response: ServerResponse,
    url: URL,
  ): Promise<void> {
    const host = this.assertLocal(request);
    if (request.method !== "POST")
      fail(405 as unknown as number, "invalid_request", "只接受 POST。");
    this.assertBrowserRequest(request, host);
    const lesson = url.pathname.slice("/local-blender/".length);
    if (!knownLessons.has(lesson)) fail(404, "template_not_found", "没有这份练习。");
    await this.readBody(request);
    const attempt = await this.createLegacyCopy(lesson);
    this.sendJson(response, 202, { lesson, exerciseId: attempt });
  }

  // ----------------------------------------------------------------- 状态

  /**
   * 目标窗口是否在线。
   *
   * 第 8 节之后，只有配对时兑换短码的那扇窗口的心跳算数；别的窗口轮询得再勤，
   * 也不会把「在线」点亮——不然网页永远看不出该用哪扇窗口。
   */
  private isExtensionOnline(): boolean {
    const pairing = this.store.read().pairing;
    if (!pairing) return false;
    if (pairing.targetSession !== null) {
      const session = this.extension.sessions[pairing.targetSession];
      if (!session) return false;
      return this.hooks.now().getTime() - Date.parse(session.lastSeenAt) <= HEARTBEAT_TIMEOUT_MS;
    }
    // 老插件不发会话：仍按旧口径看全局心跳。
    if (this.extension.lastSeenAt === null) return false;
    return (
      this.hooks.now().getTime() - Date.parse(this.extension.lastSeenAt) <= HEARTBEAT_TIMEOUT_MS
    );
  }

  /**
   * 心跳窗口内还在轮询的**真实会话**。
   *
   * 老插件的轮询记在 `legacy` 键下，不是会话 ID：既不能当候选窗口（状态里要求 UUID），
   * 也数不出几扇窗口，所以这里一律排除，另看 `extension.lastSeenAt`。
   */
  private activeSessions(): {
    session: string;
    addonVersion: string | null;
    lastSeenAt: string;
  }[] {
    const now = this.hooks.now().getTime();
    return Object.entries(this.extension.sessions)
      .filter(([session]) => session !== LEGACY_SESSION_KEY)
      .filter(([, entry]) => now - Date.parse(entry.lastSeenAt) <= HEARTBEAT_TIMEOUT_MS)
      .map(([session, entry]) => ({
        session,
        addonVersion: entry.addonVersion,
        lastSeenAt: entry.lastSeenAt,
      }));
  }

  /**
   * 老配对遇上「会报会话」的新窗口。
   *
   * 旧插件留下的凭据没有选定；若这时报会话的窗口在轮询，它其实是新插件——
   * 既不能按旧单窗口放它进来（那就又变成「报到顺序决定目标」），也不能给它派活。
   * 唯一出路是学生在面板里「接入此窗口」，把配对切成有会话的那一种。
   */
  private legacyWithModernWindow(): boolean {
    const pairing = this.store.read().pairing;
    if (!pairing || pairing.selectionMode !== "legacy") return false;
    return this.activeSessions().length > 0;
  }

  /** 老插件（不发会话）的心跳是否还在：它只能按单窗口用，选不出窗口。 */
  private legacyHeartbeatAlive(): boolean {
    if (this.extension.lastSeenAt === null) return false;
    return (
      this.hooks.now().getTime() - Date.parse(this.extension.lastSeenAt) <= HEARTBEAT_TIMEOUT_MS
    );
  }

  /** 目标窗口当前上报的插件版本（以最新心跳为准，配对的初始值只作兜底）。 */
  private targetAddonVersion(): string | null {
    const pairing = this.store.read().pairing;
    if (!pairing) return null;
    if (pairing.targetSession === null) return pairing.addonVersion;
    return this.extension.sessions[pairing.targetSession]?.addonVersion ?? pairing.addonVersion;
  }

  private extensionState(): ExtensionState {
    const pairing = this.store.read().pairing;
    if (!pairing) return "unpaired";
    if (this.extension.problem) return "incompatible";
    return this.isExtensionOnline() ? "online" : "offline";
  }

  private blenderState(): BlenderState {
    if (this.blender.picking) return "picking";
    const state = this.store.read();
    if (state.blenderPath === null) return "unconfigured";
    if (state.blenderVersion !== null && !isSupportedVersion(state.blenderVersion)) {
      return "incompatible";
    }
    if (this.blender.state === "starting") return "starting";
    if (this.blender.process) return "running";
    return "ready";
  }

  /**
   * 练习状态由「上次显式状态 + 当前扩展心跳」共同决定，不单独持久化连接与否，
   * 这样关掉 Blender、切到别的工程都能在下次读取时体现出来。
   */
  private attemptState(attempt: AttemptRecord): AttemptState {
    if (attempt.state === "submitted" || attempt.state === "error") return attempt.state;

    const online = this.isExtensionOnline();
    const document = this.extension.document;
    const sameExercise =
      document !== null &&
      document.path !== null &&
      samePath(document.path, attempt.exercisePath) &&
      document.template?.templateId === attempt.templateId &&
      document.template.templateVersion === attempt.templateVersion;
    if (online && sameExercise) return "connected";
    if (attempt.initialSnapshot) return online ? "different_project" : "disconnected";

    const opening =
      this.blenderState() === "starting" ||
      attempt.commands.some((id) => {
        const command = this.store.read().commands[id];
        return (
          command?.type === "open_exercise" &&
          (command.state === "queued" || command.state === "running")
        );
      });
    return opening ? "opening" : attempt.state;
  }

  private attemptView(
    attempt: AttemptRecord,
    sessionId: string,
    requested?: string | null,
  ): AttemptView {
    // 网页要知道这份实练开的是哪个单元的副本：三份副本的 `templateId` 都是 `light`
    // （扩展只认这一个身份），只靠模板 ID 分不出来。
    const lessonId =
      attempt.sharedComposition && isCompositionLesson(requested) ? requested : attempt.lessonId;
    const lesson = lessonId === undefined ? null : (lessonTemplates[lessonId] ?? null);
    return {
      sessionId,
      attemptId: attempt.attemptId,
      templateId: attempt.templateId,
      templateVersion: attempt.templateVersion,
      ...(lessonId === undefined ? {} : { lessonId }),
      ...(lesson === null ? {} : { unit: lesson.unit }),
      ...(attempt.practiceSource === undefined ? {} : { practiceSource: attempt.practiceSource }),
      state: this.attemptState(attempt),
      initialSnapshot: attempt.initialSnapshot,
      submissionId: attempt.submissionId,
      problem: attempt.problem,
      views: attempt.views,
    };
  }

  /** 每个练习槽各留一份当前练习；状态接口按槽取那一份。 */
  private attemptForSlot(slot: string): AttemptRecord | null {
    const state = this.store.read();
    const attemptId = state.attemptBySlot[slot];
    if (!attemptId) return null;
    return state.attempts[attemptId] ?? null;
  }

  /**
   * 当前练习。`lessonId` 缺省时只看默认模板槽（v0.1 口径：换了模板，旧练习就不再是
   * "当前"）；带上学区就按关卡找它自己那一槽，两关并用时才分得清。
   */
  private currentAttempt(lessonId?: string | null): AttemptRecord | null {
    return this.attemptForSlot(this.resolveLesson(lessonId).slot);
  }

  private activeBlenderPid(): number | null {
    if (!this.isExtensionOnline()) return null;
    const pairing = this.store.read().pairing;
    const targetSession = pairing?.targetSession ?? null;
    if (targetSession !== null) {
      const pid = this.extension.sessions[targetSession]?.hostPid;
      if (typeof pid === "number" && pid > 0) return pid;
    } else {
      const legacyPid = this.extension.sessions[LEGACY_SESSION_KEY]?.hostPid;
      if (typeof legacyPid === "number" && legacyPid > 0) return legacyPid;
    }
    const launchedPid = this.blender.process?.pid;
    return typeof launchedPid === "number" && launchedPid > 0 ? launchedPid : null;
  }

  private statusView(sessionId: string, lessonId?: string | null): object {
    const attempt = this.currentAttempt(lessonId);
    const state = this.store.read();
    const pairing = state.pairing;
    const active = this.activeSessions();
    const target =
      pairing === null
        ? null
        : {
            // `null` 表示配对来自不发会话的老插件，只能按单窗口解析。
            sessionId: pairing.targetSession,
            addonVersion: this.targetAddonVersion(),
            lastSeenAt:
              pairing.targetSession === null
                ? this.extension.lastSeenAt
                : (this.extension.sessions[pairing.targetSession]?.lastSeenAt ?? null),
            online: this.isExtensionOnline(),
            captureView: supportsCaptureView(this.targetAddonVersion()),
          };
    return {
      protocolVersion: PROTOCOL_VERSION,
      // 连接器支持的指令：网页据此判断某条指令是不是「连接器不认识」而不是「插件不认识」。
      commands: BROWSER_COMMAND_TYPES,
      blender: {
        state: this.blenderState(),
        version: state.blenderVersion,
        problem: this.blender.problem,
      },
      extension: {
        state: this.extensionState(),
        lastSeenAt: this.extension.lastSeenAt,
        problem: this.extension.problem,
        target,
        legacy: pairing !== null && pairing.selectionMode === "legacy",
        conflict:
          active.length > 1
            ? {
                activeSessions: active.length,
                message:
                  "本机有两个 Blender 窗口同时连着课堂，指令只发给选定窗口；要换窗口，请在那一扇里点「接入此窗口」。",
              }
            : null,
        // 第 9.5 节：谁在被使用（selection）与谁还活着（candidates）分开给。
        selection: this.selectionView(attempt),
        candidates: this.candidateViews(),
      },
      viewport: this.viewport.status(this.activeBlenderPid()),
      attempt: attempt ? this.attemptView(attempt, sessionId, lessonId) : null,
    };
  }

  /**
   * 「学生选定的那扇窗口」。
   *
   * 四种情形分开给：没有配对（等学生点启动／接入）、老插件单窗口（`null`，
   * 网页显示「插件版本未知」）、有配对但还没选（`waiting`）、选了（在线／离线）。
   * 心跳永远不改这个状态——只有显式启动与「接入此窗口」会改。
   */
  private selectionView(attempt: AttemptRecord | null): SelectionView | null {
    const pairing = this.store.read().pairing;
    if (pairing === null) return this.waitingSelection();
    if (pairing.selectionMode === "legacy") return null;
    if (pairing.targetSession === null) return this.waitingSelection();

    const session = this.extension.sessions[pairing.targetSession] ?? null;
    const online = this.isExtensionOnline();
    const document = session?.document ?? this.extension.document;
    const addonVersion = session?.addonVersion ?? pairing.addonVersion;
    return {
      state: online ? "selected_online" : "selected_offline",
      sessionId: pairing.targetSession,
      addonVersion,
      lastSeenAt: session?.lastSeenAt ?? null,
      document: {
        name: document?.path ? basename(document.path) : null,
        exerciseOpen:
          document?.path !== null &&
          document?.path !== undefined &&
          attempt !== null &&
          samePath(document.path, attempt.exercisePath),
      },
      // 掉线就拍不了：这里跟样例一致，只有在线窗口才算「能拍」。
      captureView: online && supportsCaptureView(addonVersion),
    };
  }

  /**
   * 还没选定窗口。
   *
   * `addonVersion` 取最新报到的那扇窗口：网页据此能把「插件太旧」与「还没选窗口」
   * 一起说清楚；`captureView` 一律 false——没选窗口就没人可拍。
   */
  private waitingSelection(): SelectionView {
    const active = this.activeSessions();
    const newest = active.sort(
      (left, right) => Date.parse(right.lastSeenAt) - Date.parse(left.lastSeenAt),
    )[0];
    return {
      state: "waiting",
      sessionId: null,
      addonVersion: newest?.addonVersion ?? null,
      lastSeenAt: null,
      document: { name: null, exerciseOpen: false },
      captureView: false,
    };
  }

  /**
   * 连着的其它窗口，只作诊断。
   *
   * 老插件的轮询记在 `legacy` 键下，不是会话 ID，不能混进来（状态 schema 要求 UUID）。
   */
  private candidateViews(): SelectionCandidateView[] {
    const selected = this.store.read().pairing?.targetSession ?? null;
    return this.activeSessions()
      .filter((entry) => entry.session !== selected)
      .sort((left, right) => Date.parse(right.lastSeenAt) - Date.parse(left.lastSeenAt))
      .slice(0, 16)
      .map((entry) => {
        const document = this.extension.sessions[entry.session]?.document ?? null;
        return {
          sessionId: entry.session,
          addonVersion: entry.addonVersion,
          lastSeenAt: entry.lastSeenAt,
          documentName: document?.path ? basename(document.path) : null,
        };
      });
  }

  private commandView(command: CommandRecord): object {
    const attempt = this.store.read().attempts[command.attemptId];
    const sessionId = attempt?.ownerSessionId ?? "";
    const base = {
      sessionId,
      attemptId: command.attemptId,
      templateId: TEMPLATE_ID,
      templateVersion: TEMPLATE_VERSION,
      commandId: command.commandId,
      type: command.type,
      state: command.state,
      ...(command.composition ? { lessonId: command.composition.lessonId } : {}),
      ...(command.composition?.intentId === undefined
        ? {}
        : { intentId: command.composition.intentId }),
    };
    if (command.state === "succeeded") return { ...base, result: command.result ?? {} };
    if (command.state === "failed") {
      return {
        ...base,
        error: command.error ?? { code: "execution_unknown", message: "执行结果未知。" },
      };
    }
    return base;
  }

  private submissionList(lessonId: string | null): object {
    const state = this.store.read();
    const submissions = Object.values(state.submissions)
      .filter((submission) => {
        if (lessonId === null) return true;
        const attempt = state.attempts[submission.attemptId];
        if (!attempt) return false;
        if (attempt.lessonId !== undefined) return attempt.lessonId === lessonId;
        // Older dedicated attempts still match their original asset digest.
        return (
          state.attemptBySlot[lessonId] === attempt.attemptId ||
          attempt.templateDigest === this.courseTemplateDigest
        );
      })
      .sort((left, right) => Date.parse(right.savedAt) - Date.parse(left.savedAt))
      .map((submission) => ({
        sessionId: submission.sessionId,
        attemptId: submission.attemptId,
        templateId: submission.templateId,
        templateVersion: submission.templateVersion,
        submissionId: submission.submissionId,
        savedAt: submission.savedAt,
        explanation: submission.explanation,
        initialSnapshot: submission.initialSnapshot,
        finalSnapshot: submission.finalSnapshot,
      }));
    return { submissions };
  }

  // ----------------------------------------------------------------- Blender

  /** 记录学生选择的 Blender，并实探测版本。路径只来自本机，网页无法指定。 */
  async configureBlender(path: string, options?: { silent?: boolean }): Promise<void> {
    if (!isAbsolute(path)) throw new Error("Blender 路径必须是绝对路径。");
    try {
      const version = await this.hooks.probeBlender(path);
      if (!isSupportedVersion(version)) {
        this.blender.state = "incompatible";
        this.blender.version = version;
        this.blender.problem = {
          code: "version_mismatch",
          message: `课堂需要 Blender 4.5.x，本机是 ${version}。`,
        };
        await this.store.mutate((state) => {
          state.blenderPath = path;
          state.blenderVersion = version;
        });
        return;
      }
      this.blender.state = "ready";
      this.blender.version = version;
      this.blender.problem = null;
      await this.store.mutate((state) => {
        state.blenderPath = path;
        state.blenderVersion = version;
      });
    } catch (error) {
      this.blender.state = "unconfigured";
      this.blender.version = null;
      this.blender.problem = {
        code: "blender_unavailable",
        message: "选中的文件不是可运行的 Blender，请重新选择。",
      };
      if (!options?.silent) throw error;
    }
  }

  private async startPicker(response: ServerResponse): Promise<void> {
    if (this.blender.picking) fail(409, "extension_busy", "文件选择器已经打开。");
    this.blender.picking = true;
    this.sendJson(response, 202, { accepted: true });
    void (async () => {
      try {
        const chosen = await this.hooks.pickBlender();
        if (chosen) await this.configureBlender(chosen, { silent: true });
      } catch {
        this.blender.problem = {
          code: "blender_unavailable",
          message: "打开文件选择器失败，可以改用启动参数指定 Blender 路径。",
        };
      } finally {
        this.blender.picking = false;
      }
    })();
  }

  /**
   * 随包更新目录（第 10 节）。
   *
   * 打包版把 `downloads/` 放在 `app/web` 下（与网页同源可取），开发树里也可能在
   * `dist` 旁边；两处都看一眼，都没有就报首选路径——插件会以「清单读不到」提示，
   * 比悄悄不给更新更容易查。
   */
  private updatesDirectory(): string {
    if (this.options.updatesDir) return this.options.updatesDir;
    const preferred = join(this.options.webRoot, "downloads");
    if (existsSync(join(preferred, "sketch_classroom-update.json"))) return preferred;
    const sibling = join(dirname(this.options.webRoot), "downloads");
    if (existsSync(join(sibling, "sketch_classroom-update.json"))) return sibling;
    return preferred;
  }

  /**
   * 显式启动（第 9.2 节）：拉起 Blender、给它一次性码，**不建练习**。
   *
   * 已经有一扇选定窗口时，这次启动让旧选定让位（旧窗口不关闭、不动未保存内容），
   * 新窗口凭本次授权接管——学生点「启动并连接」就是要用新窗口上课。
   */
  private async launchClassroomBlender(): Promise<object> {
    const state = this.store.read();
    const executable = state.blenderPath;
    if (!executable) {
      fail(503, "blender_unavailable", "还没有选择 Blender 安装路径，请先在准备工具里选择。");
    }
    // 只挡「上一次还在起」：已经开着的进程不算冲突，学生完全可以再要一扇新窗口。
    if (this.blender.state === "starting") {
      fail(409, "extension_busy", "Blender 正在启动，请等窗口出来。");
    }
    this.blender.state = "starting";
    let issued: Awaited<ReturnType<Connector["issueLaunchCode"]>> | undefined;
    try {
      issued = await this.issueLaunchCode();
      const launched = await this.hooks.launchBlender(executable, undefined, {
        connectorUrl: this.address,
        pairingCode: issued.code,
        updatesDir: this.updatesDirectory(),
        ...this.registryStartup(),
      });
      this.trackLaunchedProcess(launched);
    } catch {
      this.blender.state = this.blender.process ? "running" : "ready";
      if (issued) await this.dropLaunchCode(issued.code);
      fail(503, "blender_unavailable", "Blender 没能启动，请检查安装路径或重新选择。");
    }
    await this.dropSelectionForPendingLaunch(issued.code);
    return {
      blender: {
        state: this.blenderState(),
        version: this.store.read().blenderVersion,
        problem: this.blender.problem,
      },
      pairingCode: issued.code,
      pairingCodeExpiresAt: issued.expiresAt,
    };
  }

  /** 交给子进程的登记位置：profile 与目录都照连接器自己的来，插件才读得对。 */
  private registryStartup(): { profile?: string; registryDir?: string } {
    return {
      ...(this.options.profile === undefined ? {} : { profile: this.options.profile }),
      ...(this.options.registryDir === undefined ? {} : { registryDir: this.options.registryDir }),
    };
  }

  private trackLaunchedProcess(launched: LaunchedProcess): void {
    this.blender.process = { pid: launched.pid };
    this.blender.state = "running";
    this.blender.problem = null;
    void launched.exited.then(() => {
      // 又拉起过一扇新窗口时，旧进程退出不该把新的那扇也标成关了。
      if (this.blender.process?.pid !== launched.pid) return;
      this.blender.process = null;
      this.blender.state = "ready";
      this.extension.lastSeenAt = null;
      this.extension.document = null;
      this.extension.inFlight = null;
    });
  }

  /** 发一个「只给这次启动用」的六位码；兑一次即废，120 秒过期。 */
  private async issueLaunchCode(): Promise<{ code: string; expiresAt: string }> {
    const now = this.hooks.now();
    const code = String(Math.floor(Math.random() * 1_000_000)).padStart(6, "0");
    const expiresAt = iso(new Date(now.getTime() + PAIRING_CODE_TTL_MS));
    await this.store.mutate((next) => {
      next.pendingLaunch = { code, expiresAt, startedAt: iso(now), failedAttempts: 0 };
    });
    return { code, expiresAt };
  }

  private async dropLaunchCode(code: string): Promise<void> {
    await this.store.mutate((next) => {
      if (next.pendingLaunch?.code === code) next.pendingLaunch = null;
    });
  }

  /**
   * 让选定位空出来（新窗口即将凭授权接管）。
   *
   * 只对「有会话」的配对动：老插件单窗口没有选定这个概念，清 `targetSession`
   * 反而会让它多走一次判定。凭据不撤——旧窗口照常轮询，只是不再是选定窗口。
   */
  private async dropSelectionForPendingLaunch(code: string): Promise<void> {
    await this.store.mutate((next) => {
      // 先兑换或先手动接入都会消耗待启动授权，保留已经选定的会话。
      if (next.pendingLaunch?.code !== code) return;
      if (!next.pairing || next.pairing.selectionMode !== "session") return;
      next.pairing.targetSession = null;
      next.pairing.addonVersion = null;
    });
  }

  /**
   * 旧插件单窗口的开练拉起。`starting` 只代表请求已发出，练习是否打开仍等扩展回执。
   *
   * 新插件的开练不会进这里。显式启动走 `launchClassroomBlender`，不建练习。
   * 这里仍带一次性码，是为了旧流程拉起的那一扇能完成配对；不提前清掉已有选定。
   */
  private async startBlender(attempt: AttemptRecord): Promise<void> {
    const state = this.store.read();
    const executable = state.blenderPath;
    if (!executable) {
      await this.setAttemptProblem(attempt, {
        code: "blender_unavailable",
        message: "还没有选择 Blender 安装路径。",
      });
      return;
    }
    if (this.blender.process) return;
    this.blender.state = "starting";
    try {
      const issued = await this.issueLaunchCode();
      const launched = await this.hooks.launchBlender(executable, attempt.exercisePath, {
        connectorUrl: this.address,
        pairingCode: issued.code,
        updatesDir: this.updatesDirectory(),
        ...this.registryStartup(),
      });
      this.trackLaunchedProcess(launched);
    } catch {
      this.blender.state = "ready";
      await this.setAttemptProblem(attempt, {
        code: "blender_unavailable",
        message: "Blender 没能启动，请检查安装路径或重新选择。",
      });
    }
  }

  private async setAttemptProblem(
    attempt: AttemptRecord,
    problem: ProtocolErrorBody,
  ): Promise<void> {
    await this.store.mutate((state) => {
      const record = state.attempts[attempt.attemptId];
      if (!record) return;
      record.problem = problem;
      record.state = "error";
      record.updatedAt = iso(this.hooks.now());
    });
  }

  // ----------------------------------------------------------------- 配对

  /**
   * 发一个新配对短码。
   *
   * 第 8 节起这条动作**同时是一次重配**：在线也能发，发码时立刻撤销旧凭据、清掉旧心跳
   * 与在途归属，并把旧排队指令作废——旧窗口随后既领不到命令也写不回，旧指令也不会
   * 在新窗口里自动重放。撤销与发码是同一次状态切换，不给人半新半旧的中间态。
   */
  private async issuePairingCode(): Promise<{ code: string; expiresAt: string; rotated: boolean }> {
    const state = this.store.read();
    const rotated = state.pairing !== null;
    const now = this.hooks.now();
    const code = String(Math.floor(Math.random() * 1_000_000)).padStart(6, "0");
    const expiresAt = iso(new Date(now.getTime() + PAIRING_CODE_TTL_MS));
    await this.store.mutate((next) => {
      if (next.pairing) next.pairing = null;
      // 排队与在途的指令一并作废：旧窗口的指令不能在新窗口里自动执行。
      for (const command of Object.values(next.commands)) {
        if (command.state !== "queued" && command.state !== "running") continue;
        command.state = "failed";
        command.error = {
          code: "execution_unknown",
          message: "配对已切换，这条指令不再执行；请在新窗口里重新发起。",
        };
      }
      next.pendingPairing = { code, expiresAt, failedAttempts: 0 };
      // 上一次显式启动留下的一次性码也跟着作废：它通向的是被撤销的那套凭据。
      next.pendingLaunch = null;
    });
    this.extension.lastSeenAt = null;
    this.extension.document = null;
    this.extension.problem = null;
    this.extension.inFlight = null;
    this.extension.sessions = {};
    return { code, expiresAt, rotated };
  }

  private async pairExtension(body: Record<string, unknown>): Promise<object> {
    if (!isAcceptedProtocolVersion(body["protocolVersion"])) {
      fail(426, "version_mismatch", "扩展协议版本与本机连接器不一致。");
    }
    const instanceId = body["instanceId"];
    if (!isUuid(instanceId)) fail(400, "invalid_request", "字段 instanceId 必须是 UUID。");
    const code = body["code"];
    if (typeof code !== "string") fail(400, "invalid_request", "字段 code 必须是六位短码。");
    const blenderVersion = body["blenderVersion"];
    if (!isSemanticVersion(blenderVersion)) {
      fail(400, "invalid_request", "字段 blenderVersion 必须是 x.y.z。");
    }
    if (!isSupportedVersion(blenderVersion)) {
      fail(426, "version_mismatch", `课堂需要 Blender 4.5.x，扩展报告 ${blenderVersion}。`);
    }
    // 第 8 节：兑换短码的这扇窗口成为配对的选定窗口；老插件不发会话，按单窗口解析。
    const identity = parseExtensionIdentity(body);

    const now = this.hooks.now();
    const state = this.store.read();
    const pending = state.pendingPairing;
    const launch = state.pendingLaunch;
    const launchValid =
      launch !== null && Date.parse(launch.expiresAt) > now.getTime() && launch.code === code;
    // 显式启动的一次性码与手动短码是两条路：前者不撤销旧凭据，兑一次即废。
    if (!launchValid) {
      if (!pending || Date.parse(pending.expiresAt) <= now.getTime()) {
        fail(403, "pairing_code_invalid", "配对短码已失效，请重新生成。");
      }
      if (pending.code !== code) {
        const failed = pending.failedAttempts + 1;
        if (failed >= PAIRING_CODE_MAX_FAILURES) {
          await this.store.mutate((state) => {
            state.pendingPairing = null;
          });
          fail(429, "rate_limited", "配对短码错误次数过多，请重新生成。");
        }
        await this.store.mutate((state) => {
          if (state.pendingPairing) state.pendingPairing.failedAttempts = failed;
        });
        fail(403, "pairing_code_invalid", "配对短码不对，请核对 Blender 面板里的六位数字。");
      }
    }

    const token = randomBytes(32).toString("base64url");
    await this.store.mutate((state) => {
      const previous = state.pairing;
      // 两条路分开：学生手动发码是一次完整重配（旧凭据一律失效）；课堂自己拉起的
      // 窗口兑换一次性码只是接管选定，原来那扇窗口照常轮询、只作候选。
      const keepOld = launchValid && previous !== null;
      state.pairing = {
        tokenHash: tokenHash(token),
        instanceId,
        blenderVersion,
        pairedAt: iso(now),
        targetSession: identity.extensionSession,
        addonVersion: identity.addonVersion,
        selectionMode: identity.extensionSession === null ? "legacy" : "session",
        retiredTokenHashes: keepOld
          ? [previous.tokenHash, ...previous.retiredTokenHashes].slice(0, 8)
          : [],
        trustedInstanceIds: keepOld
          ? [...new Set([previous.instanceId, ...previous.trustedInstanceIds, instanceId])].slice(
              0,
              8,
            )
          : [instanceId],
      };
      state.pendingPairing = null;
      state.pendingLaunch = null;
    });
    this.extension.lastSeenAt = null;
    this.extension.document = null;
    this.extension.problem = null;
    this.extension.inFlight = null;
    this.extension.sessions = {};
    return { protocolVersion: PROTOCOL_VERSION, accessToken: token };
  }

  /**
   * 「接入此窗口」（第 9.3 节）。
   *
   * 桌面上已经开着的 Blender 靠本机登记找到地址，不带短码、不输入任何东西；
   * 点了按钮就是学生的一次明确动作，所以接入即选定。只有一份有效选定：
   * 已有别的在线选定窗口时不带 `confirm` 一律拒绝（附当前选定摘要），
   * 学生确认后带 `confirm: true` 重发才换窗——换窗只换归属，不关窗口、不覆盖未保存内容。
   *
   * 返回值带 HTTP 状态：`selection_in_use` 要连同 `selection` 一起给面板看，
   * 走 `fail()` 只会得到 `{ error }`，所以这里自己拼响应体。
   */
  private async attachWindow(
    body: Record<string, unknown>,
  ): Promise<{ status: number; body: unknown }> {
    const request = parseAttachRequest(body);
    const now = this.hooks.now();
    const pairing = this.store.read().pairing;
    const conflict =
      pairing !== null &&
      pairing.selectionMode === "session" &&
      pairing.targetSession !== null &&
      pairing.targetSession !== request.extensionSession &&
      this.isExtensionOnline();

    if (conflict && !request.confirm) {
      return {
        status: 409,
        body: {
          error: {
            code: "selection_in_use" satisfies ErrorCode,
            message: "另一扇窗口正在使用课堂。确认换到本窗口后，原窗口保留，不会被关闭。",
          },
          selection: this.selectionView(this.currentAttempt(null)),
        },
      };
    }

    const token = randomBytes(32).toString("base64url");
    const hashed = tokenHash(token);
    await this.store.mutate((state) => {
      const previous = state.pairing;
      // 换窗留着旧凭据（原窗口还要继续轮询、出现在候选里），但只留最近几份。
      const retired = previous
        ? [previous.tokenHash, ...previous.retiredTokenHashes].filter((item) => item !== hashed)
        : [];
      const instances = previous
        ? [...new Set([previous.instanceId, ...previous.trustedInstanceIds, request.instanceId])]
        : [request.instanceId];
      state.pairing = {
        tokenHash: hashed,
        instanceId: request.instanceId,
        blenderVersion: request.blenderVersion,
        pairedAt: iso(now),
        targetSession: request.extensionSession,
        addonVersion: request.addonVersion,
        selectionMode: "session",
        retiredTokenHashes: retired.slice(0, 8),
        trustedInstanceIds: instances.slice(0, 8),
      };
      // 这次接入本身就是一次授权：还没兑的短码都过期作废，免得再来一扇窗口抢归属。
      state.pendingPairing = null;
      state.pendingLaunch = null;
    });

    this.extension.sessions[request.extensionSession] = {
      lastSeenAt: iso(now),
      addonVersion: request.addonVersion,
      ...(request.hostPid ? { hostPid: request.hostPid } : {}),
      document: request.document,
    };
    this.extension.document = request.document;
    this.extension.problem = null;
    // 在途指令属于上一扇窗口：让它的租约自然过期，由 sweep 收成「执行未知」，
    // 这里先松开，免得新窗口的第一条指令被旧租约挡住。
    this.extension.inFlight = null;

    return {
      status: 200,
      body: {
        protocolVersion: PROTOCOL_VERSION,
        accessToken: token,
        selected: this.selectionView(this.currentAttempt(null)),
      },
    };
  }

  // ----------------------------------------------------------------- 练习
  private async createOrReuseAttempt(
    sessionId: string,
    body: Record<string, unknown>,
  ): Promise<AttemptView> {
    const requestId = body["requestId"];
    if (!isUuid(requestId)) fail(400, "invalid_request", "字段 requestId 必须是 UUID。");
    if (body["templateId"] !== TEMPLATE_ID) fail(404, "template_not_found", "没有这份练习模板。");
    const restartFromAttemptId = body["restartFromAttemptId"];
    if (restartFromAttemptId !== undefined && !isUuid(restartFromAttemptId)) {
      fail(400, "invalid_request", "字段 restartFromAttemptId 必须是 UUID。");
    }
    const lesson = this.resolveLesson(body["lessonId"]);

    const state = this.store.read();
    const previousRequest = state.requestIds[requestId];
    if (previousRequest) {
      if (
        previousRequest.templateId !== TEMPLATE_ID ||
        previousRequest.restartFromAttemptId !== restartFromAttemptId ||
        previousRequest.lessonId !== (lesson.lessonId ?? undefined)
      ) {
        fail(409, "request_conflict", "同一 requestId 已用于另一项练习操作。");
      }
      const previousAttempt = state.attempts[previousRequest.attemptId];
      if (previousAttempt) return this.attemptView(previousAttempt, sessionId, lesson.lessonId);
    }
    const existing = this.attemptForSlot(lesson.slot);
    const replacedPreset =
      !existing && lesson.slot === shadowWorkSlot
        ? this.attemptForSlot(roomShadowTileTemplate)
        : null;
    if (
      restartFromAttemptId !== undefined &&
      (existing ?? replacedPreset)?.attemptId !== restartFromAttemptId
    ) {
      fail(409, "request_conflict", "当前练习已切换，请刷新后重新确认。");
    }
    const carryPath = this.upstreamCarryPath(lesson.lessonId);
    const recoverPreset =
      existing?.practiceSource === "preset" &&
      typeof existing.lessonId === "string" &&
      existing.lessonId.startsWith("space-") &&
      carryPath !== null;
    if (existing && restartFromAttemptId === undefined && !recoverPreset) {
      await this.store.mutate((next) => {
        next.requestIds[requestId] = {
          templateId: TEMPLATE_ID,
          attemptId: existing.attemptId,
          ...(lesson.lessonId === null ? {} : { lessonId: lesson.lessonId }),
        };
      });
      return this.attemptView(existing, sessionId, lesson.lessonId);
    }

    const attemptId = this.hooks.newId();
    const now = this.hooks.now();
    const compositionStart =
      lesson.lessonId !== null && forksComposition.has(lesson.lessonId) && carryPath === null
        ? this.compositionSeed()
        : null;
    const sourcePath = carryPath ?? compositionStart?.path ?? null;
    const tracksSource =
      lesson.lessonId !== null &&
      (lesson.lessonId.startsWith("structure-") ||
        lesson.lessonId.startsWith("perspective-") ||
        lesson.lessonId.startsWith("material-") ||
        lesson.lessonId.startsWith("space-") ||
        lesson.lessonId === "studio-02-identify" ||
        lesson.lessonId === "light-04-three-planes" ||
        lesson.lessonId === "light-04-kinds" ||
        lesson.lessonId === "light-06-real-source" ||
        lesson.lessonId === "light-07-contrast");
    const practiceSource = tracksSource
      ? carryPath !== null
        ? "previous-lesson"
        : compositionStart
          ? "composition"
          : "preset"
      : undefined;
    const exercise =
      sourcePath === null
        ? await this.copyTemplate(attemptId, lesson.templateKey)
        : await this.copyExercise(attemptId, sourcePath);
    if (lesson.setup !== undefined && practiceSource !== undefined) {
      // 预置模板、构图作业和上一关副本的角色表都不同，开练时按本关重写。
      await writeFile(join(dirname(exercise.path), "setup.json"), JSON.stringify(lesson.setup));
    }
    const seed = lesson.slot === shadowWorkSlot ? this.compositionSeed() : null;
    let compositionSource: CompositionSource | undefined;
    if (seed) {
      const path = join(dirname(exercise.path), "composition-source.blend");
      await copyFile(seed.path, path);
      compositionSource = { ...seed, path };
    }
    const record: AttemptRecord = {
      attemptId,
      ownerSessionId: sessionId,
      templateId: TEMPLATE_ID,
      templateVersion: TEMPLATE_VERSION,
      ...(lesson.lessonId !== null && isCompositionLesson(lesson.lessonId)
        ? { sharedComposition: true }
        : {}),
      ...(compositionSource ? { compositionSource } : {}),
      ...(practiceSource === undefined ? {} : { practiceSource }),
      ...(lesson.lessonId === null
        ? lesson.templateKey === shadowTileTemplate || lesson.templateKey === roomShadowTileTemplate
          ? { lessonId: shadowTileTemplate }
          : {}
        : { lessonId: lesson.lessonId }),
      state: "created",
      exercisePath: exercise.path,
      templateDigest: exercise.digest,
      artifactPath: null,
      initialSnapshot: null,
      lastSnapshot: null,
      submissionId: null,
      problem: null,
      commands: [],
      capabilityUsage: {},
      capabilityEventIds: [],
      achievedAt: null,
      outcomes: [],
      frames: [],
      views: [],
      createdAt: iso(now),
      updatedAt: iso(now),
      launchStartedAt: null,
    };
    await this.store.mutate((next) => {
      next.attempts[attemptId] = record;
      next.attemptBySlot[lesson.slot] = attemptId;
      next.requestIds[requestId] = {
        templateId: TEMPLATE_ID,
        attemptId,
        ...(restartFromAttemptId === undefined ? {} : { restartFromAttemptId }),
        ...(lesson.lessonId === null ? {} : { lessonId: lesson.lessonId }),
      };
    });
    return this.attemptView(record, sessionId, lesson.lessonId);
  }

  /**
   * 关卡 ID → 副本与练习槽。`lessonId` 缺省时沿用启动时选定的默认模板（明暗老流程）。
   * 给了但不在表里就报 404，别拿别的单元的副本顶替——学生会看到不相干的静物。
   */
  private resolveLesson(raw: unknown): {
    templateKey: string;
    slot: string;
    lessonId: string | null;
    setup?: { objects: unknown[] };
  } {
    if (raw === undefined || raw === null) {
      return {
        templateKey: this.exerciseTemplateKey,
        slot:
          this.exerciseTemplateKey === roomShadowTileTemplate
            ? this.shadowSlot()
            : this.exerciseTemplateKey,
        lessonId: null,
      };
    }
    if (typeof raw !== "string") fail(400, "invalid_request", "字段 lessonId 必须是字符串。");
    const entry = lessonTemplates[raw];
    if (entry === undefined) fail(404, "template_not_found", "没有这个关卡对应的练习副本。");
    const roomTemplate =
      raw === "studio-01-walk-around"
        ? roomWalkTemplate
        : raw === shadowTileTemplate
          ? roomShadowTileTemplate
          : isCompositionLesson(raw)
            ? COMPOSITION_ROOM
            : // 结构三关各用一份带 sketch_setup 的模板，不走共用画室副本。
              null;
    if (roomTemplate && this.roomTemplates.has(roomTemplate)) {
      return {
        templateKey: roomTemplate,
        slot: roomTemplate === roomShadowTileTemplate ? this.shadowSlot() : roomTemplate,
        lessonId: raw,
      };
    }
    return {
      templateKey: entry.template,
      slot: entry.slot,
      lessonId: raw,
      ...(entry.setup === undefined ? {} : { setup: entry.setup }),
    };
  }

  private shadowSlot(): string {
    return this.attemptForSlot(shadowWorkSlot) || this.compositionSeed()
      ? shadowWorkSlot
      : roomShadowTileTemplate;
  }

  private compositionCheckpoint(attempt: AttemptRecord, commandId: string): string {
    return join(dirname(attempt.exercisePath), "composition-checks", `${commandId}.blend`);
  }

  private upstreamCarryPath(lessonId: string | null): string | null {
    if (lessonId === null) return null;
    const carryLesson = lessonCarry[lessonId];
    if (carryLesson === undefined) return null;
    const carryAttempt = this.attemptForSlot(carryLesson);
    if (!carryAttempt) return null;
    if (spaceCheckpointLessons.has(carryLesson)) {
      return this.spaceCheckpointFor(carryAttempt, carryLesson);
    }
    return existsSync(carryAttempt.exercisePath) ? carryAttempt.exercisePath : null;
  }

  private spaceCheckpoint(attempt: AttemptRecord, commandId: string): string {
    return join(dirname(attempt.exercisePath), "space-checks", `${commandId}.blend`);
  }

  private spaceCheckpointFor(attempt: AttemptRecord, lessonId: string): string | null {
    const state = this.store.read();
    const homework = Object.values(state.homework)
      .filter(
        (item) =>
          item.attemptId === attempt.attemptId &&
          item.lessonId === lessonId &&
          item.passed &&
          item.stepId === undefined,
      )
      .reverse()
      .sort((a, b) => b.savedAt.localeCompare(a.savedAt));
    for (const item of homework) {
      const path = this.spaceCheckpoint(attempt, item.commandId);
      if (existsSync(path)) return path;
    }
    return null;
  }

  private compositionSnapshotReady(snapshot: Snapshot): boolean {
    try {
      return checkSetup(compositionPlaceSetup(), snapshot).passed === true;
    } catch {
      return false;
    }
  }

  private compositionSeed(): CompositionSource | null {
    const state = this.store.read();
    const homework = Object.values(state.homework)
      .filter(
        (item) => item.passed && item.stepId === undefined && isCompositionLesson(item.lessonId),
      )
      .reverse()
      .sort((a, b) => b.savedAt.localeCompare(a.savedAt));
    let legacy: CompositionSource | null = null;
    for (const item of homework) {
      const attempt = state.attempts[item.attemptId];
      const checked = state.commands[item.commandId]?.result?.["snapshot"] as Snapshot | undefined;
      if (!attempt?.sharedComposition || !checked?.added) continue;
      const objects = checked.added.map(({ name, role, location, dimensions }) => ({
        name,
        role,
        location,
        dimensions,
      }));
      if (
        !objects.some(({ role }) => role === "subject-cube") ||
        !objects.some(({ role }) => role === "subject-sphere")
      )
        continue;
      // 网页标了通过也不够：整关快照必须自己过摆放检查。较新的失败记录不能盖住上一份合格作品。
      if (!this.compositionSnapshotReady(checked)) continue;
      const path = this.compositionCheckpoint(attempt, item.commandId);
      if (existsSync(path)) return { path, objects, sourceId: item.commandId };
      if (!legacy && existsSync(attempt.exercisePath)) {
        // 旧课堂包只留个人副本。插件会核对物体，未保存到该副本时保留预置静物。
        legacy = { path: attempt.exercisePath, objects, sourceId: item.commandId };
      }
    }
    return legacy;
  }

  /** 个人副本放在连接器数据目录里，模板保持只读；摘要用于证明副本来源。 */
  private async copyTemplate(
    attemptId: string,
    templateKey: string,
  ): Promise<{ path: string; digest: string }> {
    const source = join(this.options.templatesDir, `${templateKey}.blend`);
    const info = await stat(source).catch(() => null);
    if (info === null || !info.isFile()) {
      fail(503, "storage_failed", "练习模板缺失，请重新安装课堂包。");
    }
    const domain = join(this.options.dataDir, "attempts", attemptId);
    await mkdir(domain, { recursive: true });
    const target = join(domain, "exercise.blend");
    await copyFile(source, target);
    const digest = createHash("sha256")
      .update(await readFile(target))
      .digest("hex");
    return { path: target, digest };
  }

  /** 从上一关的副本开练：拷一份，摘要照算，模板目录保持只读。 */
  private async copyExercise(
    attemptId: string,
    source: string,
  ): Promise<{ path: string; digest: string }> {
    const domain = join(this.options.dataDir, "attempts", attemptId);
    await mkdir(domain, { recursive: true });
    const target = join(domain, "exercise.blend");
    await copyFile(source, target);
    const digest = createHash("sha256")
      .update(await readFile(target))
      .digest("hex");
    return { path: target, digest };
  }

  private async createLegacyCopy(lesson: string): Promise<string> {
    const id = this.hooks.newId();
    const source = join(this.options.templatesDir, `${lesson}.blend`);
    const info = await stat(source).catch(() => null);
    if (info === null) fail(503, "storage_failed", "练习模板缺失，请重新安装课堂包。");
    const domain = join(this.options.dataDir, "legacy", id);
    await mkdir(domain, { recursive: true });
    const target = join(domain, `${lesson}.blend`);
    await copyFile(source, target);
    const executable = this.store.read().blenderPath;
    if (!executable) fail(503, "blender_unavailable", "还没有选择 Blender 安装路径。");
    await this.hooks.launchBlender(executable, target);
    return id;
  }

  // ----------------------------------------------------------------- 指令

  private findDuplicateCommand(
    commandId: string,
    attemptId: string,
    type: CommandType,
    explanation: string | null,
  ): CommandRecord | null {
    const existing = this.store.read().commands[commandId];
    if (!existing) return null;
    const sameExplanation = (existing.explanation ?? null) === explanation;
    if (existing.attemptId !== attemptId || existing.type !== type || !sameExplanation) {
      fail(409, "request_conflict", "同一 commandId 已用于另一条指令，请换新 ID。");
    }
    return existing;
  }

  private async enqueueCommand(
    attempt: AttemptRecord,
    body: Record<string, unknown>,
  ): Promise<CommandRecord> {
    const commandId = body["commandId"];
    if (!isUuid(commandId)) fail(400, "invalid_request", "字段 commandId 必须是 UUID。");
    const type = body["type"];
    if (!isBrowserCommandType(type)) {
      fail(400, "unsupported_command", "该指令不在本地课堂白名单。");
    }

    const composition = attempt.sharedComposition ? parseCompositionCommand(type, body) : undefined;
    const duplicate = this.findDuplicateCommand(commandId, attempt.attemptId, type, null);
    if (duplicate) {
      if (JSON.stringify(duplicate.composition) !== JSON.stringify(composition)) {
        fail(409, "request_conflict", "同一 commandId 已用于不同的构图检查。");
      }
      return duplicate;
    }

    // 先问「有没有选定窗口」：没选就说不出该发给谁，这时回「请先打开练习」
    // 会把学生支到错的方向（练习其实已经开着，只是没选窗口）。
    // 开练也走这里：待选、掉线直接拒绝，不排队、不拉起另一扇窗口。
    this.assertDispatchTarget(type);
    if (
      attempt.lessonId === studioRoomSample ||
      attempt.sharedComposition ||
      attempt.compositionSource
    ) {
      const addonVersion = this.targetAddonVersion();
      const required = attempt.compositionSource
        ? "0.2.12"
        : attempt.sharedComposition
          ? "0.2.9"
          : "0.2.8";
      if (!isSemanticVersion(addonVersion) || compareVersions(addonVersion, required) < 0) {
        fail(
          409,
          "extension_outdated",
          `这份画室练习需要插件 ${required} 或更新版本。请升级后重新接入。`,
        );
      }
    }

    const state = this.attemptState(attempt);
    if (state === "submitted") fail(409, "attempt_not_connected", "这份练习已经提交。");
    if (type !== "open_exercise" && state !== "connected") {
      fail(409, "attempt_not_connected", "请先重新打开光影练习。");
    }

    const now = this.hooks.now();
    const command: CommandRecord = {
      commandId,
      attemptId: attempt.attemptId,
      type,
      ...(composition ? { composition } : {}),
      explanation: null,
      state: "queued",
      queuedAt: iso(now),
      dispatchedAt: null,
      leaseId: null,
      leaseExpiresAt: null,
      result: null,
      error: null,
      submissionId: null,
    };
    await this.store.mutate((next) => {
      next.commands[commandId] = command;
      const record = next.attempts[attempt.attemptId];
      if (!record) return;
      record.commands.push(commandId);
      record.problem = null;
      if (record.state === "error") record.state = "created";
      record.updatedAt = iso(now);
    });

    // 启动进程不阻塞网页：202 表示指令已排队，进程状态由 /status 反映。
    if (type === "open_exercise") void this.openExercise(attempt).catch(() => undefined);
    return command;
  }

  /**
   * 派发前确认「有明确的选定窗口」。
   *
   * 第 9 节起不再拿报到顺序猜目标：没选窗口就说不出该发给谁（`selection_required`），
   * 选了但掉线就等它回来（`target_offline`），「拍一张」还要求选定窗口上报过够新的
   * 插件版本。开练同样只发给选定且在线的窗口，不在离线时拉起新进程。
   * 老插件单窗口没有「选定」这个概念，仍按第 1–8 节继续，只是不认拍摄。
   */
  private assertDispatchTarget(type: BrowserCommandType): void {
    if (type === "open_exercise") {
      this.assertOpenExerciseTarget();
      return;
    }
    const pairing = this.store.read().pairing;
    if (!pairing) fail(409, "extension_unpaired", "请先在 Blender 里配对。");
    if (pairing.selectionMode === "legacy") {
      if (this.legacyWithModernWindow()) {
        fail(
          409,
          "selection_required",
          "这扇 Blender 是新版插件，但课堂还停在旧的单窗口配对。请在它的面板里点「接入此窗口」。",
        );
      }
      // 老插件：旧单窗口流程照常，但「拍一张」不认。
      if (type === "capture_view") {
        fail(
          409,
          "extension_outdated",
          "这扇 Blender 窗口没有上报会话与插件版本，无法确认能拍；请把插件升级到 0.2.4 并重新配对。",
        );
      }
      return;
    }
    if (pairing.targetSession === null) {
      fail(
        409,
        "selection_required",
        "还没有选定 Blender 窗口。请先在准备工具里「启动并连接」，或在 Blender 面板点「接入此窗口」。",
      );
    }
    if (!this.isExtensionOnline()) {
      fail(409, "target_offline", "选定的 Blender 窗口不在线。请回到那扇窗口，或重新选定窗口。");
    }
    const addonVersion = this.targetAddonVersion();
    if (type === "capture_view" && !supportsCaptureView(addonVersion)) {
      fail(
        409,
        "extension_outdated",
        `选定窗口的插件版本是 ${addonVersion ?? "未知"}，还不能「拍一张」；请升级到 0.2.4 并重新接入。`,
      );
    }
  }

  /**
   * 开练只在「已经有明确目标」时排队。
   *
   * 新插件：没选定回 `selection_required`，选定掉线回 `target_offline`。
   * 两条都不写队列，避免另一扇窗口稍后轮询把这条指令领走，也不拉起新进程。
   * 拉起 Blender 只留在准备页的显式启动。旧插件单窗口没有选定，这里放行，
   * 仍按第 1–8 节在离线时拉起。
   */
  private assertOpenExerciseTarget(): void {
    const pairing = this.store.read().pairing;
    if (pairing?.selectionMode === "legacy" && !this.legacyWithModernWindow()) return;
    if (!pairing || pairing.targetSession === null) {
      fail(
        409,
        "selection_required",
        "还没有选定 Blender 窗口。请先在准备工具里「启动并连接」，或在 Blender 面板点「接入此窗口」。",
      );
    }
    if (!this.isExtensionOnline()) {
      fail(409, "target_offline", "选定的 Blender 窗口不在线。请回到那扇窗口，或重新选定窗口。");
    }
  }

  /**
   * 旧插件单窗口离线时才拉起进程。
   *
   * 新插件走到这里时目标已经在线，直接返回。不再为开练发一次性码：
   * 那会让后启动的窗口接管选定，把「点打开练习」变成另一次隐式选窗。
   */
  private async openExercise(attempt: AttemptRecord): Promise<void> {
    if (this.isExtensionOnline()) return;
    const pairing = this.store.read().pairing;
    if (pairing && pairing.selectionMode !== "legacy") return;
    await this.startBlender(attempt);
    await this.store.mutate((next) => {
      const record = next.attempts[attempt.attemptId];
      if (record) record.launchStartedAt = iso(this.hooks.now());
    });
  }

  private async enqueueSubmission(
    attempt: AttemptRecord,
    body: Record<string, unknown>,
  ): Promise<CommandRecord> {
    if (attempt.sharedComposition) {
      fail(400, "invalid_request", "构图三关共用文件，请归档本关检查，不要结束整份练习。");
    }
    const commandId = body["commandId"];
    if (!isUuid(commandId)) fail(400, "invalid_request", "字段 commandId 必须是 UUID。");
    const explanation = typeof body["explanation"] === "string" ? body["explanation"].trim() : "";
    if (explanation.length === 0) fail(400, "invalid_request", "请写一句解释，说明投影方向。");

    const duplicate = this.findDuplicateCommand(
      commandId,
      attempt.attemptId,
      "save_submission",
      explanation,
    );
    if (duplicate) return duplicate;

    const state = this.attemptState(attempt);
    if (state === "submitted") fail(409, "attempt_not_connected", "这份练习已经提交。");
    if (state !== "connected") fail(409, "attempt_not_connected", "请先重新打开光影练习。");

    const submissionId = this.hooks.newId();
    const artifactPath = join(this.options.dataDir, "submissions", `${submissionId}.blend`);
    await mkdir(dirname(artifactPath), { recursive: true });
    const now = this.hooks.now();
    const command: CommandRecord = {
      commandId,
      attemptId: attempt.attemptId,
      type: "save_submission",
      explanation,
      state: "queued",
      queuedAt: iso(now),
      dispatchedAt: null,
      leaseId: null,
      leaseExpiresAt: null,
      result: null,
      error: null,
      submissionId,
    };
    await this.store.mutate((next) => {
      next.commands[commandId] = command;
      const record = next.attempts[attempt.attemptId];
      if (!record) return;
      record.commands.push(commandId);
      record.artifactPath = artifactPath;
      record.updatedAt = iso(now);
    });
    return command;
  }

  // ----------------------------------------------------------------- 扩展

  private async poll(body: Record<string, unknown>): Promise<object> {
    if (!isAcceptedProtocolVersion(body["protocolVersion"])) {
      fail(426, "version_mismatch", "扩展协议版本与本机连接器不一致。");
    }
    this.requireKnownInstance(body["instanceId"]);
    const identity = parseExtensionIdentity(body);
    const document = this.parseDocument(body["document"]);
    const sessionKey = identity.extensionSession ?? LEGACY_SESSION_KEY;
    const now = iso(this.hooks.now());
    this.extension.sessions[sessionKey] = {
      lastSeenAt: now,
      addonVersion:
        identity.addonVersion ?? this.extension.sessions[sessionKey]?.addonVersion ?? null,
      ...(identity.hostPid
        ? { hostPid: identity.hostPid }
        : this.extension.sessions[sessionKey]?.hostPid
          ? { hostPid: this.extension.sessions[sessionKey]!.hostPid }
          : {}),
      document,
    };

    // 第 9.4 节：心跳只说明「这扇窗口还活着」，**永远不改选定**。
    // 谁在被使用只由显式启动（9.2）与「接入此窗口」（9.3）决定，报到顺序不算数。
    const pairing = this.store.read().pairing;
    const targetSession = pairing?.targetSession ?? null;

    // 不是选定窗口的会话：照常 200，但拿不到指令，也不刷选定窗口的心跳。
    if (targetSession !== null && identity.extensionSession !== targetSession) {
      await this.sweep();
      return { protocolVersion: PROTOCOL_VERSION, command: null, superseded: true };
    }
    if (targetSession === null && pairing !== null && pairing.selectionMode === "session") {
      // 插件会报会话但学生还没选窗口：谁都领不到指令，等面板或网页里选。
      // 这也**不是**「被别的窗口接管」，面板别弹错提示。
      await this.sweep();
      return { protocolVersion: PROTOCOL_VERSION, command: null, superseded: false };
    }
    if (
      targetSession === null &&
      identity.extensionSession !== null &&
      pairing !== null &&
      pairing.selectionMode === "legacy"
    ) {
      // 老配对（旧插件留下的凭据）遇到报会话的新窗口：不能按「旧单窗口」放它进来。
      // 否则升了级、没点「接入此窗口」的窗口仍会凭报到顺序拿到指令——第 9 节堵的就是这个。
      await this.sweep();
      return { protocolVersion: PROTOCOL_VERSION, command: null, superseded: false };
    }

    this.extension.lastSeenAt = now;
    this.extension.document = document;
    await this.sweep();

    // 选定窗口的实测窗口状态：可见性、最小化、矩形与失败原因，直接进 /viewport。
    const windowReport = parseWindowReport(body["window"]);
    if (windowReport !== null) this.viewport.noteDesktop(windowReport);

    const command = await this.dispatch(document);
    return {
      protocolVersion: PROTOCOL_VERSION,
      command,
      superseded: false,
      // 网页点「独立窗口」／「嵌回网页」时，插件按这条把窗口摆好。
      windowHint: this.viewport.pendingHint(),
    };
  }

  /**
   * 收下一批能力事件。
   *
   * 只记能力 ID、时间与操作段数，**不落任何场景内容**（姿态、坐标、画面都不上传）。
   * 要求当前文档就是这份练习，避免把 A 关的操作记到 B 关头上。
   */
  /**
   * 回执与能力事件必须来自**选定窗口**。
   *
   * 多个窗口共用凭据，光靠 bearer 分不出是谁；第 9 节起靠会话 ID 核：
   * 没有选定窗口时新插件一律 `selection_required`，选了就从别的窗口 `session_not_target`。
   * 老插件（单窗口、没有会话）没有选定可核，按第 1–8 节放行。
   */
  private requireTargetSession(body: Record<string, unknown>, what: string): void {
    const pairing = this.store.read().pairing;
    if (!pairing) return;
    if (pairing.selectionMode === "legacy" && !this.legacyWithModernWindow()) return;
    if (pairing.targetSession === null) {
      fail(
        409,
        "selection_required",
        `还没有选定 Blender 窗口，这条${what}不知道该记到哪一扇；请先在面板点「接入此窗口」。`,
      );
    }
    const identity = parseExtensionIdentity(body);
    if (identity.extensionSession !== pairing.targetSession) {
      fail(
        409,
        "session_not_target",
        `这条${what}来自别的 Blender 窗口，课堂已经切到选定窗口；请在选定窗口里重试。`,
      );
    }
  }

  private async receiveCapabilityEvents(body: Record<string, unknown>): Promise<object> {
    if (!isAcceptedProtocolVersion(body["protocolVersion"])) {
      fail(426, "version_mismatch", "扩展协议版本与本机连接器不一致。");
    }
    this.requireKnownInstance(body["instanceId"]);
    this.requireTargetSession(body, "能力记录");
    const attemptId = body["attemptId"];
    if (!isUuid(attemptId)) fail(400, "invalid_request", "字段 attemptId 必须是 UUID。");
    const attempt = this.store.read().attempts[attemptId];
    if (!attempt) fail(404, "attempt_not_found", "没有这份练习。");
    if (attempt.state === "submitted") {
      fail(409, "attempt_not_connected", "这份练习已经提交，不能再记操作。");
    }
    const document = this.extension.document;
    if (!document?.path || !samePath(document.path, attempt.exercisePath)) {
      fail(409, "attempt_not_connected", "当前打开的练习和这批能力记录不是同一份。");
    }
    const events = parseCapabilityEvents(body["events"]);

    let accepted = 0;
    let duplicates = 0;
    const now = iso(this.hooks.now());
    await this.store.mutate((state) => {
      const record = state.attempts[attemptId];
      if (!record) return;
      for (const event of events) {
        if (record.capabilityEventIds.includes(event.eventId)) {
          duplicates += 1;
          continue;
        }
        record.capabilityEventIds.push(event.eventId);
        if (record.capabilityEventIds.length > MAX_CAPABILITY_EVENT_IDS) {
          record.capabilityEventIds.splice(
            0,
            record.capabilityEventIds.length - MAX_CAPABILITY_EVENT_IDS,
          );
        }
        const usage = record.capabilityUsage[event.capabilityId] ?? {
          events: 0,
          steps: 0,
          firstAt: event.at,
          lastAt: event.at,
        };
        usage.events += 1;
        if (event.startsStep) usage.steps += 1;
        if (Date.parse(event.at) < Date.parse(usage.firstAt)) usage.firstAt = event.at;
        if (Date.parse(event.at) > Date.parse(usage.lastAt)) usage.lastAt = event.at;
        record.capabilityUsage[event.capabilityId] = usage;
        accepted += 1;
      }
      if (accepted > 0) record.updatedAt = now;
    });

    const view = viewAttemptCapabilities(this.store.read().attempts[attemptId] as AttemptRecord);
    return {
      accepted,
      duplicates,
      steps: view.steps,
      capabilities: view.capabilities.length,
    };
  }

  /**
   * 网页判分后回填「这一关算不算过」。
   *
   * 掌握判定只认这个标记：拖了但没达成画面目标的实练只留 seen 记录，不会点亮能力。
   * 判分公式在网页与关卡配置里，连接器不重复实现。
   */
  private async recordOutcome(
    attempt: AttemptRecord,
    body: Record<string, unknown>,
  ): Promise<object> {
    const achieved = body["achieved"];
    if (typeof achieved !== "boolean") {
      fail(400, "invalid_request", "字段 achieved 必须是布尔值。");
    }
    const rawScore = body["score"];
    let score: number | null = null;
    if (rawScore !== undefined && rawScore !== null) {
      if (
        typeof rawScore !== "number" ||
        !Number.isFinite(rawScore) ||
        rawScore < 0 ||
        rawScore > 5
      ) {
        fail(400, "invalid_request", "字段 score 必须是 0~5 之间的数字。");
      }
      score = rawScore;
    }
    const now = iso(this.hooks.now());
    await this.store.mutate((state) => {
      const record = state.attempts[attempt.attemptId];
      if (!record) return;
      record.outcomes.push({ achieved, score, at: now });
      if (achieved && record.achievedAt === null) record.achievedAt = now;
      record.updatedAt = now;
    });
    const fresh = this.store.read().attempts[attempt.attemptId] as AttemptRecord;
    return {
      ...viewAttemptCapabilities(fresh),
      outcome: { achieved, score, at: now },
    };
  }

  private parseDocument(value: unknown): ExtensionDocument {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      fail(400, "invalid_request", "字段 document 必须是对象。");
    }
    const record = value as Record<string, unknown>;
    const rawPath = record["path"];
    let path: string | null;
    if (rawPath === null) path = null;
    else if (isManagedWindowsPath(rawPath)) path = rawPath;
    else fail(400, "invalid_request", "document.path 必须是 Windows 绝对路径或 null。");

    const template = record["template"];
    if (template === null) return { path, template: null };
    if (typeof template !== "object" || template === null || Array.isArray(template)) {
      fail(400, "invalid_request", "document.template 必须是对象或 null。");
    }
    const fields = template as Record<string, unknown>;
    if (fields["templateId"] !== TEMPLATE_ID || fields["templateVersion"] !== TEMPLATE_VERSION) {
      fail(400, "invalid_request", "document.template 不是合法的课堂模板身份。");
    }
    return {
      path,
      template: { templateId: TEMPLATE_ID, templateVersion: TEMPLATE_VERSION },
    };
  }

  /** 一个实例同时只有一条指令在途；租约过期的写指令不重派，按执行未知处理。 */
  private async dispatch(document: ExtensionDocument): Promise<ExtensionCommandView | null> {
    const inFlight = this.extension.inFlight;
    if (inFlight) {
      if (Date.parse(inFlight.leaseExpiresAt) > this.hooks.now().getTime()) return null;
      this.extension.inFlight = null;
      await this.failCommand(inFlight.commandId, {
        code: "execution_unknown",
        message: "扩展没有按时回执，请重新读取当前状态。",
      });
    }

    const state = this.store.read();
    const candidates = Object.values(state.commands)
      .filter((command) => command.state === "queued")
      .sort((left, right) => Date.parse(left.queuedAt) - Date.parse(right.queuedAt));

    for (const command of candidates) {
      const attempt = state.attempts[command.attemptId];
      if (!attempt || attempt.state === "submitted") continue;
      if (!this.canDispatch(command, attempt, document)) continue;

      const leaseId = this.hooks.newId();
      const now = this.hooks.now();
      const addonVersion = this.targetAddonVersion();
      const renderRequested =
        (command.type === "read_scene" || command.type === "capture_view") &&
        isSemanticVersion(addonVersion) &&
        compareVersions(addonVersion, "0.2.11") >= 0;
      const litFrame =
        command.type === "read_scene" &&
        this.attemptUnit(attempt) === "light" &&
        addonVersion !== null &&
        isSemanticVersion(addonVersion) &&
        compareVersions(addonVersion, "0.2.7") >= 0;
      const leaseExpiresAt = iso(
        new Date(now.getTime() + (litFrame ? LIT_FRAME_LEASE_MS : LEASE_MS)),
      );
      await this.store.mutate((next) => {
        const record = next.commands[command.commandId];
        if (!record) return;
        record.state = "running";
        record.dispatchedAt = iso(now);
        record.leaseId = leaseId;
        record.leaseExpiresAt = leaseExpiresAt;
        if (renderRequested) record.renderRequested = true;
      });
      this.extension.inFlight = { commandId: command.commandId, leaseId, leaseExpiresAt };

      const artifactPath = command.type === "save_submission" ? attempt.artifactPath : null;
      if (command.type === "save_submission" && !artifactPath) {
        await this.failCommand(command.commandId, {
          code: "storage_failed",
          message: "没有可写入的提交路径，请重新提交。",
        });
        this.extension.inFlight = null;
        return null;
      }
      return {
        sessionId: attempt.ownerSessionId,
        attemptId: attempt.attemptId,
        templateId: TEMPLATE_ID,
        templateVersion: TEMPLATE_VERSION,
        commandId: command.commandId,
        leaseId,
        leaseExpiresAt,
        type: command.type,
        exercisePath: attempt.exercisePath,
        ...(command.type === "open_exercise" && attempt.compositionSource
          ? { compositionSource: attempt.compositionSource }
          : {}),
        ...(command.type === "open_exercise" && attempt.practiceSource
          ? { practiceSource: attempt.practiceSource }
          : {}),
        ...(command.type === "open_exercise" &&
        (attempt.lessonId === "studio-02-identify" ||
          attempt.lessonId === "studio-01-walk-around" ||
          attempt.lessonId === "space-05-finish")
          ? { practiceLessonId: attempt.lessonId }
          : {}),
        ...(command.type === "read_scene" &&
        attempt.sharedComposition &&
        isSemanticVersion(addonVersion) &&
        compareVersions(addonVersion, "0.2.12") >= 0
          ? { checkpointPath: this.compositionCheckpoint(attempt, command.commandId) }
          : {}),
        ...(command.type === "read_scene" &&
        attempt.lessonId &&
        spaceCheckpointLessons.has(attempt.lessonId) &&
        isSemanticVersion(addonVersion) &&
        compareVersions(addonVersion, "0.2.25") >= 0
          ? { spaceCheckpointPath: this.spaceCheckpoint(attempt, command.commandId) }
          : {}),
        ...(artifactPath ? { artifactPath } : {}),
        ...(command.composition ? { lessonId: command.composition.lessonId } : {}),
        ...(command.composition?.goalGhost ? { goalGhost: command.composition.goalGhost } : {}),
        ...(command.composition?.intentId === undefined
          ? {}
          : { intentId: command.composition.intentId }),
        // 检查与「拍一张」都要从练习里回一张画面：路径由连接器指定，扩展只管往这里写。
        ...(command.type === "read_scene" || command.type === "capture_view"
          ? { framePath: this.framePath(attempt.attemptId, command.commandId) }
          : {}),
        ...(renderRequested
          ? { renderPath: this.renderPath(attempt.attemptId, command.commandId) }
          : {}),
      };
    }
    return null;
  }

  private canDispatch(
    command: CommandRecord,
    attempt: AttemptRecord,
    document: ExtensionDocument,
  ): boolean {
    // 打开指令一律派发：是否真的切换由扩展判断（未保存改动会回 unsaved_changes）。
    if (command.type === "open_exercise") return true;
    if (!document.path || !samePath(document.path, attempt.exercisePath)) return false;
    return (
      document.template?.templateId === attempt.templateId &&
      document.template.templateVersion === attempt.templateVersion
    );
  }

  private async failCommand(commandId: string, error: ProtocolErrorBody): Promise<void> {
    await this.store.mutate((state) => {
      const command = state.commands[commandId];
      if (!command || command.state === "succeeded" || command.state === "failed") return;
      command.state = "failed";
      command.error = error;
    });
  }

  private async receiveReceipt(body: Record<string, unknown>): Promise<void> {
    if (!isAcceptedProtocolVersion(body["protocolVersion"])) {
      fail(426, "version_mismatch", "扩展协议版本与本机连接器不一致。");
    }
    this.requireKnownInstance(body["instanceId"]);
    this.requireTargetSession(body, "回执");
    const commandId = body["commandId"];
    if (!isUuid(commandId)) fail(400, "invalid_request", "字段 commandId 必须是 UUID。");
    const attemptId = body["attemptId"];
    if (!isUuid(attemptId)) fail(400, "invalid_request", "字段 attemptId 必须是 UUID。");
    const leaseId = body["leaseId"];
    if (!isUuid(leaseId)) fail(400, "invalid_request", "字段 leaseId 必须是 UUID。");
    const outcome = body["outcome"];
    if (outcome !== "succeeded" && outcome !== "failed") {
      fail(400, "invalid_request", "字段 outcome 必须是 succeeded 或 failed。");
    }
    if (body["templateId"] !== TEMPLATE_ID || body["templateVersion"] !== TEMPLATE_VERSION) {
      fail(409, "receipt_conflict", "回执的模板身份与本机记录不一致。");
    }

    const state = this.store.read();
    const command = state.commands[commandId];
    if (!command) fail(409, "receipt_conflict", "这条指令不在本机记录里。");
    const attempt = state.attempts[command.attemptId];
    if (!attempt) fail(409, "receipt_conflict", "这条指令对应的练习不存在。");
    if (command.attemptId !== attemptId) {
      fail(409, "receipt_conflict", "回执的练习与指令不一致。");
    }
    if (command.state === "succeeded" || command.state === "failed") {
      if (command.state === outcome) return;
      fail(409, "receipt_conflict", "这条指令已经结束，不接受相反结果。");
    }
    if (command.leaseId === null || command.leaseId !== leaseId) {
      fail(409, "receipt_conflict", "租约已失效或被更新，回执不再接受。");
    }

    const document = this.parseDocument(body["document"]);
    this.extension.lastSeenAt = iso(this.hooks.now());
    this.extension.document = document;
    // 回执也会换文档（open_exercise 之后就是练习副本）：会话那份跟着更新，
    // 否则 /status 里的文件名还停在轮询时的空白工程。
    const session = parseExtensionIdentity(body).extensionSession;
    if (session !== null && this.extension.sessions[session]) {
      this.extension.sessions[session].document = document;
    }
    this.extension.inFlight = null;

    if (outcome === "failed") {
      const error = body["error"];
      if (typeof error !== "object" || error === null) {
        fail(400, "invalid_request", "失败回执必须带 error。");
      }
      const code = (error as Record<string, unknown>)["code"];
      const message = (error as Record<string, unknown>)["message"];
      if (typeof code !== "string" || typeof message !== "string") {
        fail(400, "invalid_request", "失败回执的 error 形状不对。");
      }
      await this.store.mutate((next) => {
        const record = next.commands[commandId];
        if (record) {
          record.state = "failed";
          record.error = { code: code as ErrorCode, message };
        }
      });
      if (code === "different_project" || code === "unsaved_changes") {
        await this.markAttemptProblem(attempt.attemptId, { code: code as ErrorCode, message });
      }
      return;
    }

    const result = body["result"];
    if (typeof result !== "object" || result === null || Array.isArray(result)) {
      fail(400, "invalid_request", "成功回执必须带 result。");
    }
    const resultRecord = result as Record<string, unknown>;

    if (command.type === "select_key_light") {
      if (resultRecord["selectedRole"] !== "key-light") {
        fail(400, "invalid_request", "定位主光的回执必须报告 key-light。");
      }
      await this.finishCommand(commandId, { selectedRole: "key-light" });
      return;
    }

    if (command.type === "capture_view") {
      // 「拍一张」只交本次视口状态与这一次的画面；场景快照仍由 read_scene 交。
      if (!document.path || !samePath(document.path, attempt.exercisePath)) {
        await this.markAttemptProblem(attempt.attemptId, {
          code: "different_project",
          message: "Blender 当前打开的不是这份练习，请切回个人副本。",
        });
        await this.failCommand(commandId, {
          code: "different_project",
          message: "回到这份练习再拍。",
        });
        return;
      }
      const view = parseViewState(resultRecord["view"]);
      const frameReport = resultRecord["frame"];
      const frame = frameReport === undefined ? null : parseFrameReport(frameReport);
      const record: ViewRecord = { commandId, capturedAt: iso(this.hooks.now()), ...view };
      await this.store.mutate((next) => {
        const current = next.attempts[attempt.attemptId];
        if (!current) return;
        // 按回执 ID 去重：同一张回执只对应一个观察位置。
        current.views = [
          ...current.views.filter((item) => item.commandId !== commandId),
          record,
        ].slice(-MAX_VIEWS);
        current.updatedAt = iso(this.hooks.now());
      });
      if (frame || command.renderRequested) {
        const stored = await this.recordFrame(
          attempt,
          commandId,
          frame,
          command.renderRequested ? resultRecord["renderState"] === "rendering" : undefined,
        );
        await this.finishCommand(commandId, {
          view: record,
          ...(stored === null ? {} : { frame: await this.frameView(attempt.attemptId, stored) }),
          ...(parseFrameState(resultRecord["frameState"]) === null
            ? {}
            : { frameState: parseFrameState(resultRecord["frameState"]) }),
        });
        return;
      }
      const viewFrameState = parseFrameState(resultRecord["frameState"]);
      await this.finishCommand(commandId, {
        view: record,
        ...(viewFrameState === null ? {} : { frameState: viewFrameState }),
      });
      return;
    }

    const snapshot = parseSnapshot(resultRecord["snapshot"]);
    if (
      snapshot.attemptId !== attempt.attemptId ||
      snapshot.sessionId !== attempt.ownerSessionId ||
      snapshot.templateVersion !== attempt.templateVersion
    ) {
      fail(409, "receipt_conflict", "快照身份与本次练习不一致。");
    }
    if (!document.path || !samePath(document.path, attempt.exercisePath)) {
      await this.markAttemptProblem(attempt.attemptId, {
        code: "different_project",
        message: "Blender 当前打开的不是这份练习，请切回个人副本。",
      });
      await this.failCommand(commandId, {
        code: "different_project",
        message: "回执里的文档路径不是这份练习。",
      });
      return;
    }

    if (command.type === "open_exercise") {
      await this.store.mutate((next) => {
        const record = next.attempts[attempt.attemptId];
        if (!record) return;
        record.initialSnapshot ??= snapshot;
        record.lastSnapshot = snapshot;
        record.problem = null;
        if (record.state !== "submitted") record.state = "created";
        record.updatedAt = iso(this.hooks.now());
      });
      await this.finishCommand(commandId, { snapshot });
      return;
    }

    if (command.type === "read_scene") {
      const frameReport = resultRecord["frame"];
      const frame = frameReport === undefined ? null : parseFrameReport(frameReport);
      const frameState = parseFrameState(resultRecord["frameState"]);
      await this.store.mutate((next) => {
        const record = next.attempts[attempt.attemptId];
        if (!record) return;
        record.lastSnapshot = snapshot;
        record.updatedAt = iso(this.hooks.now());
      });
      let stored = null;
      if (frame || command.renderRequested) {
        stored = await this.recordFrame(
          attempt,
          commandId,
          frame,
          command.renderRequested ? resultRecord["renderState"] === "rendering" : undefined,
        );
      }
      if (frame === null) {
        // 没取到实机画面：如实记一条（后台无头、窗口抓不到都走这里），别让网页
        // 以为「有图但没加载出来」。判分照常，学生再点一次检查就是重拍。
        await this.markAttemptProblem(attempt.attemptId, {
          code: "frame_unavailable",
          message: `这次检查没能取到实机画面：${frameState?.reason ?? "原因未知"}。判分照常，可再点一次检查重拍。`,
        });
      }
      await this.finishCommand(commandId, {
        snapshot,
        ...(stored === null ? {} : { frame: await this.frameView(attempt.attemptId, stored) }),
        ...(frameState === null ? {} : { frameState }),
      });
      return;
    }

    await this.saveSubmission(command, attempt, snapshot);
  }

  /** 提交只在文件真的落盘且非空后才成立，否则这一轮按失败处理。 */
  private async saveSubmission(
    command: CommandRecord,
    attempt: AttemptRecord,
    snapshot: Snapshot,
  ): Promise<void> {
    const submissionId = command.submissionId;
    const artifactPath = attempt.artifactPath;
    if (!submissionId || !artifactPath) {
      await this.failCommand(command.commandId, {
        code: "storage_failed",
        message: "没有可用的提交路径，请重新提交。",
      });
      return;
    }
    const info = await stat(artifactPath).catch(() => null);
    if (info === null || !info.isFile() || info.size === 0) {
      await this.store.mutate((state) => {
        state.quarantined.push({
          commandId: command.commandId,
          artifactPath,
          notedAt: iso(this.hooks.now()),
        });
      });
      await this.failCommand(command.commandId, {
        code: "save_failed",
        message: "Blender 没有写出提交文件，请再保存一次。",
      });
      return;
    }
    const initial = attempt.initialSnapshot ?? snapshot;
    await this.store.mutate((state) => {
      state.submissions[submissionId] = {
        submissionId,
        sessionId: attempt.ownerSessionId,
        attemptId: attempt.attemptId,
        templateId: TEMPLATE_ID,
        templateVersion: TEMPLATE_VERSION,
        savedAt: iso(this.hooks.now()),
        explanation: command.explanation ?? "",
        initialSnapshot: initial,
        finalSnapshot: snapshot,
        artifactPath,
        artifactBytes: info.size,
      };
      const record = state.attempts[attempt.attemptId];
      if (record) {
        record.submissionId = submissionId;
        record.state = "submitted";
        record.lastSnapshot = snapshot;
        record.updatedAt = iso(this.hooks.now());
      }
      const stored = state.commands[command.commandId];
      if (stored) stored.submissionId = submissionId;
    });
    await this.finishCommand(command.commandId, { submissionId, snapshot });
  }

  private async finishCommand(commandId: string, result: Record<string, unknown>): Promise<void> {
    await this.store.mutate((state) => {
      const command = state.commands[commandId];
      if (!command) return;
      command.state = "succeeded";
      command.result = result;
    });
  }

  private async markAttemptProblem(attemptId: string, problem: ProtocolErrorBody): Promise<void> {
    await this.store.mutate((state) => {
      const record = state.attempts[attemptId];
      if (!record) return;
      record.problem = problem;
      record.updatedAt = iso(this.hooks.now());
    });
  }

  /** 一张画面的对外视图：只给回执 ID 与可取回的地址，不暴露本机落盘路径。 */
  private async frameView(attemptId: string, frame: FrameRecord): Promise<Record<string, unknown>> {
    const originalUrl = `/local-blender/v1/attempts/${attemptId}/frames/${frame.commandId}.png?image=frame`;
    const picture = frame.render && !frame.source && frame.status !== "unavailable"
      ? await this.picture(attemptId, frame.commandId, frame.filePath, frame.render)
      : null;
    const available = frame.bytes > 0 && frame.status !== "unavailable";
    return {
      commandId: frame.commandId,
      url: frame.source || frame.status === "unavailable"
        ? originalUrl
        : `/local-blender/v1/attempts/${attemptId}/frames/${frame.commandId}.png` +
          (picture ? `?image=${picture.state}` : ""),
      // 实机原图固定地址：即时回图、比页、判分对照都用这一张，正式渲染另行归档。
      ...(available
        ? {
            frameUrl: originalUrl,
          }
        : {}),
      available,
      ...(picture ? { imageState: picture.state } : {}),
      ...(frame.source ? { source: frame.source } : {}),
      ...(frame.status ? { status: frame.status } : {}),
      width: picture?.width ?? frame.width,
      height: picture?.height ?? frame.height,
      bytes: picture?.bytes ?? frame.bytes,
      captureMs: frame.captureMs,
      capturedAt: frame.capturedAt,
    };
  }

  /** 视口图落在本机状态目录的 `frames/<attemptId>/<commandId>.png`，扩展按这个路径写。 */
  private framePath(attemptId: string, commandId: string): string {
    return join(this.options.dataDir, "frames", attemptId, `${commandId}.png`);
  }

  private renderPath(attemptId: string, commandId: string): string {
    return join(this.options.dataDir, "renders", attemptId, `${commandId}.png`);
  }

  private async picture(
    attemptId: string,
    commandId: string,
    preview: string | null,
    render: FrameRecord["render"],
  ): Promise<{
    state: "ready" | "preview" | "rendering" | "missing";
    path: string | null;
    bytes?: number;
    width?: number;
    height?: number;
  }> {
    const read = async (path: string) => {
      const info = await stat(path).catch(() => null);
      if (!info?.isFile() || info.size === 0) return null;
      const size = await this.readPngSize(path);
      return size ? { ...size, bytes: info.size, path } : null;
    };
    if (render?.until) {
      const path = this.renderPath(attemptId, commandId);
      const finished = await read(path);
      if (finished) return { state: "ready", ...finished };
      if (Date.parse(render.until) > this.hooks.now().getTime() && !existsSync(path + ".failed")) {
        return { state: "rendering", path: null };
      }
    }
    const fallback = preview ? await read(preview) : null;
    return fallback
      ? { state: render ? "preview" : "ready", ...fallback }
      : { state: "missing", path: null };
  }

  /** 只按 PNG 的 IHDR 读尺寸，不信任扩回报的数字。 */
  private async readPngSize(filePath: string): Promise<{ width: number; height: number } | null> {
    const file = await open(filePath, "r").catch(() => null);
    if (!file) return null;
    const head = Buffer.alloc(24);
    try {
      if ((await file.read(head, 0, head.length, 0)).bytesRead !== head.length) return null;
    } catch {
      return null;
    } finally {
      await file.close();
    }
    const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    if (!head.subarray(0, 8).equals(signature)) return null;
    return { width: head.readUInt32BE(16), height: head.readUInt32BE(20) };
  }

  /**
   * 收下一张检查画面。
   *
   * 路径必须是本次指令给的那一个（扩展不能往别处写），文件必须真的是 PNG。
   * 画面缺了不该把判分挡住，所以落盘有问题只记一条 problem，回执照常结束。
   */
  private async recordFrame(
    attempt: AttemptRecord,
    commandId: string,
    report: ReturnType<typeof parseFrameReport> | null,
    renderRequested?: boolean,
  ): Promise<FrameRecord | null> {
    const expected = this.framePath(attempt.attemptId, commandId);
    if (report && !samePath(report.path, expected)) {
      fail(400, "invalid_request", "视口图不在本次检查给定的路径上。");
    }
    const info = await stat(expected).catch(() => null);
    const size = info && info.isFile() ? await this.readPngSize(expected) : null;
    const hasFile = info?.isFile() === true && info.size > 0 && size !== null;
    if (!hasFile && renderRequested === undefined) {
      await this.markAttemptProblem(attempt.attemptId, {
        code: "storage_failed",
        message: "检查画面没能落盘，判分照常，但这张「我的画面」缺了。",
      });
      return null;
    }
    const frame: FrameRecord = {
      commandId,
      filePath: expected,
      // 没取到图就如实记 0，别拿 1200×900 的假尺寸冒充一张图。
      width: size?.width ?? 0,
      height: size?.height ?? 0,
      bytes: hasFile ? (info?.size ?? 0) : 0,
      captureMs: Math.round(report?.captureMs ?? 0),
      capturedAt: iso(this.hooks.now()),
      ...(report?.source ? { source: report.source } : {}),
      ...(report?.status ? { status: report.status } : !hasFile ? { status: "unavailable" } : {}),
      ...(renderRequested === undefined
        ? {}
        : {
            render: {
              until: renderRequested
                ? iso(new Date(this.hooks.now().getTime() + RENDER_WAIT_MS))
                : null,
            },
          }),
    };
    const dropped: string[] = [];
    await this.store.mutate((next) => {
      const record = next.attempts[attempt.attemptId];
      if (!record) return;
      record.frames = [...record.frames, frame];
      while (record.frames.length > MAX_FRAMES) {
        const oldest = record.frames.shift();
        if (oldest) dropped.push(oldest.filePath);
      }
      record.problem = null;
      record.updatedAt = iso(this.hooks.now());
    });
    for (const filePath of dropped) await rm(filePath, { force: true }).catch(() => undefined);
    return frame;
  }

  private async sendFrameFile(response: ServerResponse, filePath: string): Promise<void> {
    const info = await stat(filePath).catch(() => null);
    if (info === null || !info.isFile() || info.size === 0) {
      fail(404, "frame_not_found", "这张画面已不在本机。");
    }
    response.writeHead(200, {
      "Content-Type": "image/png",
      "Content-Length": String(info.size),
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    createReadStream(filePath).pipe(response);
  }

  // ----------------------------------------------------------------- 作业归档（第 7 节）

  /**
   * 一条作业归到哪一关。
   *
   * 权威是练习自己的 `lessonId`（创建练习时就定下）；请求里给的 `lessonId` 只用来对账，
   * 对不上就是「错关卡的作业」，宁可拒绝也不要挂到别的关下面。v0.1 老流程开的练习
   * 没有关卡标识，那时只有明暗课，按 `light` 认。
   */
  private homeworkLesson(attempt: AttemptRecord, requested: string | undefined): string {
    const own = attempt.lessonId ?? null;
    if (requested === undefined) {
      if (own === null) fail(400, "invalid_request", "这份练习没有关卡标识，归档要带 lessonId。");
      return own;
    }
    const lesson = lessonTemplates[requested];
    if (lesson === undefined) fail(400, "invalid_request", "没有这个关卡。");
    if (own !== null && own !== requested) {
      fail(409, "receipt_conflict", `这份练习是 ${own}，不是 ${requested}。`);
    }
    if (own === null && lesson.unit !== this.attemptUnit(attempt)) {
      fail(409, "receipt_conflict", `这条回执不属于「${lesson.unit}」单元。`);
    }
    return requested;
  }

  /** 这份练习属于哪个单元；没有关卡标识的老练习按 v0.1 的明暗课算。 */
  private attemptUnit(attempt: AttemptRecord): UnitName {
    const lesson = attempt.lessonId === undefined ? null : lessonTemplates[attempt.lessonId];
    return lesson?.unit ?? "light";
  }

  /**
   * 归档一条作业。
   *
   * 顺序按 Leader 的裁决：**先**校验这条回执是同一练习、同一关卡的成功检查，
   * **再**去找它关联的那张图。合法缺图照常建档、成绩不丢；错练习或错关卡的回执拒绝。
   */
  private async archiveHomework(
    attempt: AttemptRecord,
    body: Record<string, unknown>,
  ): Promise<{ status: number; view: Record<string, unknown> }> {
    const request = parseHomeworkBody(body);
    const state = this.store.read();

    const existing = state.homework[request.homeworkId];
    if (existing) {
      if (existing.attemptId !== attempt.attemptId) {
        fail(409, "request_conflict", "这个作业号已经用在别的练习上。");
      }
      if (
        attempt.sharedComposition &&
        (existing.commandId !== request.commandId ||
          (request.lessonId !== undefined && existing.lessonId !== request.lessonId))
      ) {
        fail(409, "request_conflict", "这个作业号已经用在另一条构图检查上。");
      }
      // 同一 ID 重试：原样回同一条，不再复制第二张图。
      return { status: 201, view: await this.homeworkView(existing) };
    }

    const fixedLessonId = attempt.sharedComposition
      ? null
      : this.homeworkLesson(attempt, request.lessonId);
    const command = state.commands[request.commandId];
    if (!command) fail(404, "command_not_found", "没有这次检查。");
    if (command.attemptId !== attempt.attemptId) {
      fail(409, "receipt_conflict", "这条回执不是这份练习的检查。");
    }
    if (command.type !== "read_scene" && command.type !== "capture_view") {
      fail(400, "invalid_request", "只有「检查」的回执能存成作业。");
    }
    if (command.state !== "succeeded") {
      fail(409, "receipt_conflict", "这次检查还没有成功回执，等结果出来再存。");
    }
    const lessonId = fixedLessonId ?? command.composition?.lessonId;
    if (
      !lessonId ||
      (attempt.sharedComposition && request.lessonId !== undefined && request.lessonId !== lessonId)
    ) {
      fail(409, "receipt_conflict", "这条检查回执不属于指定的构图关卡。");
    }
    const intentId = command.composition?.intentId;
    if (attempt.sharedComposition && lessonId !== PLACE && intentId === undefined) {
      fail(400, "invalid_request", "先选择构图意图并重新检查，再保存作业。");
    }

    // 一次检查只归档一次：换一个 homeworkId 再来，就是重复归档。
    const replay = Object.values(state.homework).find(
      (item) => item.attemptId === attempt.attemptId && item.commandId === request.commandId,
    );
    if (replay) {
      fail(409, "request_conflict", `这次检查已经存过作业了（${replay.homeworkId}）。`);
    }

    // 回执通过了，再找它关联的那张图；没有照常建档。
    const frame = attempt.frames.find((item) => item.commandId === request.commandId) ?? null;
    let imagePath: string | null = null;
    let image: { width: number; height: number; bytes: number } | null = null;
    if (frame) {
      const target = this.homeworkImagePath(attempt.attemptId, request.homeworkId);
      const copied = await mkdir(dirname(target), { recursive: true })
        .then(() => copyFile(frame.filePath, target))
        .then(() => true)
        .catch(() => false);
      if (copied) {
        imagePath = target;
        image = { width: frame.width, height: frame.height, bytes: frame.bytes };
      } else {
        // 检查图可能已被轮转删掉：作业照建，只是没有画面。
        await rm(target, { force: true }).catch(() => undefined);
      }
    }

    const record: HomeworkRecord = {
      homeworkId: request.homeworkId,
      attemptId: attempt.attemptId,
      lessonId,
      ...(intentId === undefined ? {} : { intentId }),
      commandId: request.commandId,
      ...(request.stepId === undefined ? {} : { stepId: request.stepId }),
      score: request.score,
      stars: request.stars ?? null,
      passed: request.passed,
      savedAt: iso(this.hooks.now()),
      terms: request.terms === undefined ? null : request.terms,
      imagePath,
      imageWidth: image?.width ?? null,
      imageHeight: image?.height ?? null,
      imageBytes: image?.bytes ?? null,
      ...(frame?.source || parseFrameState(command.result?.["frameState"])
        ? { originalOnly: true as const }
        : {}),
      ...(frame?.render ? { render: frame.render } : {}),
    };
    await this.store.mutate((next) => {
      next.homework[record.homeworkId] = record;
    });
    return { status: 201, view: await this.homeworkView(record) };
  }

  /**
   * 作业图独立留在 `homework/<attemptId>/<homeworkId>.png`，不参与检查图那 12 张的轮转。
   * 键用网页给的 `homeworkId`，同一 ID 重试覆盖同一份，不会堆出第二张。
   */
  private homeworkImagePath(attemptId: string, homeworkId: string): string {
    return join(this.options.dataDir, "homework", attemptId, `${homeworkId}.png`);
  }

  /** 一条作业的对外视图。图在不在每次都看盘：学生手工清掉后要显示 `missing`，不能报 ready。 */
  private async homeworkView(record: HomeworkRecord): Promise<Record<string, unknown>> {
    const originalOnly = this.homeworkUsesOriginal(record);
    const picture = await this.picture(
      record.attemptId,
      record.commandId,
      record.imagePath,
      originalOnly ? undefined : record.render,
    );
    const imageUrl = `/local-blender/v1/homework/${record.homeworkId}/image.png`;
    return {
      homeworkId: record.homeworkId,
      attemptId: record.attemptId,
      lessonId: record.lessonId,
      ...(record.intentId === undefined ? {} : { intentId: record.intentId }),
      ...(record.stepId === undefined ? {} : { stepId: record.stepId }),
      commandId: record.commandId,
      score: record.score,
      ...(record.stars === null ? {} : { stars: record.stars }),
      passed: record.passed,
      savedAt: record.savedAt,
      // 旧作业没有明细：回 null，让网页明确区分「没有证据」与「证据为空」。
      terms: record.terms ?? null,
      imageState: picture.state,
      ...(originalOnly
        ? { available: picture.path !== null, ...(picture.path ? { frameUrl: imageUrl } : {}) }
        : {}),
      image: picture.path
        ? {
            url: imageUrl + (!originalOnly && record.render ? `?image=${picture.state}` : ""),
            width: picture.width ?? 0,
            height: picture.height ?? 0,
            bytes: picture.bytes ?? 0,
          }
        : null,
    };
  }

  private homeworkUsesOriginal(record: HomeworkRecord): boolean {
    // 已用 0.2.28 保存的作业没有标记，从同一次检查的回执识别。
    const receipt = this.store.read().commands[record.commandId]?.result;
    return record.originalOnly === true || parseFrameState(receipt?.["frameState"]) !== null;
  }

  /** 「我的作业」统一倒序：`savedAt` 相同（同一毫秒）时后归档的排前面。 */
  private async homeworkViews(records: HomeworkRecord[]): Promise<Record<string, unknown>[]> {
    const ordered = records
      .map((record, index) => ({ record, index }))
      .sort((left, right) => {
        const delta = Date.parse(right.record.savedAt) - Date.parse(left.record.savedAt);
        return delta !== 0 ? delta : right.index - left.index;
      });
    const views: Record<string, unknown>[] = [];
    for (const item of ordered) views.push(await this.homeworkView(item.record));
    return views;
  }

  private async sendHomeworkFile(response: ServerResponse, record: HomeworkRecord): Promise<void> {
    const filePath = (
      await this.picture(
        record.attemptId,
        record.commandId,
        record.imagePath,
        this.homeworkUsesOriginal(record) ? undefined : record.render,
      )
    ).path;
    const info = filePath === null ? null : await stat(filePath).catch(() => null);
    if (filePath === null || info === null || !info.isFile() || info.size === 0) {
      fail(404, "homework_image_not_found", "这条作业的画面已不在本机。");
    }
    response.writeHead(200, {
      "Content-Type": "image/png",
      "Content-Length": String(info.size),
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    createReadStream(filePath).pipe(response);
  }

  private async sendSubmissionFile(response: ServerResponse, submissionId: string): Promise<void> {
    const submission = this.store.read().submissions[submissionId];
    if (!submission) fail(404, "submission_not_found", "没有这份提交。");
    const info = await stat(submission.artifactPath).catch(() => null);
    if (info === null || !info.isFile()) fail(404, "submission_not_found", "提交文件已不在本机。");
    response.writeHead(200, {
      "Content-Type": "application/octet-stream",
      "Content-Length": String(info.size),
      "Content-Disposition": `attachment; filename="sketch-${submissionId}.blend"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    createReadStream(submission.artifactPath).pipe(response);
  }

  // ----------------------------------------------------------------- 维护

  /** 过期租约、过期会话与半份提交在每次读写前收敛一次，避免重启后留下幽灵状态。 */
  private async sweep(): Promise<void> {
    const now = this.hooks.now().getTime();
    const state = this.store.read();
    let dirty = false;
    for (const command of Object.values(state.commands)) {
      if (command.state !== "running" || !command.leaseExpiresAt) continue;
      if (Date.parse(command.leaseExpiresAt) > now) continue;
      if (this.extension.inFlight?.commandId === command.commandId) this.extension.inFlight = null;
      const isWrite = command.type !== "read_scene";
      await this.failCommand(command.commandId, {
        code: "execution_unknown",
        message: isWrite
          ? "连接器没有收到回执，这条写指令不再自动重试，请重新读取当前状态。"
          : "连接器没有收到回执，请再读取一次。",
      });
      dirty = true;
    }
    if (dirty) await this.store.flush();
  }
}
