/**
 * 课程静态资源。
 *
 * 连接器同时提供课程网页和本机接口，学生断网时一次打开 http://127.0.0.1:<port>/blender
 * 就能进课，不需要另起 Vite。`/blender` 这类无扩展名路径回落 index.html。
 */

import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { extname, join, normalize, resolve, sep } from "node:path";
import type { ServerResponse } from "node:http";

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

async function sendFile(
  root: string,
  filePath: string,
  response: ServerResponse,
): Promise<boolean> {
  const info = await stat(filePath).catch(() => null);
  if (info === null || !info.isFile()) return false;
  const relative = filePath.slice(root.length).replaceAll(sep, "/");
  const immutable = relative.startsWith("/assets/");
  response.writeHead(200, {
    "Content-Type": contentType(filePath),
    "Content-Length": String(info.size),
    "Cache-Control": immutable ? "public, max-age=31536000, immutable" : "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  createReadStream(filePath).pipe(response);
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
