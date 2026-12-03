import { afterEach, describe, expect, it } from "vitest";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Connector } from "./connector.ts";
import { ViewportBridge, deriveViewportState } from "./viewport-bridge.ts";

const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop();
    if (fn) await fn();
  }
});

async function openTestConnector() {
  const root = await mkdtemp(join(tmpdir(), "sketch-viewport-test-"));
  const dataDir = join(root, "data");
  const webRoot = join(root, "web");
  const templatesDir = join(root, "templates");
  await mkdir(webRoot, { recursive: true });
  await mkdir(templatesDir, { recursive: true });
  await writeFile(join(webRoot, "index.html"), "<!doctype html><title>课程</title>", "utf8");
  await writeFile(join(templatesDir, "light.blend"), "stub", "utf8");
  const connector = await Connector.open({
    dataDir,
    webRoot,
    templatesDir,
    hooks: {
      probeBlender: async () => "4.5.16",
      launchBlender: async () => ({ pid: 4242, exited: new Promise(() => undefined) }),
      pickBlender: async () => null,
    },
  });
  const port = await connector.listen(0);
  const baseUrl = `http://127.0.0.1:${port}`;
  cleanups.push(async () => {
    await connector.close();
    await rm(root, { recursive: true, force: true });
  });
  return { connector, baseUrl };
}

describe("viewport session state", () => {
  it("always reports connected for any active Blender pid and never enters docked/borderless states", () => {
    expect(deriveViewportState({ activePid: null })).toBe("disconnected");
    expect(deriveViewportState({ activePid: 0 })).toBe("disconnected");
    expect(
      deriveViewportState({
        activePid: 4242,
        mode: "inline",
        docked: false,
        hostDetail: "waiting for blender main window",
      }),
    ).toBe("connected");
    expect(
      deriveViewportState({
        activePid: 4242,
        mode: "fullscreen",
        docked: true,
        hostDetail: "input_active",
      }),
    ).toBe("connected");
    expect(
      deriveViewportState({
        activePid: 4242,
        mode: "docked",
        docked: true,
        hostDetail: "viewport_ready",
      }),
    ).toBe("connected");
    expect(
      deriveViewportState({
        activePid: 4242,
        mode: "hidden",
      }),
    ).toBe("connected");
  });

  it("ignores any explicit viewportHostPath and never reports native docking support", () => {
    const bridge = new ViewportBridge("C:/nonexistent/SketchViewportHost.exe");
    expect(bridge.supported).toBe(false);
    const status = bridge.sync(4242, { mode: "docked", focus: true });
    expect(status.supported).toBe(false);
    expect(status.mode).toBe("detached");
    expect(status.docked).toBe(false);
    expect(status.state).toBe("connected");
    expect(bridge.pendingHint()?.mode).toBe("detached");
  });
});

