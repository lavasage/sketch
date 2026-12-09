/**
 * Blender 路径配置、显式启动、配对短码、扩展配对与「接入此窗口」。
 */

import { randomBytes } from "node:crypto";
import type { ServerResponse } from "node:http";
import { isAbsolute } from "node:path";
import { type LaunchedProcess, isSupportedVersion } from "../blender.ts";
import {
  type ErrorCode,
  type ProtocolErrorBody,
  PROTOCOL_VERSION,
  fail,
  requireExtensionProtocol,
  isSemanticVersion,
  requireUuid,
  parseAttachRequest,
  parseExtensionIdentity,
} from "../protocol.ts";
import type { AttemptRecord } from "../store.ts";
import { syncExtension, updatesDirectory } from "./addon-update.ts";
import { sendJson } from "./http.ts";
import { blenderState, currentAttempt, isExtensionOnline, selectionView } from "./status.ts";
import {
  PAIRING_CODE_MAX_FAILURES,
  PAIRING_CODE_TTL_MS,
  type ConnectorContext,
  iso,
  tokenHash,
} from "./types.ts";

/** 同时更新运行状态与本机记录。恢复有效配置时无需改写磁盘。 */
export async function rememberBlenderVersion(ctx: ConnectorContext, path: string, version: string) {
  const previous = ctx.store.read();
  if (path !== previous.blenderPath || version !== previous.blenderVersion) {
    await ctx.store.mutate((state) => {
      state.blenderPath = path;
      state.blenderVersion = version;
    });
  }
  const supported = isSupportedVersion(version);
  ctx.blender.state = supported ? "ready" : "incompatible";
  ctx.blender.version = version;
  ctx.blender.problem = supported ? null : {
    code: "version_mismatch",
    message: `课堂需要 Blender 4.5.x，本机是 ${version}。请在准备工具里选择 4.5 的安装路径。`,
  };
}

/** 记录学生选择的 Blender，并实探测版本。路径只来自本机，网页无法指定。 */
export async function configureBlender(
  ctx: ConnectorContext,
  path: string,
  options?: { silent?: boolean },
): Promise<void> {
  let version: string;
  try {
    if (!isAbsolute(path)) throw new Error("Blender 路径必须是绝对路径。");
    version = await ctx.hooks.probeBlender(path);
  } catch (error) {
    ctx.blender.state = "unconfigured";
    ctx.blender.version = null;
    ctx.blender.problem = {
      code: "blender_unavailable",
      message: "找不到可用的 Blender，请在准备工具里选择 Blender 4.5 的安装路径。",
    };
    if (!options?.silent) throw error;
    return;
  }
  await rememberBlenderVersion(ctx, path, version);
}

export async function startPicker(
  ctx: ConnectorContext,
  response: ServerResponse,
): Promise<void> {
  if (ctx.blender.picking) fail(409, "extension_busy", "文件选择器已经打开。");
  if (ctx.blender.rescan) fail(409, "extension_busy", "正在检测 Blender 安装路径，请稍后再试。");
  ctx.blender.picking = true;
  sendJson(response, 202, { accepted: true });
  void (async () => {
    try {
      const chosen = await ctx.hooks.pickBlender();
      if (chosen) await configureBlender(ctx, chosen, { silent: true });
    } catch {
      ctx.blender.problem = {
        code: "blender_unavailable",
        message: "打开文件选择器失败，可以改用启动参数指定 Blender 路径。",
      };
    } finally {
      ctx.blender.picking = false;
    }
  })();
}

export async function rescanBlender(ctx: ConnectorContext, options?: { skip: string | null }): Promise<void> {
  if (ctx.blender.rescan) return ctx.blender.rescan;
  if (ctx.blender.state === "starting" || ctx.blender.process || ctx.blender.picking) return;
  const scan = async () => {
    const configured = ctx.store.read().blenderPath;
    const source = ctx.options.blenderCandidates;
    const candidates = typeof source === "function" ? await source() : source ?? [];
    for (const path of new Set([configured, ...candidates])) {
      if (!path || path === options?.skip || !isAbsolute(path)) continue;
      const version = await ctx.hooks.probeBlender(path).catch(() => null);
      if (version && isSupportedVersion(version)) {
        await rememberBlenderVersion(ctx, path, version);
        await syncExtension(ctx, path);
        return;
      }
    }
    if (options === undefined && ctx.blender.state !== "incompatible") {
      ctx.blender.state = "unconfigured";
      ctx.blender.version = null;
      ctx.blender.problem = {
        code: "blender_unavailable",
        message: "没有检测到 Blender 4.5。请确认已安装，或手动选择 Blender 的安装路径。",
      };
    }
  };
  ctx.blender.rescan = scan();
  try {
    await ctx.blender.rescan;
  } finally {
    delete ctx.blender.rescan;
  }
}

