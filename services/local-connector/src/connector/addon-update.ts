import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { extensionInstallFailure, installBlenderExtension, installedExtensionVersion } from "../blender.ts";
import { compareVersions, isSemanticVersion } from "../protocol.ts";
import type { ConnectorContext } from "./types.ts";

const manifestName = "sketch_classroom-update.json";
const archiveName = "sketch_classroom.zip";

export function updatesDirectory(ctx: ConnectorContext): string {
  if (ctx.options.updatesDir) return ctx.options.updatesDir;
  const preferred = join(ctx.options.webRoot, "downloads");
  if (existsSync(join(preferred, manifestName))) return preferred;
  const sibling = join(dirname(ctx.options.webRoot), "downloads");
  return existsSync(join(sibling, manifestName)) ? sibling : preferred;
}

export async function ensureBlenderExtension(executable: string, directory: string): Promise<void> {
  const readManifest = async () => {
    try {
      return JSON.parse(await readFile(join(directory, manifestName), "utf8"));
    } catch {
      throw new Error("无法读取随包插件更新清单，请重新下载课堂包后重试。");
    }
  };
  const declaration = await readManifest() as {
    version?: unknown; sha256?: unknown;
  } | null;
  if (!isSemanticVersion(declaration?.version) ||
    typeof declaration.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(declaration.sha256)) {
    throw new Error("随包插件更新清单无效。");
  }
  const installedVersion = () => installedExtensionVersion().catch(() => { throw new Error(extensionInstallFailure); });
  const installed = await installedVersion();
  if (installed && compareVersions(installed, declaration.version) >= 0) return;
  const zip = join(directory, archiveName);
  const payload = await readFile(zip).catch(() => { throw new Error("无法读取随包插件，请重新下载课堂包后重试。"); });
  if (createHash("sha256").update(payload).digest("hex") !== declaration.sha256) {
    throw new Error("随包插件 ZIP 的 SHA-256 与更新清单不一致。");
  }
  await installBlenderExtension(executable, zip);
  const after = await installedVersion();
  if (!after || compareVersions(after, declaration.version) < 0) throw new Error(extensionInstallFailure);
}

export async function syncExtension(ctx: ConnectorContext, executable: string): Promise<string | null> {
  const directory = updatesDirectory(ctx);
  if (!existsSync(join(directory, manifestName)) || !existsSync(join(directory, archiveName))) return null;
  if (ctx.blender.extensionSync) return ctx.blender.extensionSync;
  ctx.blender.extensionSync = (async () => {
    try {
      await ctx.hooks.ensureExtension(executable, directory);
      return null;
    } catch (error) {
      const message = `课堂插件自动安装失败：${error instanceof Error ? error.message : String(error)}`;
      console.warn(message);
      return message;
    }
  })();
  try {
    return await ctx.blender.extensionSync;
  } finally {
    delete ctx.blender.extensionSync;
  }
}
