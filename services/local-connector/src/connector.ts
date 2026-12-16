/**
 * 本机连接器薄入口。
 *
 * 一个进程、一个环回端口，同时提供：
 *   1. 课程静态页（断网可开课）；
 *   2. 浏览器本机接口 `/local-blender/v1`（同源会话 + 白名单指令）；
 *   3. 扩展接口（bearer + 配对，轮询取指令、回执确认）。
 *
 * 关键口径：进程启动 ≠ 练习已打开。`blender.state` 到 `running` 只说明操作系统接受了进程，
 * 只有携带同一托管路径的扩展回执才能把练习变成 `connected`。
 */

import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join, resolve } from "node:path";
import {
  launchBlender as defaultLaunchBlender,
  pickBlenderExecutable as defaultPickBlender,
  probeBlenderVersion as defaultProbeBlender,
} from "./blender.ts";
import { COMPOSITION_ROOM } from "./composition.ts";
import { sweep } from "./connector/commands.ts";
import {
  roomShadowTileTemplate,
  roomWalkTemplate,
  shadowTileTemplate,
  structureRoomTemplate,
} from "./connector/lessons.ts";
import { ensureBlenderExtension, syncExtension } from "./connector/addon-update.ts";
import { configureBlender as configureBlenderPath, rescanBlender } from "./connector/pairing.ts";
import { handleRequest } from "./connector/routes.ts";
import {
  type BlenderRuntime,
  type ConnectorContext,
  type ConnectorHooks,
  type ConnectorOptions,
  type ExtensionRuntime,
  iso,
} from "./connector/types.ts";
import { TEMPLATE_ID } from "./protocol.ts";
import { removeOwnRegistry, writeRegistry } from "./registry.ts";
import { StateStore } from "./store.ts";
import { ViewportBridge } from "./viewport-bridge.ts";

export { studentCacheDir } from "./connector/types.ts";
export type { ConnectorHooks, ConnectorOptions } from "./connector/types.ts";

export class Connector {
  private readonly ctx: ConnectorContext;
  private readonly server: Server;
  private registryWritten = false;
  private sweepTimer: NodeJS.Timeout | null = null;

  private constructor(
    options: ConnectorOptions,
    store: StateStore,
    courseTemplateDigest: string | null,
    roomTemplates: ReadonlySet<string>,
  ) {
    const exerciseTemplateKey = roomTemplates.has(roomShadowTileTemplate)
      ? roomShadowTileTemplate
      : courseTemplateDigest === null
        ? TEMPLATE_ID
        : shadowTileTemplate;
    const hooks: ConnectorHooks = {
      now: options.hooks?.now ?? (() => new Date()),
      newId: options.hooks?.newId ?? randomUUID,
      probeBlender: options.hooks?.probeBlender ?? defaultProbeBlender,
      // Probe substitutes describe test installations, so opt in explicitly to a real extension operation.
      ensureExtension: options.hooks?.ensureExtension ??
        (options.hooks?.probeBlender ? async () => {} : ensureBlenderExtension),
      launchBlender: options.hooks?.launchBlender ?? defaultLaunchBlender,
      pickBlender: options.hooks?.pickBlender ?? defaultPickBlender,
    };
    const blender: BlenderRuntime = {
      state: "unconfigured",
      version: null,
      problem: null,
      process: null,
      picking: false,
    };
    const extension: ExtensionRuntime = {
      lastSeenAt: null,
      document: null,
      problem: null,
      inFlight: null,
      dispatching: false,
      sessions: {},
    };
    const viewport = new ViewportBridge();
    this.ctx = {
      options,
      hooks,
      store,
      extension,
      blender,
      viewport,
      exerciseTemplateKey,
      courseTemplateDigest,
      roomTemplates,
      port: 0,
      progressWriteQueue: Promise.resolve(),
      progressRevision: 0,
      address: () => this.address,
    };
    this.server = createServer(this.handler());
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
    const dataDir = resolve(options.dataDir);
    const store = await StateStore.open(dataDir);
    const connector = new Connector({ ...options, dataDir }, store, courseTemplateDigest, roomTemplates);
    try {
      const configured = options.blenderPath ?? store.read().blenderPath;
      if (configured) await connector.configureBlender(configured, { silent: true });
      if (configured && connector.ctx.blender.state === "ready") {
        await syncExtension(connector.ctx, configured);
      } else if (!options.blenderPath) {
        await rescanBlender(connector.ctx, { skip: configured });
      }
      return connector;
    } catch (error) {
      await store.release();
      throw error;
    }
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
    this.ctx.port = address.port;
    this.startSweep();
    await this.announceEndpoint();
    await this.announceRegistry();
    return this.ctx.port;
  }