/** 交给子进程的登记位置：profile 与目录都照连接器自己的来，插件才读得对。 */
function registryStartup(ctx: ConnectorContext): { profile?: string; registryDir?: string } {
  return {
    ...(ctx.options.profile === undefined ? {} : { profile: ctx.options.profile }),
    ...(ctx.options.registryDir === undefined ? {} : { registryDir: ctx.options.registryDir }),
  };
}

function launchWithCode(ctx: ConnectorContext, executable: string, code: string, exercisePath?: string) {
  return ctx.hooks.launchBlender(executable, exercisePath, {
    connectorUrl: ctx.address(),
    pairingCode: code,
    updatesDir: updatesDirectory(ctx),
    ...registryStartup(ctx),
  });
}

function trackLaunchedProcess(ctx: ConnectorContext, launched: LaunchedProcess): void {
  ctx.blender.process = { pid: launched.pid };
  ctx.blender.state = "running";
  ctx.blender.problem = null;
  void launched.exited.then(() => {
    // 又拉起过一扇新窗口时，旧进程退出不该把新的那扇也标成关了。
    if (ctx.blender.process?.pid !== launched.pid) return;
    ctx.blender.process = null;
    ctx.blender.state = "ready";
    ctx.extension.lastSeenAt = null;
    ctx.extension.document = null;
    ctx.extension.inFlight = null;
  });
}

function newChallenge(now: Date) {
  return {
    code: String(Math.floor(Math.random() * 1_000_000)).padStart(6, "0"),
    expiresAt: iso(new Date(now.getTime() + PAIRING_CODE_TTL_MS)),
    failedAttempts: 0,
  };
}

function clearExtensionConnection(ctx: ConnectorContext) {
  Object.assign(ctx.extension, {
    lastSeenAt: null, document: null, problem: null, inFlight: null, sessions: {},
  });
}

/** 发一个「只给这次启动用」的六位码；兑一次即废，120 秒过期。 */
async function issueLaunchCode(
  ctx: ConnectorContext,
): Promise<{ code: string; expiresAt: string }> {
  const now = ctx.hooks.now();
  const challenge = newChallenge(now);
  const { code, expiresAt } = challenge;
  await ctx.store.mutate((next) => {
    next.pendingLaunch = { ...challenge, startedAt: iso(now) };
  });
  return { code, expiresAt };
}

async function dropLaunchCode(ctx: ConnectorContext, code: string): Promise<void> {
  await ctx.store.mutate((next) => {
    if (next.pendingLaunch?.code === code) next.pendingLaunch = null;
  });
}

/**
 * 让选定位空出来（新窗口即将凭授权接管）。
 *
 * 只对「有会话」的配对动：老插件单窗口没有选定这个概念，清 `targetSession`
 * 反而会让它多走一次判定。凭据不撤——旧窗口照常轮询，只是不再是选定窗口。
 */
async function dropSelectionForPendingLaunch(
  ctx: ConnectorContext,
  code: string,
): Promise<void> {
  await ctx.store.mutate((next) => {
    // 先兑换或先手动接入都会消耗待启动授权，保留已经选定的会话。
    if (next.pendingLaunch?.code !== code) return;
    if (!next.pairing || next.pairing.selectionMode !== "session") return;
    next.pairing.targetSession = null;
    next.pairing.addonVersion = null;
  });
}

/**
 * 显式启动（第 9.2 节）：拉起 Blender、给它一次性码，**不建练习**。
 *
 * 已经有一扇选定窗口时，这次启动让旧选定让位（旧窗口不关闭、不动未保存内容），
 * 新窗口凭本次授权接管——学生点「启动并连接」就是要用新窗口上课。
 */
