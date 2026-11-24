import { afterEach, describe, expect, it } from "vitest";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Connector } from "./connector.ts";
import { deriveViewportState } from "./viewport-bridge.ts";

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
  it("does not report ready or fullscreen until the host confirms docked", () => {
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
        docked: false,
        hostDetail: "placement_mismatch",
      }),
    ).toBe("connected");
    expect(
      deriveViewportState({
        activePid: 4242,
        mode: "inline",
        docked: true,
        hostDetail: "viewport_ready",
      }),
    ).toBe("viewport_ready");
    expect(
      deriveViewportState({
        activePid: 4242,
        mode: "fullscreen",
        docked: true,
        hostDetail: "input_active",
      }),
    ).toBe("fullscreen");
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
        hostTitleHint: "素描场景",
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
