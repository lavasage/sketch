/**
 * HTTP 外壳、同源/CORS 校验、请求体读取与会话/扩展凭据校验。
 */

import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { extname, join, normalize, resolve, sep } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import { type ErrorCode, HttpError, ProtocolError, asBody, fail } from "../protocol.ts";
import {
  COOKIE_NAME,
  MAX_BODY_BYTES,
  SESSION_REFRESH_MS,
  SESSION_TTL_MS,
  type ConnectorContext,
  iso,
  parseCookies,
  tokenHash,
} from "./types.ts";

export function sendJson(response: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": String(Buffer.byteLength(text)),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  response.end(text);
}

/** 把本机文件按下载流送出；`headers` 用于补 Content-Disposition 这类附加项。 */
export function streamFile(
  response: ServerResponse,
  filePath: string,
  size: number,
  contentType: string,
  headers: Record<string, string> = {},
): void {
  response.writeHead(200, {
    "Content-Type": contentType,
    "Content-Length": String(size),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...headers,
  });
  createReadStream(filePath).on("error", () => response.destroy()).pipe(response);
}

export function writeError(response: ServerResponse, error: unknown): void {
  if (response.headersSent) {
    response.end();
    return;
  }
  if (error instanceof ProtocolError) {
    sendJson(response, error.status, { error: error.toBody() });
    return;
  }
  if (error instanceof HttpError) {
    sendJson(response, error.status, {
      error: { code: "invalid_request" satisfies ErrorCode, message: error.message },
    });
    return;
  }
  sendJson(response, 500, {
    error: {
      code: "storage_failed" satisfies ErrorCode,
      message: error instanceof Error ? error.message : "连接器内部错误。",
    },
  });
}

/**
 * 环回、Host、来源三重校验。跨站请求在拿到会话之前就被拒，不留下任何记录。
 */
export function assertLocal(ctx: ConnectorContext, request: IncomingMessage): string {
  const remote = request.socket.remoteAddress;
  if (remote !== "127.0.0.1" && remote !== "::ffff:127.0.0.1" && remote !== "::1") {
    fail(403, "origin_forbidden", "本机接口只接受环回地址访问。");
  }
  const host = request.headers.host ?? "";
  if (host !== `127.0.0.1:${ctx.port}` && host !== `localhost:${ctx.port}`) {
    fail(403, "origin_forbidden", "请从本机课程页面操作。");
  }
  return host;
}