export async function launchClassroomBlender(ctx: ConnectorContext): Promise<object> {
  await ctx.blender.rescan;
  const state = ctx.store.read();
  const executable = state.blenderPath;
  if (ctx.blender.version && !isSupportedVersion(ctx.blender.version)) {
    fail(426, "version_mismatch", "请在准备工具里选择 Blender 4.5 的安装路径。");
  }
  if (!executable || !ctx.blender.version) {
    fail(503, "blender_unavailable", "还没有选择 Blender 安装路径，请先在准备工具里选择。");
  }
  // 只挡「上一次还在起」：已经开着的进程不算冲突，学生完全可以再要一扇新窗口。
  if (ctx.blender.state === "starting") {
    fail(409, "extension_busy", "Blender 正在启动，请等窗口出来。");
  }
  ctx.blender.state = "starting";
  let issued: { code: string; expiresAt: string } | undefined;
  try {
    const updateProblem = await syncExtension(ctx, executable);
    issued = await issueLaunchCode(ctx);
    const launched = await launchWithCode(ctx, executable, issued.code);
    trackLaunchedProcess(ctx, launched);
    if (updateProblem) ctx.blender.problem = { code: "extension_outdated", message: updateProblem };
  } catch {
    ctx.blender.state = ctx.blender.process ? "running" : "ready";
    if (issued) await dropLaunchCode(ctx, issued.code);
    fail(503, "blender_unavailable", "Blender 没能启动，请检查安装路径或重新选择。");
  }
  await dropSelectionForPendingLaunch(ctx, issued.code);
  return {
    blender: {
      state: blenderState(ctx),
      version: ctx.store.read().blenderVersion,
      problem: ctx.blender.problem,
    },
    pairingCode: issued.code,
    pairingCodeExpiresAt: issued.expiresAt,
  };
}

async function setAttemptProblem(
  ctx: ConnectorContext,
  attempt: AttemptRecord,
  problem: ProtocolErrorBody,
): Promise<void> {
  await ctx.store.mutate((state) => {
    const record = state.attempts[attempt.attemptId];
    if (!record) return;
    record.problem = problem;
    record.state = "error";
    record.updatedAt = iso(ctx.hooks.now());
  });
}

/**
 * 旧插件单窗口的开练拉起。`starting` 只代表请求已发出，练习是否打开仍等扩展回执。
 *
 * 新插件的开练不会进这里。显式启动走 `launchClassroomBlender`，不建练习。
 * 这里仍带一次性码，是为了旧流程拉起的那一扇能完成配对；不提前清掉已有选定。
 */
export async function startBlender(ctx: ConnectorContext, attempt: AttemptRecord): Promise<void> {
  await ctx.blender.rescan;
  const state = ctx.store.read();
  const executable = state.blenderPath;
  if (!executable || !ctx.blender.version || !isSupportedVersion(ctx.blender.version)) {
    await setAttemptProblem(ctx, attempt, {
      code: "blender_unavailable",
      message: "还没有选择 Blender 安装路径。",
    });
    return;
  }
  if (ctx.blender.process || ctx.blender.state === "starting") return;
  ctx.blender.state = "starting";
  try {
    await syncExtension(ctx, executable);
    const issued = await issueLaunchCode(ctx);
    const launched = await launchWithCode(ctx, executable, issued.code, attempt.exercisePath);
    trackLaunchedProcess(ctx, launched);
  } catch {
    ctx.blender.state = "ready";
    await setAttemptProblem(ctx, attempt, {
      code: "blender_unavailable",
      message: "Blender 没能启动，请检查安装路径或重新选择。",
    });
  }
}

/**
 * 发一个新配对短码。
 *
 * 第 8 节起这条动作**同时是一次重配**：在线也能发，发码时立刻撤销旧凭据、清掉旧心跳
 * 与在途归属，并把旧排队指令作废——旧窗口随后既领不到命令也写不回，旧指令也不会
 * 在新窗口里自动重放。撤销与发码是同一次状态切换，不给人半新半旧的中间态。
 */
export async function issuePairingCode(
  ctx: ConnectorContext,
): Promise<{ code: string; expiresAt: string; rotated: boolean }> {
  const state = ctx.store.read();
  const rotated = state.pairing !== null;
  const now = ctx.hooks.now();
  const challenge = newChallenge(now);
  const { code, expiresAt } = challenge;
  await ctx.store.mutate((next) => {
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
    next.pendingPairing = challenge;
    // 上一次显式启动留下的一次性码也跟着作废：它通向的是被撤销的那套凭据。
    next.pendingLaunch = null;
  });
  clearExtensionConnection(ctx);
  return { code, expiresAt, rotated };
}

