/**
 * 连接器启动入口。
 *
 * 学生端只需双击一个入口（P0-26 打包），这里负责解析本机路径与端口，
 * 端口被占、状态目录被另一个连接器占用时直接报出可执行的恢复提示。
 */

import { join } from "node:path";
import process from "node:process";
import { Connector } from "./connector.ts";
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
    ? join(localAppData, "Sketch", "BlenderClassroom")
    : join(process.cwd(), ".sketch-blender-classroom");
}

function readOptions(): LaunchOptions {
  const portValue = argument("port") ?? process.env["SKETCH_LOCAL_PORT"] ?? String(defaultPort);
  const port = Number(portValue);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`端口无效：${portValue}`);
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
  };
}

async function main(): Promise<void> {
  const options = readOptions();
  const connector = await Connector.open({
    dataDir: options.dataDir,
    webRoot: options.webRoot,
    templatesDir: options.templatesDir,
    ...(options.blenderPath ? { blenderPath: options.blenderPath } : {}),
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
  console.log(`Sketch 本机课堂已启动：${connector.address}/blender`);
  console.log(`本机接口：${connector.address}/local-blender/v1`);
  console.log(`状态目录：${options.dataDir}`);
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
