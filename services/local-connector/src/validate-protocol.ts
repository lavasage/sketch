/**
 * 协议一致性校验：把真实连接器的每一份响应回喂机读定义。
 *
 * 各版样例按自己的机读定义校验。v0.3 增量复用 v0.2 的通用定义。
 *
 * 用法：node src/validate-protocol.ts
 * 兼容 Node 24 的类型剥离，不需要构建，也不引入新依赖（JSON Schema 校验用联调树里
 * 已存在的 ajv 6；找不到时直接报错退出，不会静默跳过）。
 */

import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { Connector } from "./connector.ts";

const repoRoot = join(import.meta.dirname, "..", "..", "..");
const docsDir = join(repoRoot, "docs", "local-blender");
const schemaFiles = {
  "0.1": join(docsDir, "schema-v0.1.json"),
  "0.2": join(docsDir, "schema-v0.2.json"),
  "0.3": join(docsDir, "schema-v0.3.json"),
} as const;
type ProtocolDoc = keyof typeof schemaFiles;

interface ExampleCase {
  name: string;
  request?: { method?: string; path?: string; definition?: string; body?: unknown };
  response: { status: number; definition?: string; body?: unknown };
}

interface Validator {
  (value: unknown): boolean;
  errors?: unknown;
}

interface AjvLike {
  addSchema(schema: object): void;
  getSchema(reference: string): Validator | undefined;
}

async function loadAjv(): Promise<new (options: object) => AjvLike> {
  const { createRequire } = await import("node:module");
  const { readdir } = await import("node:fs/promises");
  const store = join(repoRoot, "node_modules", ".pnpm");
  const entries = await readdir(store).catch(() => [] as string[]);
  const candidates = entries.filter((entry) => /^ajv@6\./.test(entry)).sort();
  const chosen = candidates[candidates.length - 1];
  if (!chosen) {
    throw new Error("找不到联调树里的 ajv 6，无法做 schema 校验；请先 pnpm install。");
  }
  const entry = join(store, chosen, "node_modules", "ajv", "lib", "ajv.js");
  const require = createRequire(entry);
  return require(entry) as new (options: object) => AjvLike;
}

/** 造一个结构上成立的灰度 PNG：连接器只读 IHDR 尺寸，不解码内容。 */
function grayPng(width: number, height: number): Buffer {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(25);
  ihdr.writeUInt32BE(13, 0);
  ihdr.write("IHDR", 4, "ascii");
  ihdr.writeUInt32BE(width, 8);
  ihdr.writeUInt32BE(height, 12);
  ihdr[16] = 8; // 位深
  ihdr[17] = 0; // 灰度
  const iend = Buffer.alloc(12);
  iend.write("IEND", 4, "ascii");
  return Buffer.concat([signature, ihdr, iend]);
}

