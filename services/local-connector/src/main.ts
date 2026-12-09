/**
 * 连接器启动入口。
 *
 * 学生端只需双击一个入口（P0-26 打包），这里负责解析本机路径与端口，
 * 端口被占、状态目录被另一个连接器占用时直接报出可执行的恢复提示。
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { windowsBlenderCandidates } from "./blender.ts";
import { Connector } from "./connector.ts";
import { parseRemoteOrigins } from "./connector/http.ts";
import { BROWSER_COMMAND_TYPES } from "./protocol.ts";

// 端口口径见 TEAM.md：连接器演示实例 47821，网页演示 5188 由 Dev-Web 负责。
// 显式 `--port` 或 `SKETCH_LOCAL_PORT` 仍优先，验证实例用 47830–47839。
const defaultPort = 47821;
const repoRoot = join(import.meta.dirname, "..", "..", "..");

interface LaunchOptions {
  port: number;
  dataDir: string;
  webRoot: string;
  templatesDir: string;
  blenderPath: string | null;
  /** 本机登记的 profile：学生是 `student`，开发与 QA 必须另起名字（第 9.1 节）。 */
  profile: string;
  registryDir: string;
  updatesDir: string | null;
  packageBuild: string | null;
  allowedOrigins: string[];
  allowPrivateNetwork: boolean;
}

function argument(name: string): string | null {
  const index = process.argv.indexOf(`--${name}`);
  if (index < 0) return null;
  const value = process.argv[index + 1];
  return value && !value.startsWith("--") ? value : null;
}

function defaultDataDir(): string {
  const localAppData = process.env["LOCALAPPDATA"];
  return localAppData
    ? join(localAppData, "Sketch", "课堂数据")
    : join(process.cwd(), ".sketch-blender-classroom");
}

/**
 * 登记目录默认 `%LOCALAPPDATA%\Sketch`：学生双击入口就是这个位置，
 * 插件读同一份文件找课堂地址。自动化与隔离试产用 `--registry` 指到自己的目录，
 * 再加非 student profile，两样都做到才不会在学生入口上留下预配对。
 */
function defaultRegistryDir(): string {
  const localAppData = process.env["LOCALAPPDATA"];
  return localAppData ? join(localAppData, "Sketch") : join(process.cwd(), ".sketch");
}

function packageConfig(): { allowedOrigins?: string[]; allowPrivateNetwork?: boolean } {
  const load = (path: string): unknown => {
    try {
      return JSON.parse(readFileSync(path, "utf8")) as unknown;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      return undefined;
    }
  };
  const companion = load(join(import.meta.dirname, "companion-config.json")) as {
    allowedOrigins?: unknown; allowPrivateNetwork?: unknown;
  } | null | undefined;
  const origins = load(join(import.meta.dirname, "..", "..", "allowed-origins.json")) as {
    allowedOrigins?: unknown;
  } | unknown[] | null | undefined;
  const allowedOrigins = companion?.allowedOrigins ?? (Array.isArray(origins) ? origins : origins?.allowedOrigins);
  return {
    allowedOrigins: Array.isArray(allowedOrigins)
      ? allowedOrigins.filter((origin): origin is string => typeof origin === "string")
      : [],
    allowPrivateNetwork: companion?.allowPrivateNetwork === true,
  };
}

function readOptions(): LaunchOptions {
  const config = packageConfig();
  const portValue = argument("port") ?? process.env["SKETCH_LOCAL_PORT"] ?? String(defaultPort);
  const port = Number(portValue);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`端口无效：${portValue}`);
  }
  const profile = (argument("profile") ?? process.env["SKETCH_PROFILE"] ?? "student").trim();
  if (!/^[a-z0-9][a-z0-9-]{0,31}$/.test(profile)) {
    throw new Error(`profile 只能用小写字母、数字与连字符：${profile}`);
  }
  const packageBuild = argument("package-build");
  if (packageBuild !== null && !/^[a-f0-9]{64}$/.test(packageBuild)) {
    throw new Error("离线课堂包构建标识无效。");
  }
  return {
    port,
    dataDir: argument("data-dir") ?? process.env["SKETCH_LOCAL_DATA_DIR"] ?? defaultDataDir(),
    webRoot:
      argument("web") ?? process.env["SKETCH_WEB_DIST"] ?? join(repoRoot, "apps", "web", "dist"),
    templatesDir:
      argument("templates") ??
      process.env["SKETCH_TEMPLATES_DIR"] ??
      join(repoRoot, "apps", "web", "public", "blender-lessons"),
    blenderPath: argument("blender") ?? process.env["BLENDER_EXE"] ?? null,
    profile,
    registryDir: argument("registry") ?? process.env["SKETCH_REGISTRY_DIR"] ?? defaultRegistryDir(),
    updatesDir: argument("updates") ?? process.env["SKETCH_UPDATES_DIR"] ?? null,
    packageBuild,
    allowedOrigins: parseRemoteOrigins(
      argument("allowed-origins") ?? process.env["SKETCH_ALLOWED_ORIGINS"] ??
        config.allowedOrigins?.join(",") ?? "",
    ),
    allowPrivateNetwork: process.argv.includes("--allow-private-network") ||
      (process.env["SKETCH_ALLOW_PNA"] === undefined
        ? config.allowPrivateNetwork === true : process.env["SKETCH_ALLOW_PNA"] === "1"),
  };
}

async function main(): Promise<void> {
  const options = readOptions();
  const connector = await Connector.open({
    dataDir: options.dataDir,
    webRoot: options.webRoot,
    templatesDir: options.templatesDir,
    ...(options.blenderPath ? { blenderPath: options.blenderPath } : {}),
    blenderCandidates: () => windowsBlenderCandidates(repoRoot, join(import.meta.dirname, "..", "..")),
    allowPrivateNetwork: options.allowPrivateNetwork,
    profile: options.profile,
    registryDir: options.registryDir,
    ...(options.updatesDir === null ? {} : { updatesDir: options.updatesDir }),
    ...(options.packageBuild === null ? {} : { packageBuild: options.packageBuild }),
    ...(options.allowedOrigins.length > 0 ? { allowedOrigins: options.allowedOrigins } : {}),
  });
  try {
    await connector.listen(options.port);
  } catch (error) {
    await connector.close();
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "EADDRINUSE") {
      throw new Error(
        `端口 ${options.port} 已被占用。课堂可能已经开着，或者另一个程序占用了这个端口；可以用 --port 换一个。`,
      );
    }
    throw error;
  }
  console.log(`3D 光影画室已启动：${connector.address}/blender`);
  console.log(`本机接口：${connector.address}/local-blender/v1`);
  console.log(`状态目录：${options.dataDir}`);
  console.log(
    `本机登记：${join(options.registryDir, options.profile === "student" ? "classroom.json" : `classroom-${options.profile}.json`)}（profile ${options.profile}）`,
  );
  // 网页按指令名排活；这一行写出来，装到旧连接器时能立刻看出少了「拍一张」。
  console.log(`支持指令：${BROWSER_COMMAND_TYPES.join("、")}`);

  const shutdown = () => {
    void connector.close().then(() => process.exit(0));
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

await main().catch((error: unknown) => {
  console.error(`连接器未能启动：${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
