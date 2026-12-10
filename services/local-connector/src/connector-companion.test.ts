import { execFile, execFileSync, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, it, vi } from "vitest";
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

it.skipIf(process.platform !== "win32")("packages portable Blender and repairs an empty installation before launch", async () => {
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