describe("视窗唤起：插件实测窗口状态与网页请求对齐", () => {
  const SESSION = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeee0001";
  const HOST_PID = 4242;

  async function openDesktop(baseUrl: string) {
    // 先立浏览器会话，再把桌面上已开的窗口「接入此窗口」。
    const boot = await fetch(`${baseUrl}/local-blender/v1/browser/session`, {
      method: "POST",
      headers: { Origin: baseUrl, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    const cookie = (boot.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    const attached = await fetch(`${baseUrl}/local-blender/v1/extension/attach`, {
      method: "POST",
      headers: { Origin: baseUrl, "Content-Type": "application/json" },
      body: JSON.stringify({
        protocolVersion: "0.2",
        instanceId: "00000000-0000-4000-8000-00000000ffff",
        extensionSession: SESSION,
        addonVersion: "0.2.28",
        hostPid: HOST_PID,
        blenderVersion: "4.5.16",
        document: { path: null, template: null },
      }),
    });
    expect(attached.status).toBe(200);
    const token = String((await attached.json())["accessToken"]);
    return {
      cookie,
      poll: (extra: Record<string, unknown>) =>
        fetch(`${baseUrl}/local-blender/v1/extension/poll`, {
          method: "POST",
          headers: {
            Origin: baseUrl,
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            protocolVersion: "0.2",
            instanceId: "00000000-0000-4000-8000-00000000ffff",
            extensionSession: SESSION,
            addonVersion: "0.2.28",
            hostPid: HOST_PID,
            document: { path: null, template: null },
            ...extra,
          }),
        }),
      viewport: (body: Record<string, unknown>) =>
        fetch(`${baseUrl}/local-blender/v1/viewport`, {
          method: "POST",
          headers: {
            Origin: baseUrl,
            "Content-Type": "application/json",
            Cookie: cookie,
          },
          body: JSON.stringify(body),
        }),
      status: () =>
        fetch(`${baseUrl}/local-blender/v1/viewport`, {
          headers: { Origin: baseUrl, Cookie: cookie },
        }),
    };
  }

  const visibleWindow = {
    hwnd: 991122,
    pid: HOST_PID,
    visible: true,
    minimized: false,
    foreground: true,
    onScreen: true,
    rect: { x: 120, y: 80, w: 1280, h: 720 },
    failure: null,
  };

  it("独立窗口默认要求抢前台，并只按新请求唤起一次", async () => {
    const { baseUrl } = await openTestConnector();
    const desktop = await openDesktop(baseUrl);

    // 网页老版本点「独立窗口」不带 focus：仍要按「叫到前面」处理。
    const synced = await desktop.viewport({ mode: "detached" });
    expect(synced.status).toBe(200);
    const first = (await synced.json()) as { message: string; desktopReady: boolean };
    expect(first.desktopReady).toBe(false);
    expect(first.message).toContain("叫到前面");

    const polled = await desktop.poll({});
    expect(polled.status).toBe(200);
    const hint = (await polled.json())["windowHint"] as Record<string, unknown>;
    expect(hint["mode"]).toBe("detached");
    expect(hint["focus"]).toBe(true);
    expect(typeof hint["revision"]).toBe("number");

    // 明确说不要抢焦点时，照办。
    await desktop.viewport({ mode: "detached", focus: false });
    const quiet = (await (await desktop.poll({})).json())["windowHint"] as Record<string, unknown>;
    expect(quiet["focus"]).toBe(false);
    expect(Number(quiet["revision"])).toBeGreaterThan(Number(hint["revision"]));
  });

  it("把插件实测的可见性与失败原因原样给网页", async () => {
    const { baseUrl } = await openTestConnector();
    const desktop = await openDesktop(baseUrl);
    await desktop.viewport({ mode: "detached" });
    expect((await desktop.poll({ window: visibleWindow })).status).toBe(200);

    const ready = (await (await desktop.status()).json()) as {
      desktopReady: boolean;
      failure: string | null;
      message: string;
      desktop: { visible: boolean; hwnd: number } | null;
    };
    expect(ready.desktopReady).toBe(true);
    expect(ready.failure).toBeNull();
    expect(ready.desktop?.visible).toBe(true);
    expect(ready.desktop?.hwnd).toBe(991122);
    expect(ready.message).toContain("独立窗口");

    // 窗口被隐藏：不报就绪，并给出可读原因。
    await desktop.poll({
      window: { ...visibleWindow, visible: false, onScreen: false, failure: "window_hidden" },
    });
    const hidden = (await (await desktop.status()).json()) as {
      desktopReady: boolean;
      failure: string | null;
      message: string;
    };
    expect(hidden.desktopReady).toBe(false);
    expect(hidden.failure).toBe("window_hidden");
    expect(hidden.message).toBe("Blender 窗口被隐藏了");

    // 最小化同样不算可操作。
    await desktop.poll({ window: { ...visibleWindow, minimized: true, failure: "window_minimized" } });
    const minimized = (await (await desktop.status()).json()) as {
      desktopReady: boolean;
      failure: string | null;
    };
    expect(minimized.desktopReady).toBe(false);
    expect(minimized.failure).toBe("window_minimized");
  });

  it("收到任何旧内嵌/隐藏/docked 请求一律降级为 detached 独立窗口，绝不隐藏或改无边框", async () => {
    const { baseUrl } = await openTestConnector();
    const desktop = await openDesktop(baseUrl);
    for (const legacyMode of ["inline", "fullscreen", "hidden", "docked"]) {
      const synced = await desktop.viewport({
        mode: legacyMode,
        slot: { left: 0.5, top: 0.1, width: 0.48, height: 0.8 },
      });
      expect(synced.status).toBe(200);
      const polled = await desktop.poll({ window: visibleWindow });
      expect(polled.status).toBe(200);
      const hint = (await polled.json())["windowHint"] as Record<string, unknown>;
      expect(hint["mode"]).toBe("detached");

      const current = (await (await desktop.status()).json()) as {
        state: string;
        mode: string;
        docked: boolean;
        supported: boolean;
        desktopReady: boolean;
        message: string;
      };
      expect(current.state).toBe("connected");
      expect(current.mode).toBe("detached");
      expect(current.docked).toBe(false);
      expect(current.supported).toBe(false);
      expect(current.desktopReady).toBe(true);
      expect(current.message).toContain("独立窗口");
    }
  });

  it("聚焦失败能重试，前一次回执不能确认本次请求", async () => {
    const { baseUrl } = await openTestConnector();
    const desktop = await openDesktop(baseUrl);
    const hint = async () => (await (await desktop.poll({})).json()).windowHint;
    const status = async () => (await desktop.status()).json();
    await desktop.viewport({ mode: "detached", focus: true });
    const first = await hint();
    await desktop.poll({
      window: { ...visibleWindow, revision: first.revision, foreground: false, failure: "focus_denied" },
    });
    expect(await status()).toMatchObject({
      desktopReady: false,
      failure: "focus_denied",
      message: "系统没让 Blender 抢到前台",
    });

    const requested = await desktop.viewport({ mode: "detached", focus: true });
    expect(await requested.json()).toMatchObject({ desktopReady: false, failure: null });
    const retry = await hint();
    await desktop.poll({ window: { ...visibleWindow, revision: first.revision } });
    expect(await status()).toMatchObject({ desktopReady: false });
    await desktop.poll({ window: { ...visibleWindow, revision: retry.revision } });
    expect(await status()).toMatchObject({ desktopReady: true, failure: null });
  });
});

describe("viewport session & SheenCity remote domain compatibility", () => {
  it("reports viewport state and allows SheenCity HTTPS origins while blocking untrusted origins", async () => {
    const { baseUrl } = await openTestConnector();

    const sessionRes = await fetch(`${baseUrl}/local-blender/v1/browser/session`, {
      method: "POST",
      headers: { Origin: baseUrl, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(sessionRes.status).toBe(200);
    const cookieHeader = (sessionRes.headers.get("set-cookie") ?? "").split(";")[0] ?? "";

    const localRes = await fetch(`${baseUrl}/local-blender/v1/viewport`, {
      headers: { Origin: baseUrl, Cookie: cookieHeader },
    });
    expect(localRes.status).toBe(200);
    const initial = (await localRes.json()) as {
      state: string;
      mode: string;
      supported: boolean;
    };
    expect(initial.state).toBe("disconnected");
    expect(initial.mode).toBe("detached");

    const preflight = await fetch(`${baseUrl}/local-blender/v1/status`, {
      method: "OPTIONS",
      headers: {
        Origin: "https://sketch.sheencity.com",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type",
      },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-origin")).toBe(
      "https://sketch.sheencity.com",
    );
    expect(preflight.headers.get("access-control-allow-credentials")).toBe("true");
    expect(preflight.headers.get("access-control-allow-private-network")).toBe("true");

    const remoteSession = await fetch(`${baseUrl}/local-blender/v1/browser/session`, {
      method: "POST",
      headers: { Origin: "https://course.sheencity.cn", "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(remoteSession.status).toBe(200);
    const remoteCookie = remoteSession.headers.get("set-cookie") ?? "";
    expect(remoteCookie).toContain("SameSite=None");
    expect(remoteCookie).toContain("Secure");

    const cnRes = await fetch(`${baseUrl}/local-blender/v1/status`, {
      headers: {
        Origin: "https://course.sheencity.cn",
        Cookie: remoteCookie.split(";")[0] ?? "",
      },
    });
    expect(cnRes.status).toBe(200);
    expect(cnRes.headers.get("access-control-allow-origin")).toBe("https://course.sheencity.cn");
    const statusJson = (await cnRes.json()) as { viewport?: { state: string } };
    expect(statusJson.viewport?.state).toBe("disconnected");

    const evilRes = await fetch(`${baseUrl}/local-blender/v1/browser/session`, {
      method: "POST",
      headers: { Origin: "https://evil.example.com", "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(evilRes.status).toBe(403);
    expect(evilRes.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("handles POST /viewport mode transitions cleanly without spawning UI in test mode", async () => {
    const { baseUrl } = await openTestConnector();

    const sessionRes = await fetch(`${baseUrl}/local-blender/v1/browser/session`, {
      method: "POST",
      headers: { Origin: baseUrl, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(sessionRes.status).toBe(200);
    const setCookie = sessionRes.headers.get("set-cookie");
    const cookieHeader = setCookie ? (setCookie.split(";")[0] ?? "") : "";

    const postRes = await fetch(`${baseUrl}/local-blender/v1/viewport`, {
      method: "POST",
      headers: {
        Origin: baseUrl,
        "Content-Type": "application/json",
        ...(cookieHeader ? { Cookie: cookieHeader } : {}),
      },
      body: JSON.stringify({
        mode: "inline",
        rect: { x: 480, y: 120, width: 960, height: 540 },
        hostTitleHint: "3D 光影画室",
      }),
    });
    expect(postRes.status).toBe(200);
    const body = (await postRes.json()) as { mode: string; state: string; supported: boolean };
    expect(body.supported).toBe(false);
    expect(body.mode).toBe("detached");
    expect(body.state).toBe("disconnected");

    const slotRes = await fetch(`${baseUrl}/local-blender/v1/viewport`, {
      method: "POST",
      headers: {
        Origin: baseUrl,
        "Content-Type": "application/json",
        ...(cookieHeader ? { Cookie: cookieHeader } : {}),
      },
      body: JSON.stringify({
        mode: "inline",
        slot: { left: 0.5, top: 0.1, width: 0.48, height: 0.8 },
      }),
    });
    expect(slotRes.status).toBe(200);

    const badSlot = await fetch(`${baseUrl}/local-blender/v1/viewport`, {
      method: "POST",
      headers: {
        Origin: baseUrl,
        "Content-Type": "application/json",
        ...(cookieHeader ? { Cookie: cookieHeader } : {}),
      },
      body: JSON.stringify({
        mode: "inline",
        slot: { left: 0.8, top: 0, width: 0.4, height: 1 },
      }),
    });
    expect(badSlot.status).toBe(400);
  });
});
