import { describe, expect, it } from "vitest";
import { attachWindow, expectStatus, harness } from "./connector.test-helpers.ts";
import { ViewportBridge, deriveViewportState } from "./viewport-bridge.ts";

describe("viewport session state", () => {
  it("always reports connected for any active Blender pid and never enters docked/borderless states", () => {
    const cases = [
      [{ activePid: null }, "disconnected"],
      [{ activePid: 0 }, "disconnected"],
      [{ activePid: 4242, mode: "inline", docked: false, hostDetail: "waiting for blender main window" }, "connected"],
      [{ activePid: 4242, mode: "fullscreen", docked: true, hostDetail: "input_active" }, "connected"],
      [{ activePid: 4242, mode: "docked", docked: true, hostDetail: "viewport_ready" }, "connected"],
      [{ activePid: 4242, mode: "hidden" }, "connected"],
    ] as const;
    for (const [input, state] of cases) expect(deriveViewportState(input)).toBe(state);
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

  async function openDesktop() {
    const test = await harness({ withBlender: false });
    await test.browser.bootstrap();
    const document = { path: null, template: null };
    const extension = await attachWindow(test, SESSION, {
      addonVersion: "0.2.28", document, hostPid: HOST_PID,
    });
    return {
      poll: (extra: Record<string, unknown>) => extension.post("/extension/poll", {
        protocolVersion: "0.2", instanceId: test.instanceId, hostPid: HOST_PID, document, ...extra,
      }),
      viewport: (body: Record<string, unknown>) => test.browser.post("/viewport", body),
      status: () => test.browser.get("/viewport"),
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
    const desktop = await openDesktop();

    // 网页老版本点「独立窗口」不带 focus：仍要按「叫到前面」处理。
    const synced = await desktop.viewport({ mode: "detached" });
    expect(synced.status).toBe(200);
    const first = synced.body as { message: string; desktopReady: boolean };
    expect(first.desktopReady).toBe(false);
    expect(first.message).toContain("叫到前面");

    const polled = await desktop.poll({});
    expect(polled.status).toBe(200);
    const hint = polled.body["windowHint"] as Record<string, unknown>;
    expect(hint["mode"]).toBe("detached");
    expect(hint["focus"]).toBe(true);
    expect(typeof hint["revision"]).toBe("number");

    // 明确说不要抢焦点时，照办。
    await desktop.viewport({ mode: "detached", focus: false });
    const quiet = (await desktop.poll({})).body["windowHint"] as Record<string, unknown>;
    expect(quiet["focus"]).toBe(false);
    expect(Number(quiet["revision"])).toBeGreaterThan(Number(hint["revision"]));
  });

  it("把插件实测的可见性与失败原因原样给网页", async () => {
    const desktop = await openDesktop();
    await desktop.viewport({ mode: "detached" });
    expect((await desktop.poll({ window: visibleWindow })).status).toBe(200);

    const ready = (await desktop.status()).body as {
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
    const hidden = (await desktop.status()).body as {
      desktopReady: boolean;
      failure: string | null;
      message: string;
    };
    expect(hidden.desktopReady).toBe(false);
    expect(hidden.failure).toBe("window_hidden");
    expect(hidden.message).toBe("Blender 窗口被隐藏了");

    // 最小化同样不算可操作。
    await desktop.poll({ window: { ...visibleWindow, minimized: true, failure: "window_minimized" } });
    const minimized = (await desktop.status()).body as {
      desktopReady: boolean;
      failure: string | null;
    };
    expect(minimized.desktopReady).toBe(false);
    expect(minimized.failure).toBe("window_minimized");
  });

  it("收到任何旧内嵌/隐藏/docked 请求一律降级为 detached 独立窗口，绝不隐藏或改无边框", async () => {
    const desktop = await openDesktop();
    for (const legacyMode of ["inline", "fullscreen", "hidden", "docked"]) {
      const synced = await desktop.viewport({
        mode: legacyMode,
        slot: { left: 0.5, top: 0.1, width: 0.48, height: 0.8 },
      });
      expect(synced.status).toBe(200);
      const polled = await desktop.poll({ window: visibleWindow });
      expect(polled.status).toBe(200);
      const hint = polled.body["windowHint"] as Record<string, unknown>;
      expect(hint["mode"]).toBe("detached");

      const current = (await desktop.status()).body as {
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
    const desktop = await openDesktop();
    const hint = async () => (await desktop.poll({})).body["windowHint"] as Record<string, unknown>;
    const status = async () => (await desktop.status()).body;
    await desktop.viewport({ mode: "detached", focus: true });
    const first = await hint();
    await desktop.poll({
      window: { ...visibleWindow, revision: first?.["revision"], foreground: false, failure: "focus_denied" },
    });
    expect(await status()).toMatchObject({
      desktopReady: false,
      failure: "focus_denied",
      message: "系统没让 Blender 抢到前台",
    });

    const requested = await desktop.viewport({ mode: "detached", focus: true });
    expect(requested.body).toMatchObject({ desktopReady: false, failure: null });
    const retry = await hint();
    await desktop.poll({ window: { ...visibleWindow, revision: first?.["revision"] } });
    expect(await status()).toMatchObject({ desktopReady: false });
    await desktop.poll({ window: { ...visibleWindow, revision: retry?.["revision"] } });
    expect(await status()).toMatchObject({ desktopReady: true, failure: null });
  });
});

describe("viewport session & loopback access", () => {
  it("reports viewport state with a same-origin browser session", async () => {
    const { browser } = await harness({ withBlender: false });
    await expectStatus(browser.bootstrap(), 200);
    const initial = await expectStatus(browser.get("/viewport"), 200);
    expect(initial.body["state"]).toBe("disconnected");
    expect(initial.body["mode"]).toBe("detached");
  });

  it("handles POST /viewport mode transitions cleanly without spawning UI in test mode", async () => {
    const { browser } = await harness({ withBlender: false });
    await expectStatus(browser.bootstrap(), 200);
    const inline = await expectStatus(browser.post("/viewport", {
      mode: "inline",
      rect: { x: 480, y: 120, width: 960, height: 540 },
      hostTitleHint: "3D 光影画室",
    }), 200);
    expect(inline.body["supported"]).toBe(false);
    expect(inline.body["mode"]).toBe("detached");
    expect(inline.body["state"]).toBe("disconnected");

    for (const [slot, status] of [
      [{ left: 0.5, top: 0.1, width: 0.48, height: 0.8 }, 200],
      [{ left: 0.8, top: 0, width: 0.4, height: 1 }, 400],
    ] as const) {
      await expectStatus(browser.post("/viewport", { mode: "inline", slot }), status);
    }
  });
});
