import { execFile, spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { copyFile, link, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { expectStatus, HttpClient, verificationPort } from "./connector.test-helpers.ts";

const run = promisify(execFile);
const repo = join(import.meta.dirname, "..", "..", "..");
const packageBuild = "ab".repeat(32);
const api = "/local-blender/v1";
const port = verificationPort || 47851;
const base = `http://127.0.0.1:${port}`;
const powershell = join(
  process.env["SystemRoot"] ?? "C:\\Windows",
  "System32",
  "WindowsPowerShell",
  "v1.0",
  "powershell.exe",
);
const psArgs = ["-NoProfile", "-ExecutionPolicy", "Bypass"];
let root: string;
let service: ChildProcess | undefined;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "sketch-launcher-"));
});

afterEach(async () => {
  if (service && service.exitCode === null && service.signalCode === null) {
    const exited = once(service, "exit");
    service.kill();
    await exited;
  }
  service = undefined;
  await rm(root, { recursive: true, force: true });
});

function isolatedEnv(): NodeJS.ProcessEnv {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) =>
        !/^(SKETCH_|BLENDER_EXE$|LOCALAPPDATA$|NODE_OPTIONS$|(?:HTTPS?|ALL|NO)_PROXY$)/i.test(name),
    ),
  );
  return {
    ...env,
    LOCALAPPDATA: join(root, "appdata"),
    ProgramW6432: join(root, "programs"),
    SKETCH_REGISTRY_DIR: join(root, "registry"),
    SKETCH_PROFILE: "req032-test",
  };
}

async function startConnector(
  options: { dataDir?: string; originList?: string; args?: string[] } = {},
): Promise<void> {
  const env = isolatedEnv();
  if (options.dataDir) env["SKETCH_LOCAL_DATA_DIR"] = options.dataDir;
  if (options.originList) env["SKETCH_ALLOWED_ORIGINS"] = options.originList;
  service = spawn(
    process.execPath,
    [
      join(import.meta.dirname, "main.ts"),
      "--port",
      String(port),
      "--package-build",
      packageBuild,
      "--web",
      join(root, "web"),
      "--templates",
      join(root, "templates"),
      "--blender",
      join(root, "fixture-blender.exe"),
      ...(options.args ?? []),
    ],
    { cwd: root, env, windowsHide: true },
  );
  await new Promise<void>((resolve, reject) => {
    let output = "";
    let errors = "";
    const deadline = setTimeout(
      () => reject(new Error(`Connector startup timed out: ${errors}`)),
      8000,
    );
    service?.stdout?.on("data", (chunk: Buffer) => {
      output += chunk.toString();
      if (output.includes(`${base}/blender`)) {
        clearTimeout(deadline);
        resolve();
      }
    });
    service?.stderr?.on("data", (chunk: Buffer) => {
      errors += chunk.toString();
    });
    service?.once("error", (error) => {
      clearTimeout(deadline);
      reject(error);
    });
    service?.once("exit", () => {
      clearTimeout(deadline);
      reject(new Error(`Connector exited: ${errors}`));
    });
  });
}

async function launcherFixture(): Promise<string> {
  const tools = join(root, "tools");
  await mkdir(tools);
  await copyFile(join(repo, "tools", "launcher-probe.ps1"), join(tools, "probe-classroom.ps1"));
  const launcher = join(tools, "launch.ps1");
  const script = await readFile(join(repo, "tools", "distribution", "launch.ps1"), "utf8");
  await writeFile(launcher, "\uFEFF" + script.replace(/^\uFEFF/, ""));
  await writeFile(join(root, "产物清单.json"), JSON.stringify({ packageBuild }));
  return launcher;
}

async function runLauncher(
  launcher: string,
  dataDir: string,
  withDuplicates = false,
): Promise<string> {
  const cmd =
    "[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); & $env:SKETCH_TEST_LAUNCHER -Port $env:SKETCH_TEST_PORT";
  const args = withDuplicates
    ? ["-File", join(repo, "tools", "test-launcher-environment.ps1")]
    : ["-Command", cmd];
  const env = {
    ...isolatedEnv(),
    SKETCH_TEST_LAUNCHER: launcher,
    SKETCH_TEST_PORT: String(port),
    SKETCH_LOCAL_DATA_DIR: dataDir,
    HTTP_PROXY: "fixture-uppercase",
    SketchFixtureUnique: "untouched",
  };
  // The fixture either rejects reuse or runs a stub that terminates before serving a page.
  try {
    await run(powershell, [...psArgs, ...args], {
      cwd: root,
      env,
      windowsHide: true,
      timeout: 18000,
    });
  } catch (error) {
    expect(error).toMatchObject({ code: 1, stderr: "" });
    return (error as { stdout: string }).stdout;
  }
  throw new Error("Fixture launcher was expected to exit with a diagnostic");
}

it("直接运行连接器时使用课堂数据默认目录", async () => {
  await startConnector();
  const local = await expectStatus(new HttpClient(base).bootstrap(), 200);
  expect(local.body["dataDir"]).toBe(join(root, "appdata", "Sketch", "课堂数据"));
  expect(await readdir(join(root, "appdata", "Sketch"))).toEqual(["课堂数据"]);
}, 12000);

