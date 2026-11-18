/**
 * 实机校验：真实 blender.exe + 真实课程构建产物，连接器按协议走一遍。
 *
 * 用法（Git Bash，先设好 Node 24 的 PATH）：
 *   node scripts/check-real-blender.ts
 *
 * 验证的是「进程启动 ≠ 练习已打开」这条验收：
 *   unconfigured → ready → starting → running（此时仍 opening）
 *   → 扩展回执 → connected → 关掉 Blender → disconnected
 *
 * 扩展本身属于 P0-24，这里用脚本扮演扩展，只走协议，不碰 bpy。
 */

import { spawn } from "node:child_process";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { Connector } from "../src/connector.ts";

const repoRoot = join(import.meta.dirname, "..", "..", "..");
const blenderPath =
  process.env["BLENDER_EXE"] ??
  "E:/Sage/Environment/Sketch/Blender/blender-4.5.16-windows-x64/blender.exe";
/** 自检另占端口，不碰 47821 上正在跑的演示进程。 */
const port = Number(process.env["SKETCH_LOCAL_PORT"] ?? "5199");
const instanceId = "99999999-9999-4999-8999-999999999999";

interface StatusView {
  blender: { state: string; version: string | null };
  extension: { state: string };
  attempt: { state: string } | null;
}

/**
 * 只结束命令行里带本次练习绝对路径的 Blender，
 * 学生自己开着的 Blender 不会因为同名而受影响。
 */
async function stopBlenderFor(exercisePath: string): Promise<number[]> {
  const windowsPath = exercisePath.replaceAll("/", "\\").replaceAll("'", "''");
  const script = [
    "$pattern = '*" + windowsPath + "*'",
    "$hits = Get-CimInstance Win32_Process -Filter \"Name='blender.exe'\" | Where-Object { $_.CommandLine -like $pattern }",
    "foreach ($hit in $hits) { Stop-Process -Id $hit.ProcessId -Force -ErrorAction SilentlyContinue; Write-Output $hit.ProcessId }",
  ].join("; ");
  const killer = spawn("powershell.exe", ["-NoProfile", "-Command", script], {
    stdio: ["ignore", "pipe", "ignore"],
  });
  let output = "";
  killer.stdout?.setEncoding("utf8");
  killer.stdout?.on("data", (chunk: string) => {
    output += chunk;
  });
  await new Promise<void>((done) => killer.on("close", () => done()));
  return output
    .split(/\r?\n/)
    .map((line) => Number(line.trim()))
    .filter((pid) => Number.isInteger(pid) && pid > 0);
}

async function waitFor<T>(
  label: string,
  probe: () => Promise<T | null>,
  timeoutMs = 40_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await probe();
    if (value !== null) return value;
    await new Promise((done) => setTimeout(done, 400));
  }
  throw new Error(`等待超时：${label}`);
}