export function parseRemoteOrigins(value: string): string[] {
  const origins = new Set<string>();
  for (const entry of value.split(",")) {
    const origin = entry.trim();
    if (!/^https:\/\/[^/?#@*%\\\s]+$/.test(origin) || origin.endsWith(":")) continue;
    const url = URL.parse(origin);
    if (url) origins.add(url.origin);
  }
  return [...origins];
}

export function applyCorsHeaders(response: ServerResponse, origin: string, allowPrivateNetwork: boolean): void {
  response.setHeader("Access-Control-Allow-Origin", origin);
  response.setHeader("Access-Control-Allow-Credentials", "true");
  response.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  response.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  response.setHeader("Vary", "Origin, Access-Control-Request-Private-Network");
  if (allowPrivateNetwork) response.setHeader("Access-Control-Allow-Private-Network", "true");
}

/** 浏览器写请求须声明同源或白名单来源，并使用 JSON；扩展另走 bearer。 */
export function assertBrowserRequest(
  request: IncomingMessage,
  hasAllowedOrigin: boolean,
): void {
  const method = request.method ?? "GET";
  if (method === "POST") {
    if (!hasAllowedOrigin) {
      fail(403, "origin_forbidden", "请从本机课程页面操作。");
    }
    const contentType = request.headers["content-type"] ?? "";
    const length = Number(request.headers["content-length"] ?? "0");
    if (length > 0 && !contentType.toLowerCase().startsWith("application/json")) {
      fail(400, "invalid_request", "写请求必须是 application/json。");
    }
  }
}

export async function readBody(request: IncomingMessage): Promise<unknown> {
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

export function requireSessionId(ctx: ConnectorContext, request: IncomingMessage): string {
  const authorization = request.headers.authorization;
  const sessionId = authorization === undefined
    ? parseCookies(request.headers.cookie).get(COOKIE_NAME)
    : /^Bearer ([A-Za-z0-9_-]+)$/i.exec(authorization)?.[1];
  if (!sessionId) fail(401, "session_required", "请先建立本机会话。");
  const sessions = ctx.store.read().sessions;
  const session = Object.hasOwn(sessions, sessionId) ? sessions[sessionId] : undefined;
  if (!session) fail(401, "session_required", "本机会话已失效，请刷新页面。");
  if (Date.parse(session.expiresAt) <= ctx.hooks.now().getTime()) {
    fail(401, "session_required", "本机会话已过期，请刷新页面。");
  }
  return sessionId;
}

export async function touchSession(ctx: ConnectorContext, sessionId: string): Promise<void> {
  const session = ctx.store.read().sessions[sessionId];
  if (!session) return;
  const remaining = Date.parse(session.expiresAt) - ctx.hooks.now().getTime();
  if (remaining > SESSION_REFRESH_MS) return;
  const expiresAt = iso(new Date(ctx.hooks.now().getTime() + SESSION_TTL_MS));
  await ctx.store.mutate((state) => {
    const record = state.sessions[sessionId];
    if (record) record.expiresAt = expiresAt;
  });
}

export function requireExtensionToken(ctx: ConnectorContext, request: IncomingMessage): void {
  const header = request.headers.authorization ?? "";
  const match = /^Bearer (.+)$/.exec(header);
  if (!match?.[1]) fail(401, "extension_unpaired", "需要扩展配对凭据。");
  const pairing = ctx.store.read().pairing;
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
export function requireKnownInstance(ctx: ConnectorContext, value: unknown): string {
  const pairing = ctx.store.read().pairing;
  if (!pairing) fail(401, "extension_unpaired", "本机尚未配对 Blender 扩展。");
  const instanceId = typeof value === "string" ? value : "";
  if (instanceId !== pairing.instanceId && !pairing.trustedInstanceIds.includes(instanceId)) {
    fail(401, "extension_unpaired", "这个 Blender 实例不是当前配对的实例。");
  }
  return instanceId;
}

export async function readObjectBody(request: IncomingMessage): Promise<Record<string, unknown>> {
  return asBody(await readBody(request));
}

const contentTypes: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".blend": "application/octet-stream",
  ".wasm": "application/wasm",
};

function contentType(path: string): string {
  return contentTypes[extname(path).toLowerCase()] ?? "application/octet-stream";
}

export async function sendFile(
  root: string,
  filePath: string,
  response: ServerResponse,
): Promise<boolean> {
  const info = await stat(filePath).catch(() => null);
  if (info === null || !info.isFile()) return false;
  const relative = filePath.slice(root.length).replaceAll(sep, "/");
  const immutable = relative.startsWith("/assets/");
  const headers = immutable ? { "Cache-Control": "public, max-age=31536000, immutable" } : {};
  streamFile(response, filePath, info.size, contentType(filePath), headers);
  return true;
}

/**
 * 返回 true 表示已经响应。路径越出静态目录一律 404，不做目录列举。
 */
export async function serveStatic(
  root: string,
  pathname: string,
  response: ServerResponse,
): Promise<boolean> {
  const absoluteRoot = resolve(root);
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return false;
  }
  if (decoded.includes("\0")) return false;
  const candidate = resolve(join(absoluteRoot, normalize(decoded)));
  if (candidate !== absoluteRoot && !candidate.startsWith(`${absoluteRoot}${sep}`)) return false;

  if (await sendFile(absoluteRoot, candidate, response)) return true;
  if (extname(decoded) !== "") return false;
  return sendFile(absoluteRoot, join(absoluteRoot, "index.html"), response);
}