it("仅允许环境变量中精确的 HTTPS 源，且远程不会收到本机目录或 PNA 许可", async () => {
  const origin = "https://course.sheencity.com:8443";
  const expectedDir = join(root, "课程数据");
  await startConnector({
    dataDir: `.${sep}课程数据${sep}`,
    originList: `${origin}, https://course.sheencity.cn:443, https://*.sheencity.com, http://course.sheencity.com, https://paths.example/foo`,
  });
  const client = new HttpClient(base);
  expect((await client.bootstrap()).body["dataDir"]).toBe(expectedDir);
  const status = `${api}/status`;
  const headers = { origin, "access-control-request-private-network": "true" };
  const preflight = await expectStatus(client.call("OPTIONS", status, undefined, headers), 204);
  expect(preflight.headers.get("access-control-allow-origin")).toBe(origin);
  expect(preflight.headers.has("access-control-allow-private-network")).toBe(false);
  const remote = await expectStatus(client.call("POST", `${api}/browser/session`, {}, headers), 200);
  expect(remote.headers.get("set-cookie")).toContain("SameSite=None; Secure");
  expect(remote.body).not.toHaveProperty("dataDir");
  await expectStatus(client.call("GET", status, undefined, headers), 200);
  await expectStatus(client.call("OPTIONS", status, undefined, { origin: "https://course.sheencity.cn" }), 204);
  const deniedOrigins = [
    "https://course.sheencity.com", "https://evil.sheencity.com",
    "https://*.sheencity.com", "http://course.sheencity.com", "https://paths.example",
  ];
  for (const origin of deniedOrigins) {
    const denied = await expectStatus(client.call("OPTIONS", status, undefined, { origin }), 403);
    for (const header of ["access-control-allow-origin", "access-control-allow-private-network"]) {
      expect(denied.headers.has(header), origin).toBe(false);
    }
  }
}, 12000);

it("CLI HTTPS origins take precedence over the environment and can opt into PNA", async () => {
  const origin = "https://cli.example";
  await startConnector({
    originList: "https://env.example",
    args: ["--allowed-origins", origin, "--allow-private-network"],
  });
  const browser = new HttpClient(base);
  const pna = { "access-control-request-private-network": "true" };
  const allowed = await expectStatus(browser.call("OPTIONS", api + "/status", undefined, { origin, ...pna }), 204);
  expect(allowed.headers.get("access-control-allow-private-network")).toBe("true");
  const denied = await expectStatus(browser.call("OPTIONS", api + "/status", undefined, {
    origin: "https://env.example", ...pna,
  }), 403);
  expect(denied.headers.get("access-control-allow-private-network")).toBeNull();
}, 12000);

describe.skipIf(process.platform !== "win32")("Windows 课堂启动器", () => {
  it.each([false, true])(
    "Start-Process 保留标准环境值并可启动（重复键=%s）",
    async (withDuplicates) => {
      const launcher = await launcherFixture();
      await mkdir(join(root, "runtime"));
      await mkdir(join(root, "app", "connector"), { recursive: true });
      const node = join(root, "runtime", "node.exe");
      await link(process.execPath, node).catch(() => copyFile(process.execPath, node));
      await writeFile(
        join(root, "app", "connector", "main.ts"),
        `console.log(JSON.stringify({
          proxy: process.env.HTTP_PROXY,
          mixed: process.env.SKETCH_FIXTURE_MIXED ?? null,
          unique: process.env.SketchFixtureUnique,
          fixtureKeys: Object.keys(process.env).filter((key) => key.toUpperCase() === "SKETCH_FIXTURE_MIXED"),
          emptyKeys: Object.keys(process.env).filter((key) => key.toUpperCase() === "SKETCH_FIXTURE_EMPTY"),
        }));`,
      );

      const dataDir = join(root, "课堂数据");
      const output = await runLauncher(launcher, dataDir, withDuplicates);
      if (withDuplicates) expect(output).toContain("Raw duplicate keys confirmed");
      expect(output).toContain("服务提前退出");
      expect(output).toContain("请把本目录完整路径与本窗口截图发给老师。");
      const logDir = join(dataDir, "logs");
      const log = (await readdir(logDir)).find((entry) => entry.endsWith(".log")) ?? "missing.log";
      const inherited = JSON.parse((await readFile(join(logDir, log), "utf8")).trim());
      expect(inherited).toMatchObject({ proxy: "fixture-uppercase", unique: "untouched" });
      if (withDuplicates) {
        expect(["first", "second"]).toContain(inherited.mixed);
        expect(inherited.fixtureKeys).toEqual(["SKETCH_FIXTURE_MIXED"]);
        expect(inherited.emptyKeys).toEqual(["SKETCH_FIXTURE_EMPTY"]);
      } else {
        expect(inherited.mixed).toBeNull();
      }
    },
    21000,
  );

  it("构建和数据目录一致时允许复用，目录不同时启动器给出中文提示", async () => {
    const launcher = await launcherFixture();
    const directory = join(root, "Running-课堂");
    await startConnector({ dataDir: directory });
    const probe = join(root, "tools", "probe-classroom.ps1");
    const sameDir = await run(
      powershell,
      [
        ...psArgs,
        "-File",
        probe,
        "-Port",
        String(port),
        "-PackageBuild",
        packageBuild,
        "-DataDir",
        `${directory.toUpperCase()}/`,
      ],
      { windowsHide: true, timeout: 8000 },
    );
    expect(sameDir.stdout.trim()).toBe("classroom-ok");

    const output = await runLauncher(launcher, join(root, "另一份课堂"));
    expect(output).toContain(
      `端口 ${port} 正运行另一份课堂（数据目录不同）。请关闭原课堂服务窗口，或使用 -Port 指定新端口。`,
    );
  }, 23000);
});