export async function pairExtension(
  ctx: ConnectorContext,
  body: Record<string, unknown>,
): Promise<object> {
  requireExtensionProtocol(body);
  const instanceId = requireUuid(body, "instanceId");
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

  const token = randomBytes(32).toString("base64url");
  const invalidCode = await ctx.store.mutate((next) => {
    const now = ctx.hooks.now();
    const launch = next.pendingLaunch;
    const pending = next.pendingPairing;
    const launchActive = launch !== null && Date.parse(launch.expiresAt) > now.getTime();
    const manualActive = pending !== null && Date.parse(pending.expiresAt) > now.getTime();
    const launchValid = launchActive && launch.code === code;
    // 在同一次串行修改里校验并兑换，防止并发猜码丢计数或重复兑换。
    if (!launchValid && !(manualActive && pending.code === code)) {
      if (!launchActive && !manualActive) {
        fail(403, "pairing_code_invalid", "配对短码已失效，请重新生成或从课堂重新启动 Blender。");
      }
      if (launchActive && ++launch.failedAttempts >= PAIRING_CODE_MAX_FAILURES) {
        next.pendingLaunch = null;
      }
      if (manualActive && ++pending.failedAttempts >= PAIRING_CODE_MAX_FAILURES) {
        next.pendingPairing = null;
      }
      if (launchActive && next.pendingLaunch === null) return "launch-limited";
      if (manualActive && next.pendingPairing === null) return "manual-limited";
      return "wrong-code";
    }

    const previous = next.pairing;
    // 两条路分开：学生手动发码是一次完整重配（旧凭据一律失效）；课堂自己拉起的
    // 窗口兑换一次性码只是接管选定，原来那扇窗口照常轮询、只作候选。
    const keepOld = launchValid && previous !== null;
    next.pairing = {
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
    next.pendingPairing = null;
    next.pendingLaunch = null;
    return null;
  }, { verify: "full" });
  if (invalidCode === "launch-limited") {
    fail(429, "rate_limited", "一次性启动码错误次数过多，已作废。请从课堂重新启动 Blender。");
  }
  if (invalidCode === "manual-limited") {
    fail(429, "rate_limited", "配对短码错误次数过多，请重新生成。");
  }
  if (invalidCode === "wrong-code") {
    fail(403, "pairing_code_invalid", "配对短码不对，请核对 Blender 面板里的六位数字。");
  }
  clearExtensionConnection(ctx);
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
export async function attachWindow(
  ctx: ConnectorContext,
  body: Record<string, unknown>,
): Promise<{ status: number; body: unknown }> {
  const request = parseAttachRequest(body);
  const now = ctx.hooks.now();
  const pairing = ctx.store.read().pairing;
  const conflict =
    pairing !== null &&
    pairing.selectionMode === "session" &&
    pairing.targetSession !== null &&
    pairing.targetSession !== request.extensionSession &&
    isExtensionOnline(ctx);

  if (conflict && !request.confirm) {
    return {
      status: 409,
      body: {
        error: {
          code: "selection_in_use" satisfies ErrorCode,
          message: "另一扇窗口正在使用课堂。确认换到本窗口后，原窗口保留，不会被关闭。",
        },
        selection: selectionView(ctx, currentAttempt(ctx, null)),
      },
    };
  }

  const token = randomBytes(32).toString("base64url");
  const hashed = tokenHash(token);
  await ctx.store.mutate((state) => {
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
  }, { verify: "full" });

  ctx.extension.sessions[request.extensionSession] = {
    lastSeenAt: iso(now),
    addonVersion: request.addonVersion,
    ...(request.hostPid ? { hostPid: request.hostPid } : {}),
    document: request.document,
  };
  ctx.extension.document = request.document;
  ctx.extension.problem = null;
  // 在途指令属于上一扇窗口：让它的租约自然过期，由 sweep 收成「执行未知」，
  // 这里先松开，免得新窗口的第一条指令被旧租约挡住。
  ctx.extension.inFlight = null;

  return {
    status: 200,
    body: {
      protocolVersion: PROTOCOL_VERSION,
      accessToken: token,
      selected: selectionView(ctx, currentAttempt(ctx, null)),
    },
  };
}
