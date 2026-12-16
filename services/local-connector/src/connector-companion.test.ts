import { execFile, execFileSync, spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { copyFile, mkdir, mkdtemp, open, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { installBlenderExtension } from "./blender.ts";
import { cleanups, expectStatus, harness, HttpClient, pairTestWindow, pollExtension } from "./connector.test-helpers.ts";
import { readRemoteConfig } from "./connector/launch-config.ts";
import { CLASSROOM_ADDON_VERSION } from "./protocol.ts";

vi.mock("node:child_process", async (importOriginal) => {
  const original = await importOriginal<typeof import("node:child_process")>();
  return { ...original, execFile: vi.fn(original.execFile) };
});

const origin = "https://course.example:8443";
const api = "/local-blender/v1";
const zip = Buffer.from("fixture: addon ZIP");
const update = {
  version: CLASSROOM_ADDON_VERSION,
  sha256: createHash("sha256").update(zip).digest("hex"),
  zip,
};

// These cases invoke the distribution builders. Keep ordinary source tests package-free.
const distribution = process.platform === "win32" && process.env.SKETCH_DISTRIBUTION_TESTS === "1";
it.skipIf(!distribution)("packages portable Blender and repairs an empty installation before launch", async () => {
  const root = await mkdtemp(join(tmpdir(), "sketch-portable-blender-"));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  const repo = resolve(import.meta.dirname, "../../..");
  const blender = join(root, "portable source");
  const blenderVersion = "4.5.99";
  const web = join(root, "web");
  const out = join(root, "deployment");
  const powershell = ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass"];
  function run(file: string, args: string[], env = process.env, cwd = root) {
    return execFileSync(file, args, { cwd, env, encoding: "utf8", windowsHide: true, timeout: 120_000,
      stdio: ["ignore", "pipe", "pipe"] });
  }
  await mkdir(blender);
  await mkdir(web);
  await writeFile(join(web, "index.html"), "<title>Sketch fixture</title>");
  run("powershell.exe", [...powershell, "-Command", [
    "$ErrorActionPreference = 'Stop'",
    "$code = @'\npublic class Blender { public static int Main(string[] args) {",
    'if (args.Length != 1 || args[0] != "--version") return 1;',
    `System.Console.WriteLine("Blender " + (System.Environment.GetEnvironmentVariable("SKETCH_TEST_BLENDER_VERSION") ?? "${blenderVersion}"));`,
    "return 0; } }\n'@",
    'Add-Type -TypeDefinition $code -OutputAssembly (Join-Path $PWD "blender.exe") -OutputType ConsoleApplication',
  ].join("\n")], process.env, blender);
  // This is deliberately not a valid .blend and contains a build-machine path.
  await writeFile(join(blender, "upstream.blend"), repo);

  const companionTool = join(repo, "tools/package-companion.mjs");
  expect(() => run(process.execPath, [companionTool, "--blender-dir", blender, "--out", join(blender, "output")]))
    .toThrow(/不能与 --blender-dir 重叠/);
  expect(() => run(process.execPath, [companionTool, "--blender-dir", blender, "--out", join(root, "invalid")],
    { ...process.env, SKETCH_TEST_BLENDER_VERSION: "4.4.0" })).toThrow(/必须是 Blender 4\.5\.x/);

  const webTool = join(repo, "tools/package-web-platform.mjs");
  run(process.execPath, [webTool, "--web", web, "--origins", origin,
    "--blender-dir", blender, "--out", out, "--zip"]);
  const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
  expect(await readFile(out + ".zip.sha256", "utf8"))
    .toBe(sha256(await readFile(out + ".zip")) + "  deployment.zip\n");
  const unpacked = join(root, "unpacked");
  await mkdir(unpacked);
  run("tar.exe", ["-xf", out + ".zip", "-C", unpacked]);
  expect(await readFile(join(unpacked, "index.html"), "utf8")).toBe("<title>Sketch fixture</title>");
  const archive = join(unpacked, "downloads", "sketch-companion-win64.zip");
  const companionHash = sha256(await readFile(archive));
  expect(await readFile(archive + ".sha256", "utf8"))
    .toBe(companionHash + "  sketch-companion-win64.zip\n");
  const readme = await readFile(join(out, "README.md"), "utf8");
  expect(await readFile(join(unpacked, "README.md"), "utf8")).toBe(readme);
  expect(readme).toContain(`HTTPS 允许来源 \`${origin}\``);
  expect(readme).toContain(`助手包 SHA-256 \`${companionHash}\``);
  expect(readme).toContain(`内置便携版 Blender ${blenderVersion}`);
  expect(readme).toContain("`allowPrivateNetwork: true`");

  const reused = join(root, "prebuilt-deployment");
  run(process.execPath, [webTool, "--web", web, "--companion", archive, "--out", reused]);
  expect(await readFile(join(reused, "README.md"), "utf8")).toBe(readme);
  const extracted = join(root, "assistant");
  await mkdir(extracted);
  run("tar.exe", ["-xf", archive, "-C", extracted]);
  const [name] = await readdir(extracted);
  const packaged = join(extracted, name!);
  const manifest = JSON.parse(await readFile(join(packaged, "产物清单.json"), "utf8"));
  const executable = await readFile(join(blender, "blender.exe"));
  expect(manifest.bundledBlender).toEqual({
    version: blenderVersion, executable: "blender/blender.exe", sha256: sha256(executable), fileCount: 2,
  });
  expect(manifest.files).toContainEqual(expect.objectContaining({ file: "runtime/node.exe" }));
  expect(manifest.files).not.toContainEqual(expect.objectContaining({ file: expect.stringMatching(/^blender\//) }));
  const config = JSON.parse(await readFile(join(packaged, "app/connector/companion-config.json"), "utf8"));
  expect(config.allowedOrigins).toEqual([origin]);

  const installRoot = join(root, "Companion");
  await mkdir(join(installRoot, "blender"), { recursive: true });
  const tools = join(packaged, "tools");
  // Observe the real installer's handoff without starting a connector or touching HKCU.
  await writeFile(join(tools, "launch-companion.ps1"), [
    'if (!(Test-Path -LiteralPath (Join-Path $env:SKETCH_COMPANION_HOME "blender/blender.exe") -PathType Leaf)) {',
    '    throw "Blender was not ready at launch"',
    "}",
    'Write-Output "launch fixture ready"',
  ].join("\r\n"));
  const args = [...powershell, "-File", join(tools, "install-companion.ps1")];
  const env = { ...process.env, SKETCH_COMPANION_HOME: installRoot + "\\", SKETCH_COMPANION_SKIP_PROTOCOL: "1" };
  expect(run("powershell.exe", args, env)).toContain("launch fixture ready");
  expect(await readFile(join(installRoot, "blender", "blender.exe"))).toEqual(executable);
  expect(await readFile(join(installRoot, "blender", "upstream.blend"), "utf8")).toBe(repo);
  expect((await readdir(installRoot)).sort()).toEqual(["blender", "versions"]);
  await writeFile(join(installRoot, "blender", "local.txt"), "keep");
  expect(run("powershell.exe", args, env)).toContain("launch fixture ready");
  expect(await readFile(join(installRoot, "blender", "local.txt"), "utf8")).toBe("keep");
}, 120_000);

describe.skipIf(!distribution)("online companion distribution", () => {
  const repo = resolve(import.meta.dirname, "../../..");
  const powershell = ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass"];
  const port = 47858;
  const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
  let root: string;
  let fixture: string;
  let deployment: string;
  let packaged: string;
  let blenderZip: Buffer;

  function run(file: string, args: string[], cwd = root) {
    return execFileSync(file, args, { cwd, windowsHide: true, encoding: "utf8", timeout: 120_000 });
  }

  beforeAll(async () => {
    // Windows TEMP may be an 8.3 alias. Get-Process reports the expanded executable path.
    root = await realpath(await mkdtemp(join(tmpdir(), "sketch-online-blender-")));
    fixture = join(root, "blender-4.5.17-windows-x64");
    const web = join(root, "web");
    const out = join(root, "deployment");
    await mkdir(fixture);
    await mkdir(web);
    await writeFile(join(web, "index.html"), "<title>Sketch fixture</title>");
    run("powershell.exe", [...powershell, "-Command", [
      "$ErrorActionPreference = 'Stop'",
      "$code = @'\nusing System; using System.IO;",
      "public class Blender { public static int Main(string[] args) {",
      'if (args.Length == 1 && args[0] == "--version") { Console.WriteLine("Blender 4.5.17"); return 0; }',
      'if (args.Length != 9 || args[4] != "install-file" || !File.Exists(args[8])) return 1;',
      'File.WriteAllText(Environment.GetEnvironmentVariable("SKETCH_TEST_ADDON_INSTALL"), args[8]);',
      'string extension = Path.Combine(Environment.GetEnvironmentVariable("BLENDER_USER_EXTENSIONS"), "user_default", "sketch_classroom");',
      "Directory.CreateDirectory(extension);",
      `File.WriteAllText(Path.Combine(extension, "blender_manifest.toml"), "version = \\"${CLASSROOM_ADDON_VERSION}\\"");`,
      "return 0; } }\n'@",
      'Add-Type -TypeDefinition $code -OutputAssembly (Join-Path $PWD "blender.exe") -OutputType ConsoleApplication',
    ].join("\n")], fixture);
    await writeFile(join(fixture, "fixture.txt"), "portable Blender fixture");
    run("tar.exe", ["-a", "-cf", "blender.zip", "blender-4.5.17-windows-x64"]);
    blenderZip = await readFile(join(root, "blender.zip"));
    run(process.execPath, [join(repo, "tools/package-web-platform.mjs"), "--web", web,
      "--origins", origin, "--out", out, "--zip"]);

    deployment = join(root, "deployment extracted");
    await mkdir(deployment);
    run("tar.exe", ["-xf", out + ".zip", "-C", deployment]);
    const extracted = join(root, "assistant extracted");
    await mkdir(extracted);
    run("tar.exe", ["-xf", join(deployment, "downloads", "sketch-companion-win64.zip"), "-C", extracted]);
    const [name] = await readdir(extracted);
    packaged = join(extracted, name!);
  }, 120_000);

  afterAll(async () => {
    if (root) await rm(root, { recursive: true, force: true });
  });

  it("pins the official download and includes its configuration in the default companion build", async () => {
    const manifest = JSON.parse(await readFile(join(packaged, "产物清单.json"), "utf8"));
    expect(manifest.addonVersion).toBe(CLASSROOM_ADDON_VERSION);
    expect(manifest.bundledBlender).toBeUndefined();
    expect(await readdir(packaged)).not.toContain("blender");
    expect(manifest.blenderDownload).toEqual({
      version: "4.5.17",
      sha256: "282b9bfc14065d6341c0d70d83992f80bde09d99e0099bff260c94bbec93803d",
      urls: ["mirrors.aliyun.com/blender", "mirrors.tuna.tsinghua.edu.cn/blender", "download.blender.org"]
        .map((host) => `https://${host}/release/Blender4.5/blender-4.5.17-windows-x64.zip`),
    });
    expect(manifest.packageBuild).toBe(sha256(Buffer.from(JSON.stringify({
      files: manifest.files, blenderDownload: manifest.blenderDownload,
    }))));
  });

  it("describes the first-run download in the root README of the deployment ZIP", async () => {
    const readme = await readFile(join(deployment, "README.md"), "utf8");
    expect(readme).toContain('`base: "./"`');
    expect(readme).toContain("`/courses/sketch-3d-studio/`）或网站根目录");
    expect(readme).toContain("带末尾斜杠的子目录地址或直接访问该目录下的 `index.html`");
    expect(readme).toContain("`./downloads/sketch-companion-win64.zip`");
    expect(readme).toContain("`./downloads/sketch_classroom.zip`");
    expect(readme).toContain("`./blender-lessons/...`");
    expect(readme).toContain("未检测到本机 Blender 4.5 时，安装器会自动联网下载并部署便携版 Blender 4.5.17");
    expect(readme).toContain("国内镜像优先，失败时回退至官方源，并校验 SHA-256");
    expect(readme).toContain("安装或升级课程插件并启动本地连接器。学生无需手动前往官网下载 Blender。");
    expect(readme).toContain("Blender 获取方式：自动联网下载便携版 Blender 4.5.17");
  });

  async function installer(paths: string[]) {
    const requests: string[] = [];
    const server = createServer((request, response) => {
      const path = request.url ?? "";
      requests.push(path);
      if (path === "/blender.zip") response.end(blenderZip);
      else if (path.startsWith("/bad")) response.end("wrong archive contents");
      else response.writeHead(404).end();
    });
    await new Promise<void>((ready, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", ready);
    });
    cleanups.push(async () => { await new Promise<void>((done) => server.close(() => done())); });
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const dir = await mkdtemp(join(root, "student-"));
    const installRoot = join(dir, "Companion");
    const addonInstall = join(dir, "addon-installed.txt");
    const env = {
      ...Object.fromEntries(Object.entries(process.env).filter(([key]) =>
        !/^(SKETCH_|BLENDER_|PATH$|PROGRAMFILES$|PROGRAMW6432$|NO_PROXY$)/i.test(key))),
      PATH: process.env["PATH"],
      ProgramFiles: join(dir, "Programs"),
      ProgramW6432: join(dir, "Programs"),
      LOCALAPPDATA: join(dir, "Local"),
      APPDATA: join(dir, "Roaming"),
      TEMP: dir,
      TMP: dir,
      NO_PROXY: "127.0.0.1",
      SKETCH_REGISTRY_DIR: join(dir, "registry"),
      SKETCH_COMPANION_HOME: installRoot,
      SKETCH_COMPANION_PORT: String(port),
      SKETCH_COMPANION_SKIP_PROTOCOL: "1",
      SKETCH_DISABLE_HOST_BLENDER: "1",
      SKETCH_BLENDER_DOWNLOAD_URL: paths.map((path) => base + path).join(", "),
      SKETCH_BLENDER_DOWNLOAD_SHA256: sha256(blenderZip).toUpperCase(),
      SKETCH_TEST_ADDON_INSTALL: addonInstall,
      BLENDER_USER_EXTENSIONS: join(dir, "extensions"),
      SKETCH_TEST_INSTALLER: join(packaged, "tools", "install-companion.ps1"),
    };
    cleanups.push(async () => {
      const runtime = join(installRoot, "versions") + "\\";
      run("powershell.exe", [...powershell, "-Command", [
        "Get-Process node -ErrorAction SilentlyContinue | Where-Object {",
        `$_.Path -and $_.Path.StartsWith('${runtime.replaceAll("'", "''")}', [StringComparison]::OrdinalIgnoreCase)`,
        "} | ForEach-Object { Stop-Process -InputObject $_; [void]$_.WaitForExit(5000) }",
      ].join("\n")]);
    });
    async function install(overrides: NodeJS.ProcessEnv = {}) {
      const outputPath = join(dir, "installer.log");
      const output = await open(outputPath, "w");
      let code: number | null;
      try {
        // Start-Process can carry inherited Windows handles into the long-lived connector.
        const child = spawn("powershell.exe", [...powershell, "-Command",
          "[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); & $env:SKETCH_TEST_INSTALLER"], {
          cwd: dir, env: { ...env, ...overrides }, windowsHide: true, timeout: 50_000,
          stdio: ["ignore", output.fd, output.fd],
        });
        [code] = await once(child, "exit");
      } finally {
        await output.close();
      }
      const log = await readFile(outputPath, "utf8");
      if (code !== 0) throw new Error(`Installer exit ${code}\n${log}`);
      return log;
    }
    return { install, installRoot, requests, addonInstall };
  }

  async function expectInstalled(installRoot: string, addonInstall: string) {
    expect(await readFile(join(installRoot, "blender", "blender.exe")))
      .toEqual(await readFile(join(fixture, "blender.exe")));
    expect(await readFile(join(installRoot, "blender", "fixture.txt"), "utf8")).toBe("portable Blender fixture");
    expect((await readdir(installRoot)).filter((name) => name.startsWith(".installing-") || name.endsWith(".zip")))
      .toEqual([]);
    const browser = new HttpClient(`http://127.0.0.1:${port}`);
    await browser.bootstrap();
    const status = await expectStatus(browser.get("/status"), 200);
    expect(status.body["blender"]).toMatchObject({ state: "ready", version: "4.5.17", problem: null });
    expect(await readFile(addonInstall, "utf8")).toMatch(/\\versions\\[a-f0-9]{64}\\extension\\sketch_classroom\.zip$/);
  }

  it("atomically deploys a verified ZIP, starts the connector and skips a second download", async () => {
    const { install, installRoot, requests, addonInstall } = await installer(["/blender.zip"]);
    expect(await install()).toContain("Blender 4.5.17 已就绪，正在启动本机助手");
    await expectInstalled(installRoot, addonInstall);
    expect(requests).toEqual(["/blender.zip"]);
    const processFile = join(installRoot, `process-${port}.json`);
    const processRecord = await readFile(processFile, "utf8");
    await install();
    expect(requests).toEqual(["/blender.zip"]);
    expect(await readFile(processFile, "utf8")).toBe(processRecord);
  }, 120_000);

  it("restores the previous connector if the replacement exits before listening", async () => {
    const { install, installRoot } = await installer(["/blender.zip"]);
    await install();
    const state = join(installRoot, `process-${port}.json`);
    const readProcess = async () => JSON.parse((await readFile(state, "utf8")).replace(/^\uFEFF/, ""));
    const before = await readProcess();
    const broken = join(installRoot, "versions", "b".repeat(64));
    await mkdir(join(broken, "tools"), { recursive: true });
    await mkdir(join(broken, "runtime"));
    await mkdir(join(broken, "app/connector"), { recursive: true });
    await copyFile(before.node, join(broken, "runtime/node.exe"));
    await copyFile(join(packaged, "tools/launch-companion.ps1"), join(broken, "tools/launch-companion.ps1"));
    await writeFile(join(broken, "产物清单.json"), JSON.stringify({ packageBuild: "b".repeat(64) }));
    await writeFile(join(broken, "app/connector/main.ts"), "process.exit(42);");
    await expect(install({ SKETCH_TEST_INSTALLER: join(broken, "tools/launch-companion.ps1") }))
      .rejects.toThrow("已恢复旧助手");
    const after = await readProcess();
    expect(after.build).toBe(before.build);
    expect(after.node).toBe(before.node);
    expect(after.pid).not.toBe(before.pid);
    const client = new HttpClient(`http://127.0.0.1:${port}`);
    await client.bootstrap();
    await expectStatus(client.get("/status"), 200);
  }, 120_000);

  it.each(["/missing", "/bad"])("falls back when the first mirror %s fails", async (first) => {
    const { install, installRoot, requests, addonInstall } = await installer([first, "/blender.zip"]);
    await install();
    expect(requests).toEqual([first, "/blender.zip"]);
    await expectInstalled(installRoot, addonInstall);
  }, 60_000);

  it("rejects all incorrect checksums without leaving Blender or staging files", async () => {
    const { install, installRoot, requests } = await installer(["/bad-first", "/bad-second"]);
    await expect(install()).rejects.toThrow("自动下载 Blender 4.5 失败或文件校验未通过，请检查网络连接后重试安装。");
    expect(requests).toEqual(["/bad-first", "/bad-second"]);
    expect(await readdir(installRoot)).toEqual(["versions"]);
  }, 60_000);

  it("uses an existing Blender 4.5 on PATH for the connector and skips download", async () => {
    const { install, installRoot, requests, addonInstall } = await installer(["/blender.zip"]);
    expect(await install({ SKETCH_DISABLE_HOST_BLENDER: "0", PATH: fixture + delimiter + process.env["PATH"] }))
      .toContain("已检测到本机 Blender 4.5，跳过下载，正在启动本机助手");
    expect(requests).toEqual([]);
    expect(await readdir(installRoot)).not.toContain("blender");
    expect(await readFile(addonInstall, "utf8")).toContain("sketch_classroom.zip");
  }, 60_000);
});

it("loads an exact package-root allowlist even when the companion list is empty", async () => {
  const root = await mkdtemp(join(tmpdir(), "sketch-companion-config-"));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  const connectorDir = join(root, "app", "connector");
  const cwd = join(root, "cwd");
  await mkdir(connectorDir, { recursive: true });
  await mkdir(cwd);
  await writeFile(join(connectorDir, "companion-config.json"), '{"allowedOrigins":[],"allowPrivateNetwork":false}');
  await writeFile(join(root, "allowed-origins.json"), JSON.stringify({ allowedOrigins: [origin], allowPrivateNetwork: true }));
  await writeFile(join(cwd, "allowed-origins.json"), JSON.stringify(["http://invalid.example"]));
  const config = readRemoteConfig(cwd, connectorDir, "", "https://*.example");
  expect(config).toEqual({ allowedOrigins: [origin], allowPrivateNetwork: true });

  const { browser } = await harness({ connectorOptions: config });
  const preflight = (caller: string) => browser.call("OPTIONS", api + "/status", undefined, {
    origin: caller, "access-control-request-private-network": "true",
  });
  const allowed = await expectStatus(preflight(origin), 204);
  expect(allowed.headers.get("access-control-allow-origin")).toBe(origin);
  expect(allowed.headers.get("access-control-allow-private-network")).toBe("true");
  await expectStatus(preflight("https://course.example"), 403);

  const fromCwd = "https://cwd.example";
  await writeFile(join(cwd, "allowed-origins.json"), JSON.stringify([fromCwd]));
  expect(readRemoteConfig(cwd, connectorDir, null, "").allowedOrigins).toEqual([fromCwd]);
  expect(readRemoteConfig(cwd, connectorDir, null, "https://env.example").allowedOrigins).toEqual(["https://env.example"]);
  expect(readRemoteConfig(cwd, connectorDir, "https://cli.example", "https://env.example").allowedOrigins)
    .toEqual(["https://cli.example"]);
});

it.each([
  [{ killed: true }, "超时"],
  [{ code: "ETIMEDOUT" }, "超时"],
  [{ code: "ENOENT" }, "未完成"],
  [{ code: 1 }, "未完成"],
])("shows a student-facing install error for %j", async (details, expected) => {
  const diagnostic = "Command failed: C:\\Private\\blender.exe --command extension install-file -r user_default /tmp/addon.zip";
  vi.mocked(execFile).mockImplementationOnce((...args) => {
    const callback = args.at(-1) as (error: Error, stdout: string, stderr: string) => void;
    callback(Object.assign(new Error(diagnostic), details), "", diagnostic);
    return {} as ChildProcess;
  });
  const outcome = await installBlenderExtension("C:\\Private\\blender.exe", "C:\\Temp\\addon.zip", 10)
    .catch((error: Error) => error);
  expect(outcome).toBeInstanceOf(Error);
  const message = (outcome as Error).message;
  expect(message).toContain(expected);
  expect(message).toContain("准备页");
  expect(message).not.toMatch(/install-file|user_default|Command|--command|blender\.exe|[\\/]/i);
});

it("accepts the returned browser Bearer token without a cookie and rejects invalid or expired tokens", async () => {
  const { base, clock } = await harness({ connectorOptions: { allowedOrigins: [origin] } });
  const browser = new HttpClient(base);
  const session = await expectStatus(browser.post("/browser/session", {}, { origin }), 200);
  const token = String(session.body["sessionToken"]);
  expect(session.headers.get("set-cookie")).toContain("SameSite=None; Secure");
  expect(browser.cookie).toBe("sketch_local_session=" + token);
  await expectStatus(browser.get("/status", { origin }), 200);
  await expectStatus(browser.get("/status", { origin, authorization: "Basic invalid" }), 401);
  browser.cookie = null;
  browser.bearer = token;
  await expectStatus(browser.get("/status", { origin }), 200);
  await expectStatus(browser.get("/status", { origin: "https://course.example" }), 403);
  await expectStatus(browser.get("/status", { origin: "https://course.example.evil" }), 403);
  browser.bearer = "constructor";
  await expectStatus(browser.get("/status", { origin }), 401);
  browser.bearer = token;
  clock.advance(12 * 60 * 60 * 1000);
  await expectStatus(browser.get("/status", { origin }), 401);
});

it.each([true, false])("grants PNA for an exact remote origin only when enabled (%s)", async (allowPrivateNetwork) => {
  const { browser, base } = await harness({ connectorOptions: { allowedOrigins: [origin], allowPrivateNetwork } });
  const status = api + "/status";
  const pna = "access-control-allow-private-network";
  const requested = { "access-control-request-private-network": "true" };
  const allowed = await expectStatus(browser.call("OPTIONS", status, undefined, { origin, ...requested }), 204);
  expect(allowed.headers.get("access-control-allow-origin")).toBe(origin);
  expect(allowed.headers.get("access-control-allow-headers")).toBe("Content-Type, Authorization");
  expect(allowed.headers.get(pna)).toBe(allowPrivateNetwork ? "true" : null);
  const noRequest = await expectStatus(browser.call("OPTIONS", status, undefined, { origin }), 204);
  expect(noRequest.headers.get(pna)).toBeNull();
  const local = await expectStatus(browser.call("OPTIONS", status, undefined, { origin: base, ...requested }), 204);
  expect(local.headers.get(pna)).toBeNull();
  const denied = await expectStatus(browser.call("OPTIONS", status, undefined, {
    origin: "https://course.example", ...requested,
  }), 403);
  expect(denied.headers.get("access-control-allow-origin")).toBeNull();
  expect(denied.headers.get(pna)).toBeNull();
});

it("rescans newly available Blender and syncs its extension only after authenticating", async () => {
  const candidate = resolve("blender-fixture.exe");
  let installed = false;
  const probeBlender = vi.fn(async () => installed ? "4.5.17" : "4.4.0");
  const ensureExtension = vi.fn(async () => {});
  const test = await harness({
    withBlender: false,
    withUpdates: update,
    connectorOptions: { blenderCandidates: async () => [candidate] },
    probeBlender,
    ensureExtension,
  });
  expect(probeBlender).toHaveBeenCalledTimes(1);
  installed = true;
  await expectStatus(test.browser.post("/blender/rescan"), 401);
  expect(probeBlender).toHaveBeenCalledTimes(1);
  await test.browser.bootstrap();
  const rescan = await expectStatus(test.browser.post("/blender/rescan"), 200);
  expect(rescan.body["blender"]).toMatchObject({ state: "ready", version: "4.5.17" });
  expect(ensureExtension).toHaveBeenCalledExactlyOnceWith(candidate, test.updatesDir);
});

it("syncs a detected install at startup and waits for an update attempt before launch", async () => {
  const steps: string[] = [];
  const ensureExtension = vi.fn(async () => { steps.push("update"); });
  const test = await harness({
    withUpdates: update,
    ensureExtension,
    beforeLaunchReturns: async () => { steps.push("launch"); },
  });
  expect(ensureExtension).toHaveBeenCalledExactlyOnceWith(test.blenderPath, test.updatesDir);
  await test.browser.bootstrap();
  await expectStatus(test.browser.post("/setup/blender-launch"), 200);
  expect(steps).toEqual(["update", "update", "launch"]);
});

it("reports a failed extension sync while still launching Blender", async () => {
  const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
  const test = await harness({ withUpdates: update, ensureExtension: async () => { throw new Error("fixture failure"); } });
  try {
    await test.browser.bootstrap();
    const launch = await expectStatus(test.browser.post("/setup/blender-launch"), 200);
    expect(launch.body["blender"]).toMatchObject({
      state: "running", problem: { code: "extension_outdated", message: expect.stringContaining("fixture failure") },
    });
    expect(test.launches).toHaveLength(1);
    expect(warning).toHaveBeenCalledWith(expect.stringContaining("fixture failure"));
  } finally {
    warning.mockRestore();
  }
});

it("serves only the two update files from the companion package without an app/web directory", async () => {
  const { base, updatesDir } = await harness({ withoutWeb: true, withUpdates: update });
  await writeFile(resolve(updatesDir, "private.txt"), "fixture: private");
  const archive = await fetch(base + "/downloads/sketch_classroom.zip");
  expect(archive.status).toBe(200);
  expect(Buffer.from(await archive.arrayBuffer())).toEqual(zip);
  const manifest = await fetch(base + "/downloads/sketch_classroom-update.json");
  expect(await manifest.json()).toEqual({ version: update.version, sha256: update.sha256 });
  for (const path of ["/downloads/private.txt", "/downloads/..%2fprivate.txt"]) {
    expect((await fetch(base + path)).status).toBe(404);
  }
});

it("advertises an extension update on an authenticated older window's poll", async () => {
  const test = await harness({ withUpdates: update });
  await test.browser.bootstrap();
  await pairTestWindow(test, "0.2", { addonVersion: "0.2.54" });
  const poll = () => pollExtension(test.extension, "0.2", test.instanceId, { path: null, template: null });
  expect((await expectStatus(poll(), 200)).body["extensionUpdate"]).toBe(CLASSROOM_ADDON_VERSION);
  test.extension.identity!.addonVersion = CLASSROOM_ADDON_VERSION;
  expect((await expectStatus(poll(), 200)).body["extensionUpdate"]).toBeUndefined();
});