async function main(): Promise<void> {
  const steps: string[] = [];
  const record = (name: string, detail: string) => {
    steps.push(`${name}：${detail}`);
    console.log(`- ${name}：${detail}`);
  };

  const dataDir = await mkdtemp(join(tmpdir(), "sketch-real-blender-"));
  const webRoot = join(repoRoot, "apps", "web", "dist");
  const templatesDir = join(repoRoot, "apps", "web", "public", "blender-lessons");
  const indexInfo = await stat(join(webRoot, "index.html")).catch(() => null);
  if (indexInfo === null)
    throw new Error("课程构建产物不存在，先跑 pnpm --filter @sketch/web build。");

  const connector = await Connector.open({ dataDir, webRoot, templatesDir, blenderPath });
  const actualPort = await connector.listen(port);
  const base = `http://127.0.0.1:${actualPort}`;
  const api = `${base}/local-blender/v1`;
  console.log(`连接器：${base}`);

  let cookie = "";
  let bearer = "";

  async function browser<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = { origin: base };
    if (cookie) headers["cookie"] = cookie;
    if (body !== undefined) headers["content-type"] = "application/json";
    const response = await fetch(`${api}${path}`, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const setCookie = response.headers.get("set-cookie");
    if (setCookie) cookie = setCookie.split(";")[0] ?? "";
    return (await response.json()) as T;
  }

  async function extension(path: string, body: unknown): Promise<Record<string, unknown>> {
    const response = await fetch(`${api}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${bearer}` },
      body: JSON.stringify(body),
    });
    return (await response.json()) as Record<string, unknown>;
  }

  let exercisePath = "";

  try {
    await browser("POST", "/browser/session", {});
    const status0 = await browser<StatusView>("GET", "/status");
    record("初始状态", `blender=${status0.blender.state} version=${status0.blender.version}`);

    const pairing = await browser<{ code: string }>("POST", "/pairing-codes", {});
    const paired = (await fetch(`${api}/extension/pair`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        protocolVersion: "0.1",
        instanceId,
        code: pairing.code,
        blenderVersion: status0.blender.version,
      }),
    }).then((response) => response.json())) as { accessToken: string };
    bearer = paired.accessToken;
    record("扩展配对", `短码 ${pairing.code} → 凭据 ${bearer.length} 字符`);

    const created = await browser<{ attemptId: string; sessionId: string; state: string }>(
      "POST",
      "/attempts",
      { requestId: crypto.randomUUID(), templateId: "light" },
    );
    exercisePath = join(dataDir, "attempts", created.attemptId, "exercise.blend");
    const copyBytes = (await stat(exercisePath)).size;
    const templateBytes = (await stat(join(templatesDir, "light-01-shadow-tile.blend"))).size;
    if (copyBytes !== templateBytes) throw new Error("个人副本与模板大小不一致。");
    record("创建个人副本", `${copyBytes} 字节 · state=${created.state}`);

    const requestedAt = Date.now();
    await browser("POST", `/attempts/${created.attemptId}/commands`, {
      commandId: crypto.randomUUID(),
      type: "open_exercise",
    });
    const running = await waitFor("真实 Blender 进程", async () => {
      const status = await browser<StatusView>("GET", "/status");
      return status.blender.state === "running" ? status : null;
    });
    record(
      "进程已启动",
      `${Date.now() - requestedAt}ms · blender=${running.blender.state} · attempt=${running.attempt?.state}`,
    );
    if (running.attempt?.state === "connected") {
      throw new Error("进程刚起来就被当成已连接，协议被绕过。");
    }

    const polled = (await extension("/extension/poll", {
      protocolVersion: "0.1",
      instanceId,
      document: { path: null, template: null },
    })) as { command: { commandId: string; leaseId: string; exercisePath: string } | null };
    if (!polled.command) throw new Error("扩展没有取到打开指令。");
    record("扩展取到指令", `exercisePath=${polled.command.exercisePath}`);

    const beforeReceipt = await browser<StatusView>("GET", "/status");
    record(
      "回执前",
      `extension=${beforeReceipt.extension.state} attempt=${beforeReceipt.attempt?.state}（进程在跑但仍不算已连接）`,
    );

    const snapshot = {
      sessionId: created.sessionId,
      attemptId: created.attemptId,
      templateId: "light",
      templateVersion: 1,
      capturedAt: new Date().toISOString(),
      objects: {
        "key-light": {
          location: [-3, -3.2, 4.9],
          rotationQuaternion: [1, 0, 0, 0],
          scale: [1, 1, 1],
        },
        "camera-main": {
          location: [1.3, -9.4, 4.3],
          rotationQuaternion: [1, 0, 0, 0],
          scale: [1, 1, 1],
        },
        "shape-cube": {
          location: [-2, 0.7, 0.8],
          rotationQuaternion: [1, 0, 0, 0],
          scale: [1, 1, 1],
        },
        "shape-sphere": {
          location: [0.55, 0.15, 1],
          rotationQuaternion: [1, 0, 0, 0],
          scale: [1, 1, 1],
        },
      },
    };
    await extension("/extension/receipts", {
      protocolVersion: "0.1",
      instanceId,
      sessionId: created.sessionId,
      attemptId: created.attemptId,
      templateId: "light",
      templateVersion: 1,
      commandId: polled.command.commandId,
      leaseId: polled.command.leaseId,
      document: {
        path: polled.command.exercisePath,
        template: { templateId: "light", templateVersion: 1 },
      },
      type: "open_exercise",
      outcome: "succeeded",
      result: { snapshot },
    });
    const connected = await browser<StatusView>("GET", "/status");
    if (connected.attempt?.state !== "connected") throw new Error("回执后没有进入 connected。");
    record("回执后", `attempt=${connected.attempt.state} extension=${connected.extension.state}`);

    const killed = await stopBlenderFor(exercisePath);
    record("结束真实 Blender", killed.length > 0 ? `pid=${killed.join(",")}` : "未找到本次进程");

    const afterClose = await waitFor(
      "关闭后的降级",
      async () => {
        const status = await browser<StatusView>("GET", "/status");
        return status.attempt?.state === "disconnected" ? status : null;
      },
      25_000,
    );
    record(
      "关闭 Blender 后",
      `blender=${afterClose.blender.state} extension=${afterClose.extension.state} attempt=${afterClose.attempt?.state}`,
    );

    const legacy = await fetch(`${base}/local-blender/volume`, {
      method: "POST",
      headers: { origin: base },
    });
    const legacyBody = (await legacy.json()) as { exerciseId?: string };
    record(
      "旧课程页入口",
      `POST /local-blender/volume → ${legacy.status} · ${legacyBody.exerciseId ?? ""}`,
    );
    if (legacyBody.exerciseId) {
      const killedLegacy = await stopBlenderFor(join(dataDir, "legacy", legacyBody.exerciseId));
      record(
        "结束旧入口的 Blender",
        killedLegacy.length > 0 ? `pid=${killedLegacy.join(",")}` : "未找到",
      );
    }

    const page = await fetch(`${base}/blender`);
    const html = await page.text();
    const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((match) => match[1]);
    const assetResults: string[] = [];
    for (const asset of assets) {
      const response = await fetch(`${base}${asset}`);
      assetResults.push(`${asset} → ${response.status} ${(await response.text()).length}B`);
    }
    const external = [...html.matchAll(/https?:\/\/(?!127\.0\.0\.1|localhost)[^"']+/g)].length;
    record("课程页", `/blender → ${page.status} · ${html.length}B · 外链 ${external} 处`);
    for (const line of assetResults) record("课程资源", line);
    if (external > 0) throw new Error("课程页引用了外部地址，断网时会缺资源。");
    if (assetResults.some((line) => !line.includes("→ 200"))) {
      throw new Error("课程页的资源没有全部由本机端口提供。");
    }
  } finally {
    if (exercisePath.length > 0) await stopBlenderFor(exercisePath);
    await connector.close();
    // Blender 退出后文件句柄可能还留一瞬，重试几次再放弃。
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const removed = await rm(dataDir, { recursive: true, force: true }).then(
        () => true,
        () => false,
      );
      if (removed) break;
      await new Promise((done) => setTimeout(done, 500));
    }
  }

  console.log("\n实测汇总：");
  for (const step of steps) console.log(`- ${step}`);
}

await main().catch((error: unknown) => {
  console.error(`实机校验失败：${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
