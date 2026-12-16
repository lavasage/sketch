/**
 * 开发/演示服务器自带本机连接器（设 `SKETCH_CONNECTOR_EMBED=1` 时）。
 *
 * 演示环境只认一个地址：<http://127.0.0.1:5188/blender>。连接器不单起进程、
 * 不另占端口，而是以中间件形式挂在 Vite 进程里——页面与 `/local-blender/v1`
 * 同源，既不用反代改写 Host/Origin，也不存在「两个端口谁先起」的顺序问题。
 *
 * 不设这个变量时退回反代：把 `/local-blender` 反代到 `SKETCH_CONNECTOR_ORIGIN`
 * （默认 47821，见 Workspace/Coordination/Sketch/TEAM.md 端口表）。这条路要求连接器另占端口，用 `--port`
 * 换一个再指过来，用于连接器在别的终端里单独跑的场景。
 *
 * 连接器对浏览器请求做三重校验：环回地址、Host 必须是它自己、POST 的 Origin
 * 必须与 Host 同源。挂载模式下 Host 就是网页自己的地址，所以还要用
 * `adoptPort()` 把宿主端口告诉它，否则一律 403。
 */

import { existsSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import type { Plugin, ProxyOptions, ViteDevServer } from "vite";
import { Connector } from "../../services/local-connector/src/connector.ts";

const DEFAULT_CONNECTOR_ORIGIN = "http://127.0.0.1:47821";

/** 演示机上的免安装 Blender。换机器时用 `BLENDER_EXE` 覆盖。 */
const DEMO_BLENDER =
  "E:\\Sage\\Environment\\Sketch\\Blender\\blender-4.5.16-windows-x64\\blender.exe";

function blenderPath(): string | undefined {
  const fromEnv = process.env["BLENDER_EXE"];
  if (fromEnv) return fromEnv;
  return existsSync(DEMO_BLENDER) ? DEMO_BLENDER : undefined;
}

function dataDir(): string {
  const fromEnv = process.env["SKETCH_LOCAL_DATA_DIR"];
  if (fromEnv) return fromEnv;
  const localAppData = process.env["LOCALAPPDATA"];
  return localAppData
    ? join(localAppData, "Sketch", "BlenderClassroom")
    : join(process.cwd(), ".sketch-blender-classroom");
}

function proxyOptions(target: string): ProxyOptions {
  return {
    target,
    changeOrigin: true,
    ws: false,
    configure: (proxy) => {
      proxy.on("proxyReq", (request) => {
        // 连接器只认自己的来源；浏览器发来的是页面自己的 Origin。
        request.setHeader("origin", target);
      });
    },
  };
}

/** 把连接器挂到开发服务器上；失败时返回错误而不是让整个 dev server 起不来。 */
async function mountConnector(server: ViteDevServer): Promise<Connector> {
  const publicDir = join(server.config.root, "public");
  const connector = await Connector.open({
    dataDir: dataDir(),
    webRoot: publicDir,
    templatesDir: join(publicDir, "blender-lessons"),
    ...(blenderPath() === undefined ? {} : { blenderPath: blenderPath() as string }),
  });
  // 中间件模式下连接器自己不 listen，但同源校验要靠端口算 Host。
  connector.adoptPort(server.config.server.port ?? 5188);
  return connector;
}

export function localBlender(): Plugin {
  const embed = process.env["SKETCH_CONNECTOR_EMBED"] === "1";

  if (!embed) {
    const target = process.env["SKETCH_CONNECTOR_ORIGIN"] ?? DEFAULT_CONNECTOR_ORIGIN;
    return {
      name: "sketch-local-blender",
      config() {
        return {
          server: { proxy: { "/local-blender": proxyOptions(target) } },
          preview: { proxy: { "/local-blender": proxyOptions(target) } },
        };
      },
    };
  }

  return {
    name: "sketch-local-blender-embedded",
    configureServer(server) {
      let mounted: Connector | null = null;
      const ready = mountConnector(server)
        .then((connector) => {
          mounted = connector;
          console.log(`[sketch] 本机连接器已并入开发服务器：${connector.address}/blender`);
          return connector;
        })
        .catch((error: unknown) => {
          console.error(`[sketch] 本机连接器启动失败：${(error as Error).message}`);
          return null;
        });

      // 直接 use 会排在 Vite 内置中间件之前，`/local-blender/v1/*` 才不会被
      // HTML 兜底或静态服务截走。不能带挂载前缀：连接器自己按全路径分发。
      server.middlewares.use((request, response, next) => {
        const url = request.url ?? "";
        if (!url.startsWith("/local-blender")) {
          next();
          return;
        }
        void ready.then((connector) => {
          if (!connector) {
            response.statusCode = 503;
            response.setHeader("Content-Type", "application/json; charset=utf-8");
            response.end(
              JSON.stringify({
                error: {
                  code: "connector_unavailable",
                  message: "本机连接器没能启动，具体原因看启动终端。",
                },
              }),
            );
            return;
          }
          connector.handler()(request, response);
        });
      });

      server.httpServer?.once("close", () => {
        void mounted?.close().catch(() => undefined);
      });
    },
  };
}