async function main(): Promise<void> {
  const Ajv = await loadAjv();
  const schemas = {} as Record<ProtocolDoc, { $id: string; definitions: Record<string, object> }>;
  const ajvs = {} as Record<ProtocolDoc, AjvLike>;
  for (const [version, path] of Object.entries(schemaFiles) as [ProtocolDoc, string][]) {
    const schema = JSON.parse(await readFile(path, "utf8")) as {
      $id: string;
      definitions: Record<string, object>;
    };
    schemas[version] = schema;
  }
  for (const version of Object.keys(schemas) as ProtocolDoc[]) {
    const ajv = new Ajv({ allErrors: true, schemaId: "auto" });
    if (version === "0.3") ajv.addSchema(schemas["0.2"]);
    if (version === "0.2") ajv.addSchema(schemas["0.3"]);
    ajv.addSchema(schemas[version]);
    ajvs[version] = ajv;
  }

  const compiled = new Map<string, Validator>();
  function validator(version: ProtocolDoc, definition: string): Validator {
    const key = `${version}:${definition}`;
    const cached = compiled.get(key);
    if (cached) return cached;
    const schema = schemas[version];
    if (!(definition in schema.definitions)) {
      throw new Error(`schema ${version} 里没有 ${definition}`);
    }
    const found = ajvs[version].getSchema(`${schema.$id}#/definitions/${definition}`);
    if (!found) throw new Error(`无法编译 ${version} 的 ${definition}`);
    compiled.set(key, found);
    return found;
  }

  let checked = 0;
  const failures: string[] = [];

  async function check(
    label: string,
    definition: string,
    response: Response,
    version: ProtocolDoc = "0.2",
  ): Promise<unknown> {
    const text = await response.text();
    const body = text.length > 0 ? JSON.parse(text) : {};
    const validate = validator(version, definition);
    checked += 1;
    if (!validate(body)) {
      failures.push(
        `${label} (${definition}, ${version}) 不符合 schema：${JSON.stringify(validate.errors)} 响应：${text.slice(0, 200)}`,
      );
    }
    return body;
  }

  // 先确认文档里的样例本身是自洽的（条数随 examples 增长，不写死）。
  const casesByVersion = new Map<ProtocolDoc, ExampleCase[]>();
  for (const version of Object.keys(schemaFiles) as ProtocolDoc[]) {
    const file = `examples-v${version}.json`;
    const examples = JSON.parse(await readFile(join(docsDir, file), "utf8")) as {
      cases: ExampleCase[];
    };
    casesByVersion.set(version, examples.cases);
    for (const item of examples.cases) {
      for (const payload of [item.request, item.response]) {
        const definition = payload?.definition;
        // 取图返回二进制 PNG，样例里没有 JSON 体。
        if (!definition) continue;
        const validate = validator(version, definition);
        if (!validate(payload.body ?? {})) {
          failures.push(
            `样例 ${file} / ${item.name} 的 ${definition} 不符合 ${version} schema：${JSON.stringify(validate.errors)}`,
          );
        }
        checked += 1;
      }
    }
  }

  // 校验结业归档协议的渲染文件与工程文件必须成对出现。
  const creation = JSON.parse(await readFile(join(docsDir, "creation-wire-v0.3.json"), "utf8")) as {
    command: { creationProjectPath?: string };
    receipt: { result: { creationDigests?: { render: string; project: string } } };
    homework: { creation: { renderUrl: string; projectUrl?: string } };
  };
  function creationCase(definition: string, payload: unknown, expected = true, version: ProtocolDoc = "0.3") {
    const validate = validator(version, definition);
    checked += 1;
    if (validate(payload) !== expected) {
      failures.push(`结业样本 ${definition} 应为 ${expected}：${JSON.stringify(validate.errors)}`);
    }
  }
  creationCase("extensionCommand", creation.command);
  creationCase("creationFinalReceipt", creation.receipt);
  creationCase("homework", creation.homework);
  const archive = {
    homeworkId: "199662ee-65c3-432e-ace2-f77d06a53ed0",
    commandId: "199662ee-65c3-432e-ace2-f77d06a53ed0",
    lessonId: "creation-01", stepId: "submit", score: 1, passed: true,
  };
  const statement = { theme: "午后", reflection: "我用斜光留住桌角的长影。", selfAssessment: ["贴合所选主题"] };
  const archiveCase = (data: Record<string, unknown>, expected: boolean) =>
    creationCase("homeworkArchiveRequest", { ...archive, creation: data }, expected, "0.2");
  archiveCase(statement, true);
  creationCase("homeworkArchiveRequest", archive, false, "0.2");
  for (const field of Object.keys(statement)) {
    const partial: Record<string, unknown> = { ...statement };
    delete partial[field];
    archiveCase(partial, false);
  }
  for (const choices of [[], ["未知项"], ["贴合所选主题", "贴合所选主题"]]) {
    archiveCase({ ...statement, selfAssessment: choices }, false);
  }
  const partialCommand = structuredClone(creation.command);
  delete partialCommand.creationProjectPath;
  creationCase("extensionCommand", partialCommand, false);
  const partialReceipt = structuredClone(creation.receipt);
  delete partialReceipt.result.creationDigests;
  creationCase("creationFinalReceipt", partialReceipt, false);
  const damagedDigest = structuredClone(creation.receipt);
  damagedDigest.result.creationDigests!.render = "truncated";
  creationCase("creationFinalReceipt", damagedDigest, false);
  const partialWork = structuredClone(creation.homework);
  delete partialWork.creation.projectUrl;
  creationCase("homework", partialWork, false);

  const root = await mkdtemp(join(tmpdir(), "sketch-protocol-"));
  const dataDir = join(root, "data");
  const templatesDir = join(root, "templates");
  await mkdir(templatesDir, { recursive: true });
  await writeFile(join(templatesDir, "light.blend"), "stub");
  await writeFile(join(templatesDir, "volume.blend"), "stub");

  const connector = await Connector.open({
    dataDir,
    webRoot: join(repoRoot, "apps", "web", "dist"),
    templatesDir,
    blenderPath: "C:\\Program Files\\Blender Foundation\\Blender 4.5\\blender.exe",
    hooks: {
      probeBlender: async () => "4.5.16",
      launchBlender: async () => ({ pid: 4242, exited: new Promise<void>(() => undefined) }),
      pickBlender: async () => null,
    },
  });
  const port = await connector.listen(Number(process.env.SKETCH_PROTOCOL_PORT ?? 0));
  const base = `http://127.0.0.1:${port}`;
  const api = `${base}/local-blender/v1`;
  let cookie = "";
  let bearer = "";
  const instanceId = "11111111-1111-4111-8111-111111111111";

  async function call(method: string, path: string, body?: unknown): Promise<Response> {
    const headers: Record<string, string> = { origin: base };
    if (cookie) headers["cookie"] = cookie;
    if (bearer) headers["authorization"] = `Bearer ${bearer}`;
    if (body !== undefined) headers["content-type"] = "application/json";
    const response = await fetch(`${api}${path}`, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const setCookie = response.headers.get("set-cookie");
    if (setCookie) cookie = setCookie.split(";")[0] ?? "";
    return response;
  }

  try {
    await check("建立会话", "browserSession", await call("POST", "/browser/session", {}));
    for (const item of casesByVersion.get("0.3") ?? []) {
      const { request, response } = item;
      if (!request?.method || !request.path || !response.definition) continue;
      const actual = await call(
        request.method,
        request.path.replace("/local-blender/v1", ""),
        request.body,
      );
      if (actual.status !== response.status) {
        failures.push(`v0.3 实际 ${item.name} 回 ${actual.status}，预期 ${response.status}`);
      }
      await check(item.name, response.definition, actual, "0.3");
    }
    await check("初始状态", "status", await call("GET", "/status"));
    const pairing = (await check(
      "生成配对码",
      "pairingCode",
      await call("POST", "/pairing-codes", {}),
    )) as {
      code: string;
    };
    const paired = (await check(
      "扩展配对",
      "extensionPairResponse",
      await fetch(`${api}/extension/pair`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          protocolVersion: "0.1",
          instanceId,
          code: pairing.code,
          blenderVersion: "4.5.16",
        }),
      }),
    )) as { accessToken: string };
    bearer = paired.accessToken;

    const attempt = (await check(
      "创建练习",
      "attempt",
      await call("POST", "/attempts", {
        requestId: "22222222-2222-4222-8222-222222222222",
        templateId: "light",
      }),
    )) as { attemptId: string; sessionId: string };
    const attemptPath = `/attempts/${attempt.attemptId}`;

    await check(
      "排队打开",
      "command",
      await call("POST", `${attemptPath}/commands`, {
        commandId: "33333333-3333-4333-8333-333333333333",
        type: "open_exercise",
      }),
    );
    await check("等待扩展时的状态", "status", await call("GET", "/status"));

    const polled = (await check(
      "扩展取指令",
      "extensionPollResponse",
      await call("POST", "/extension/poll", {
        protocolVersion: "0.1",
        instanceId,
        document: { path: null, template: null, protectsPersonalWork: true },
      }),
    )) as { command: { commandId: string; leaseId: string; exercisePath: string } };

    const document = {
      protectsPersonalWork: true,
      path: polled.command.exercisePath,
      template: { templateId: "light", templateVersion: 1 },
    };
    const snapshot = {
      sessionId: attempt.sessionId,
      attemptId: attempt.attemptId,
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
    await check(
      "打开回执",
      "accepted",
      await call("POST", "/extension/receipts", {
        protocolVersion: "0.1",
        instanceId,
        sessionId: attempt.sessionId,
        attemptId: attempt.attemptId,
        templateId: "light",
        templateVersion: 1,
        commandId: polled.command.commandId,
        leaseId: polled.command.leaseId,
        document,
        type: "open_exercise",
        outcome: "succeeded",
        result: { snapshot },
      }),
    );
    await check("已连接状态", "status", await call("GET", "/status"));

    const selectId = "44444444-4444-4444-8444-444444444444";
    await check(
      "排队定位主光",
      "command",
      await call("POST", `${attemptPath}/commands`, {
        commandId: selectId,
        type: "select_key_light",
      }),
    );
    const selected = (await check(
      "取定位指令",
      "extensionPollResponse",
      await call("POST", "/extension/poll", {
        protocolVersion: "0.1",
        instanceId,
        document,
      }),
    )) as { command: { commandId: string; leaseId: string } };
    await check(
      "定位回执",
      "accepted",
      await call("POST", "/extension/receipts", {
        protocolVersion: "0.1",
        instanceId,
        sessionId: attempt.sessionId,
        attemptId: attempt.attemptId,
        templateId: "light",
        templateVersion: 1,
        commandId: selected.command.commandId,
        leaseId: selected.command.leaseId,
        document,
        type: "select_key_light",
        outcome: "succeeded",
        result: { selectedRole: "key-light" },
      }),
    );
    await check("定位结果", "command", await call("GET", `${attemptPath}/commands/${selectId}`));

    const readId = "55555555-5555-4555-8555-555555555555";
    await check(
      "排队读场景",
      "command",
      await call("POST", `${attemptPath}/commands`, {
        commandId: readId,
        type: "read_scene",
      }),
    );
    const read = (await check(
      "取读场景指令",
      "extensionPollResponse",
      await call("POST", "/extension/poll", { protocolVersion: "0.1", instanceId, document }),
    )) as { command: { commandId: string; leaseId: string } };
    const movedSnapshot = {
      ...snapshot,
      capturedAt: new Date().toISOString(),
      objects: {
        ...snapshot.objects,
        "key-light": { ...snapshot.objects["key-light"], location: [2, -3.2, 4.9] },
      },
    };
    await check(
      "读场景回执",
      "accepted",
      await call("POST", "/extension/receipts", {
        protocolVersion: "0.1",
        instanceId,
        sessionId: attempt.sessionId,
        attemptId: attempt.attemptId,
        templateId: "light",
        templateVersion: 1,
        commandId: read.command.commandId,
        leaseId: read.command.leaseId,
        document,
        type: "read_scene",
        outcome: "succeeded",
        result: { snapshot: movedSnapshot },
      }),
    );
    await check("读场景结果", "command", await call("GET", `${attemptPath}/commands/${readId}`));

    // 检查画面回传：指令带 framePath，回执带 frame，列表与取图拿到同一张 PNG。
    const frameId = "99999999-9999-4999-8999-999999999999";
    await check(
      "排队带图检查",
      "command",
      await call("POST", `${attemptPath}/commands`, { commandId: frameId, type: "read_scene" }),
    );
    const framing = (await check(
      "取带图检查指令",
      "extensionPollResponse",
      await call("POST", "/extension/poll", { protocolVersion: "0.2", instanceId, document }),
    )) as { command: { commandId: string; leaseId: string; framePath?: string } };
    const framePath = framing.command.framePath ?? "";
    if (!framePath.endsWith(".png")) failures.push("read_scene 指令没有带上 .png 的 framePath。");
    const png = grayPng(1200, 675);
    if (framePath) {
      await mkdir(join(framePath, ".."), { recursive: true });
      await writeFile(framePath, png);
    }
    await check(
      "带图检查回执",
      "accepted",
      await call("POST", "/extension/receipts", {
        protocolVersion: "0.2",
        instanceId,
        sessionId: attempt.sessionId,
        attemptId: attempt.attemptId,
        templateId: "light",
        templateVersion: 1,
        commandId: framing.command.commandId,
        leaseId: framing.command.leaseId,
        document,
        type: "read_scene",
        outcome: "succeeded",
        result: {
          snapshot: { ...movedSnapshot, capturedAt: new Date().toISOString() },
          frame: { path: framePath, width: 1200, height: 675, bytes: png.length, captureMs: 240 },
        },
      }),
    );
    const listed = (await check(
      "画面列表",
      "attemptFrames",
      await call("GET", `${attemptPath}/frames`),
    )) as { frames: { commandId: string; url: string; width: number; height: number }[] };
    const stored = listed.frames.find((item) => item.commandId === framing.command.commandId);
    if (!stored) failures.push("回执收下的画面没有出现在列表里。");
    else if (stored.width !== 1200 || stored.height !== 675) {
      failures.push(`画面尺寸应为 1200 × 675，实际 ${stored.width} × ${stored.height}。`);
    }
    const image = await fetch(`${base}${stored?.url ?? "/missing.png"}`, { headers: { cookie } });
    const imageBytes = Buffer.from(await image.arrayBuffer());
    if (image.status !== 200 || image.headers.get("content-type") !== "image/png") {
      failures.push(
        `取画面应回 image/png 200，实际 ${image.status} ${image.headers.get("content-type")}。`,
      );
    } else if (imageBytes.length !== png.length) {
      failures.push(`取回的画面字节数与落盘不一致：${imageBytes.length} ≠ ${png.length}。`);
    }
    checked += 1;

    // 作业归档（第 7 节）：先认回执再找图；同一 ID 幂等；缺图与错关卡都验一遍。
    const homeworkId = "a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1";
    const archived = (await check(
      "归档作业",
      "homework",
      await call("POST", `${attemptPath}/homework`, {
        homeworkId,
        commandId: framing.command.commandId,
        lessonId: "light-01-shadow-tile",
        score: 0.8,
        stars: 2,
        passed: true,
      }),
    )) as { homeworkId: string; imageState: string; savedAt: string };
    if (archived.imageState !== "ready") {
      failures.push(`归档后画面状态应为 ready，实际 ${archived.imageState}。`);
    }
    const replayed = (await check(
      "重发同一作业号",
      "homework",
      await call("POST", `${attemptPath}/homework`, {
        homeworkId,
        commandId: framing.command.commandId,
        lessonId: "light-01-shadow-tile",
        score: 0.8,
        stars: 2,
        passed: true,
      }),
    )) as { savedAt: string };
    if (replayed.savedAt !== archived.savedAt) failures.push("同一作业号重试没有回同一条作业。");

    await check("按练习列作业", "homeworkList", await call("GET", `${attemptPath}/homework`));
    await check(
      "按关卡列作业",
      "homeworkList",
      await call("GET", "/homework?lessonId=light-01-shadow-tile"),
    );
    await check("作业详情", "homework", await call("GET", `/homework/${homeworkId}`));
    const homeworkImage = await fetch(`${base}/local-blender/v1/homework/${homeworkId}/image.png`, {
      headers: { cookie },
    });
    const homeworkBytes = Buffer.from(await homeworkImage.arrayBuffer());
    if (homeworkImage.status !== 200 || homeworkBytes.length !== png.length) {
      failures.push(
        `作业取图应回 200 且与检查图同字节，实际 ${homeworkImage.status}、${homeworkBytes.length} 字节。`,
      );
    }
    checked += 1;

    // 合法缺图：没出图的检查也建档，成绩保留、图状态 missing。
    const missingCheckId = "b2b2b2b2-b2b2-4b2b-8b2b-b2b2b2b2b2b2";
    await check(
      "排队无图检查",
      "command",
      await call("POST", `${attemptPath}/commands`, {
        commandId: missingCheckId,
        type: "read_scene",
      }),
    );
    const noFrame = (await check(
      "取无图检查指令",
      "extensionPollResponse",
      await call("POST", "/extension/poll", { protocolVersion: "0.2", instanceId, document }),
    )) as { command: { commandId: string; leaseId: string } };
    await check(
      "无图检查回执",
      "accepted",
      await call("POST", "/extension/receipts", {
        protocolVersion: "0.2",
        instanceId,
        sessionId: attempt.sessionId,
        attemptId: attempt.attemptId,
        templateId: "light",
        templateVersion: 1,
        commandId: noFrame.command.commandId,
        leaseId: noFrame.command.leaseId,
        document,
        type: "read_scene",
        outcome: "succeeded",
        result: { snapshot: { ...movedSnapshot, capturedAt: new Date().toISOString() } },
      }),
    );
    const missingId = "b3b3b3b3-b3b3-4b3b-8b3b-b3b3b3b3b3b3";
    const missing = (await check(
      "归档缺图作业",
      "homework",
      await call("POST", `${attemptPath}/homework`, {
        homeworkId: missingId,
        commandId: noFrame.command.commandId,
        lessonId: "light-01-shadow-tile",
        score: 0.35,
        passed: false,
      }),
    )) as { imageState: string; image: unknown };
    if (missing.imageState !== "missing" || missing.image !== null) {
      failures.push(`缺图作业应标 missing 且 image 为 null，实际 ${missing.imageState}。`);
    }
    await check(
      "缺图作业取图",
      "errorResponse",
      await call("GET", `/homework/${missingId}/image.png`),
    );

    // 错关卡：画室的作业不能挂到明暗关。
    await check(
      "错关卡拒绝归档",
      "errorResponse",
      await call("POST", `${attemptPath}/homework`, {
        homeworkId: "c3c3c3c3-c3c3-4c3c-8c3c-c3c3c3c3c3c3",
        commandId: noFrame.command.commandId,
        lessonId: "studio-01-walk-around",
        score: 1,
        passed: true,
      }),
    );

    // ---------------------------------------------------------- 第 8 节：会话归属与重配
    const sessionA = "aaaaaaa1-0000-4000-8aaa-aaaaaaaaaaaa";
    const sessionB = "bbbbbbb2-0000-4000-8bbb-bbbbbbbbbbbb";
    const identityOf = (session: string): Record<string, string> => ({
      extensionSession: session,
      addonVersion: "0.2.4",
    });
    const staleToken = bearer;

    const rotatedCode = (await check(
      "在线发码即重配",
      "pairingCode",
      await call("POST", "/pairing-codes", {}),
    )) as { code: string; rotated?: boolean };
    if (rotatedCode.rotated !== true) failures.push("在线重配没有标 rotated。");

    await check(
      "旧凭据当场失效",
      "errorResponse",
      await fetch(`${api}/extension/poll`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${staleToken}` },
        body: JSON.stringify({
          protocolVersion: "0.2",
          instanceId,
          ...identityOf(sessionA),
          document,
        }),
      }),
    );

    const rePaired = await fetch(`${api}/extension/pair`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        protocolVersion: "0.2",
        instanceId,
        code: rotatedCode.code,
        blenderVersion: "4.5.16",
        ...identityOf(sessionA),
      }),
    });
    // check() 会把响应体读掉，先把令牌取出来。
    const rePairedBody = (await rePaired.clone().json()) as { accessToken: string };
    await check("新窗口兑换短码", "extensionPairResponse", rePaired);
    bearer = rePairedBody.accessToken;

    const otherWindow = (await check(
      "非目标窗口被接管",
      "extensionPollResponse",
      await fetch(`${api}/extension/poll`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${bearer}`,
        },
        body: JSON.stringify({
          protocolVersion: "0.2",
          instanceId,
          ...identityOf(sessionB),
          document,
        }),
      }),
    )) as { superseded?: boolean; command: unknown };
    if (otherWindow.superseded !== true || otherWindow.command !== null) {
      failures.push("非目标窗口应当 superseded 且拿不到指令。");
    }

    const targetWindow = (await check(
      "目标窗口取指令",
      "extensionPollResponse",
      await call("POST", "/extension/poll", {
        protocolVersion: "0.2",
        instanceId,
        ...identityOf(sessionA),
        document,
      }),
    )) as { superseded?: boolean };
    if (targetWindow.superseded !== false) failures.push("目标窗口被误判为接管。");

    const boundary = (await check("状态带目标与冲突", "status", await call("GET", "/status"))) as {
      commands?: string[];
      extension: { target: { sessionId: string; captureView: boolean } | null; conflict: unknown };
    };
    if (!boundary.commands?.includes("capture_view")) failures.push("状态没列出连接器支持的指令。");
    if (boundary.extension.target?.sessionId !== sessionA) failures.push("状态里的目标窗口不对。");
    if (boundary.extension.target?.captureView !== true) failures.push("目标应当被认可能拍。");

    // 非目标回执：先排一条读场景、由目标取走，再用另一扇窗口回执。
    const boundaryId = "d4d4d4d4-d4d4-4d4d-8d4d-d4d4d4d4d4d4";
    await call("POST", `${attemptPath}/commands`, { commandId: boundaryId, type: "read_scene" });
    const taken = (await check(
      "目标取走读场景",
      "extensionPollResponse",
      await call("POST", "/extension/poll", {
        protocolVersion: "0.2",
        instanceId,
        ...identityOf(sessionA),
        document,
      }),
    )) as { command: { commandId: string; leaseId: string } };
    await check(
      "非目标回执被拒",
      "errorResponse",
      await fetch(`${api}/extension/receipts`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${bearer}` },
        body: JSON.stringify({
          protocolVersion: "0.2",
          instanceId,
          ...identityOf(sessionB),
          sessionId: attempt.sessionId,
          attemptId: attempt.attemptId,
          templateId: "light",
          templateVersion: 1,
          commandId: taken.command.commandId,
          leaseId: taken.command.leaseId,
          type: "read_scene",
          outcome: "succeeded",
          document,
          result: { snapshot: { ...movedSnapshot, capturedAt: new Date().toISOString() } },
        }),
      }),
    );
    // 目标补上回执，把这条指令收干净。
    await check(
      "目标回执收下",
      "accepted",
      await call("POST", "/extension/receipts", {
        protocolVersion: "0.2",
        instanceId,
        ...identityOf(sessionA),
        sessionId: attempt.sessionId,
        attemptId: attempt.attemptId,
        templateId: "light",
        templateVersion: 1,
        commandId: taken.command.commandId,
        leaseId: taken.command.leaseId,
        type: "read_scene",
        outcome: "succeeded",
        document,
        result: { snapshot: { ...movedSnapshot, capturedAt: new Date().toISOString() } },
      }),
    );

    const submitId = "66666666-6666-4666-8666-666666666666";
    await check(
      "排队提交",
      "command",
      await call("POST", `${attemptPath}/submissions`, {
        commandId: submitId,
        explanation: "主光移到右侧，投影向左侧延伸。",
      }),
    );
    const saving = (await check(
      "取保存指令",
      "extensionPollResponse",
      await call("POST", "/extension/poll", {
        protocolVersion: "0.2",
        instanceId,
        ...identityOf(sessionA),
        document,
      }),
    )) as { command: { commandId: string; leaseId: string; artifactPath: string } };
    await writeFile(saving.command.artifactPath, "saved");
    await check(
      "提交回执",
      "accepted",
      await call("POST", "/extension/receipts", {
        protocolVersion: "0.2",
        instanceId,
        ...identityOf(sessionA),
        sessionId: attempt.sessionId,
        attemptId: attempt.attemptId,
        templateId: "light",
        templateVersion: 1,
        commandId: saving.command.commandId,
        leaseId: saving.command.leaseId,
        document,
        type: "save_submission",
        outcome: "succeeded",
        result: { snapshot: { ...movedSnapshot, capturedAt: new Date().toISOString() } },
      }),
    );
    const submitted = (await check(
      "提交结果",
      "command",
      await call("GET", `${attemptPath}/commands/${submitId}`),
    )) as {
      result: { submissionId: string };
    };
    await check("已提交状态", "attempt", await call("GET", attemptPath));
    await check("提交列表", "submissionList", await call("GET", "/submissions"));
    await check(
      "提交详情",
      "submission",
      await call("GET", `/submissions/${submitted.result.submissionId}`),
    );
    await check(
      "按关卡过滤提交",
      "submissionList",
      await call("GET", "/submissions?lessonId=light-01-shadow-tile"),
    );
    await check("未知关卡拒绝", "errorResponse", await call("GET", "/submissions?lessonId=volume"));

    // 重开：指向当前练习才成功，旧练习与提交继续可读。
    const restarted = (await check(
      "重开练习",
      "attempt",
      await call("POST", "/attempts", {
        requestId: "44444444-4444-4444-8444-444444444444",
        templateId: "light",
        restartFromAttemptId: attempt.attemptId,
      }),
    )) as { attemptId: string };
    if (restarted.attemptId === attempt.attemptId) failures.push("重开没有创建新的个人副本。");
    await check(
      "过期重开被拒",
      "errorResponse",
      await call("POST", "/attempts", {
        requestId: "55555555-5555-4555-8555-555555555555",
        templateId: "light",
        restartFromAttemptId: attempt.attemptId,
      }),
    );

    // 反例：跨站、未配对、任意命令、任意路径。
    const crossOrigin = await fetch(`${api}${attemptPath}/commands`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://evil.example", cookie },
      body: JSON.stringify({
        commandId: "77777777-7777-4777-8777-777777777777",
        type: "read_scene",
      }),
    });
    await check("跨站拒绝", "errorResponse", crossOrigin);

    const unknown = await call("POST", `${attemptPath}/commands`, {
      commandId: "88888888-8888-4888-8888-888888888888",
      type: "delete_everything",
    });
    await check("非白名单命令", "errorResponse", unknown);

    const unpaired = await fetch(`${api}/extension/poll`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer wrong-token-wrong-token-wrong-token-123",
      },
      body: JSON.stringify({
        protocolVersion: "0.1",
        instanceId,
        document: { path: null, template: null },
      }),
    });
    await check("未配对扩展", "errorResponse", unpaired);

    // 第 9 节现场：显式启动发一次性码、桌面窗口接入即选定、换窗不带 confirm 被拒。
    const launched = (await check(
      "显式启动",
      "classroomLaunch",
      await call("POST", "/setup/blender-launch", {}),
    )) as { pairingCode: string; pairingCodeExpiresAt: string };
    if (!/^[0-9]{6}$/.test(launched.pairingCode)) {
      failures.push("显式启动没有给出六位一次性码。");
    }
    const waiting = (await check("等选窗口", "status", await call("GET", "/status"))) as {
      extension: { selection: { state: string; sessionId: string | null } };
    };
    if (waiting.extension.selection.state !== "waiting") {
      failures.push(`显式启动后应显示 waiting，实际 ${waiting.extension.selection.state}。`);
    }
    const openWhileWaiting = (await check(
      "待选时开练被拒",
      "errorResponse",
      await call("POST", `${attemptPath}/commands`, {
        commandId: "12121212-1212-4121-8121-121212121212",
        type: "open_exercise",
      }),
    )) as { error: { code: string } };
    if (openWhileWaiting.error.code !== "selection_required") {
      failures.push(`待选时开练应回 selection_required，实际 ${openWhileWaiting.error.code}。`);
    }

    const attach = (session: string, confirm: boolean) =>
      fetch(`${api}/extension/attach`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          protocolVersion: "0.2",
          instanceId,
          extensionSession: session,
          addonVersion: "0.2.6",
          blenderVersion: "4.5.16",
          document: { path: null, template: null },
          confirm,
        }),
      });

    const desktop = "ccccccc3-0000-4000-8000-000000000003";
    const attached = (await check(
      "接入此窗口",
      "extensionAttachResponse",
      await attach(desktop, false),
    )) as {
      accessToken: string;
      selected: { state: string; sessionId: string | null; captureView: boolean };
    };
    if (attached.selected.state !== "selected_online" || attached.selected.sessionId !== desktop) {
      failures.push("接入后没有把这扇窗口设成选定窗口。");
    }

    // 第二扇窗口不确认就接入：409，并带回当前选定摘要。
    const other = "ddddddd4-0000-4000-8000-000000000004";
    await check("换窗要确认", "selectionConflict", await attach(other, false));
    const switched = (await check(
      "确认换窗",
      "extensionAttachResponse",
      await attach(other, true),
    )) as {
      selected: { sessionId: string | null };
    };
    if (switched.selected.sessionId !== other) failures.push("确认后没有把选定切到新窗口。");

    // 换窗后旧窗口只是候选：还能轮询，但拿不到指令。
    const oldPoll = await fetch(`${api}/extension/poll`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${attached.accessToken}`,
      },
      body: JSON.stringify({
        protocolVersion: "0.2",
        instanceId,
        extensionSession: desktop,
        addonVersion: "0.2.6",
        document: { path: null, template: null },
      }),
    });
    const oldBody = (await check("旧窗口照常轮询", "extensionPollResponse", oldPoll)) as {
      command: unknown;
      superseded: boolean;
    };
    if (oldBody.superseded !== true || oldBody.command !== null) {
      failures.push("换窗后旧窗口没有被降级成候选。");
    }

    const afterSwitch = (await check("换窗后状态", "status", await call("GET", "/status"))) as {
      extension: { selection: { sessionId: string | null }; candidates: { sessionId: string }[] };
    };
    if (afterSwitch.extension.selection.sessionId !== other) {
      failures.push("换窗后状态里的 selection 不是新窗口。");
    }
    if (!afterSwitch.extension.candidates.some((item) => item.sessionId === desktop)) {
      failures.push("换窗后旧窗口没有出现在 candidates 里。");
    }

    const exercise = await stat(
      join(dataDir, "student-cache", "attempts", attempt.attemptId, "exercise.blend"),
    );
    if (!exercise.isFile()) failures.push("练习副本没有落在数据目录里。");
  } finally {
    await connector.close();
    await rm(root, { recursive: true, force: true });
  }

  console.log(`schema 校验：${checked} 份载荷，${failures.length} 处不一致`);
  for (const failure of failures) console.log(` - ${failure}`);
  if (failures.length > 0) process.exitCode = 1;
}

await main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