  /**
   * 挂进别人的进程（开发服务器）时用它告知对外端口。
   *
   * 挂载模式下连接器不自己 listen，但它要靠端口算同源 Host，否则浏览器
   * 和扩展发来的请求都会被 403 挡掉。宿主的端口是多少，这里就写成多少。
   */
  adoptPort(port: number): void {
    this.ctx.port = port;
    this.startSweep();
    void this.announceEndpoint();
    void this.announceRegistry();
  }

  /** 把同一套请求处理交给宿主挂载；调用方负责在收到请求时调用返回值。 */
  handler(): (request: IncomingMessage, response: ServerResponse) => void {
    return (request, response) => {
      void handleRequest(this.ctx, request, response);
    };
  }

  get address(): string {
    return `http://127.0.0.1:${this.ctx.port}`;
  }

  /** 记录学生选择的 Blender，并实探测版本。路径只来自本机，网页无法指定。 */
  async configureBlender(path: string, options?: { silent?: boolean }): Promise<void> {
    return configureBlenderPath(this.ctx, path, options);
  }

  async close(): Promise<void> {
    if (this.sweepTimer) clearInterval(this.sweepTimer);
    await this.ctx.viewport.close().catch(() => undefined);
    await new Promise<void>((resolveClose) => this.server.close(() => resolveClose()));
    if (this.registryWritten && this.ctx.options.profile && this.ctx.options.registryDir) {
      // 只删本进程写的那一份：同 profile 已经起了新连接器时，登记归它。
      await removeOwnRegistry(this.ctx.options.registryDir, this.ctx.options.profile).catch(
        () => undefined,
      );
    }
    await this.ctx.store.release();
  }

  private startSweep(): void {
    if (this.sweepTimer) return;
    this.sweepTimer = setInterval(() => {
      void sweep(this.ctx).catch(() => undefined);
    }, 2_000);
    this.sweepTimer.unref();
  }

  /**
   * 把当前地址写进状态目录。
   *
   * 端口只有一个：挂载模式跟着网页走，独立运行时默认 47821（见 Workspace/Coordination/Sketch/TEAM.md 的端口表）。
   * 学生不该被要求记住这件事：扩展的配对框留空时会读这个文件。写不下来也不影响上课，还有手填地址这条退路。
   */
  private async announceEndpoint(): Promise<void> {
    try {
      await mkdir(this.ctx.options.dataDir, { recursive: true });
      const payload = { baseUrl: this.address, updatedAt: iso(this.ctx.hooks.now()) };
      await writeFile(
        join(this.ctx.options.dataDir, "endpoint.json"),
        `${JSON.stringify(payload, null, 2)}\n`,
        "utf8",
      );
    } catch {
      // 目录只读、磁盘满之类的情况：静默跳过，不阻断开课。
    }
  }

  /**
   * 写本机登记（第 9.1 节）：插件靠它找到课堂，学生不输入地址。
   *
   * 只有显式给了 `profile` 才写——自动化测试与隔离试产不给，就不会在学生那份
   * 登记里留下自己的端口。写不下来也不阻断开课，插件还有手填地址这条退路。
   */
  private async announceRegistry(): Promise<void> {
    const profile = this.ctx.options.profile;
    const dir = this.ctx.options.registryDir;
    if (profile === undefined || dir === undefined) return;
    this.registryWritten = true;
    try {
      await writeRegistry(dir, {
        profile,
        baseUrl: this.address,
        dataDir: this.ctx.options.dataDir,
        startedAt: iso(this.ctx.hooks.now()),
      });
    } catch {
      // 目录只读、磁盘满：静默跳过。
    }
  }
}
