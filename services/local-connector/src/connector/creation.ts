import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import type { ServerResponse } from "node:http";
import { join } from "node:path";
import { crc32, inflateSync } from "node:zlib";
import { fail, type HomeworkBody, type Snapshot } from "../protocol.ts";
import type { CommandRecord, HomeworkRecord } from "../store.ts";
import { streamFile } from "./http.ts";
import { type ConnectorContext, studentCacheDir } from "./types.ts";

type FinishFiles = { render: string; project: string };
const prefix = "/local-blender/v1/homework/";

export function creationPaths(ctx: ConnectorContext, attemptId: string, commandId: string) {
  const dir = join(studentCacheDir(ctx), "creation", attemptId, commandId);
  return {
    creationRenderPath: join(dir, "final.png"),
    creationProjectPath: join(dir, "final.blend"),
  };
}

const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

async function readBounded(path: string, limit: number) {
  const info = await stat(path);
  if (!info.isFile() || info.size <= 0 || info.size > limit) throw new Error("invalid file size");
  return readFile(path);
}

const pngChannels = new Map([[0, 1], [2, 3], [4, 2], [6, 4]]);

/** Validate the grayscale, RGB and RGBA modes Blender offers in its PNG output settings. */
export function validCreationPng(
  file: Buffer,
  attemptId: string,
  commandId: string,
  aspect: number,
) {
  if (!Number.isFinite(aspect) || aspect <= 0) return false;
  if (!file.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))) return false;
  let width = 0,
    height = 0,
    bytesPerPixel = 0,
    ended = false;
  const compressed: Buffer[] = [];
  const tags = new Set<string>();
  for (let offset = 8; offset < file.length;) {
    if (offset + 12 > file.length) return false;
    const length = file.readUInt32BE(offset);
    const end = offset + 8 + length;
    if (end + 4 > file.length || crc32(file.subarray(offset + 4, end)) !== file.readUInt32BE(end))
      return false;
    const type = file.toString("ascii", offset + 4, offset + 8);
    const data = file.subarray(offset + 8, end);
    if (type === "IHDR") {
      if (offset !== 8 || length !== 13) return false;
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      const channels = pngChannels.get(data[9]!);
      bytesPerPixel = channels && (data[8] === 8 || data[8] === 16) ? (channels * data[8]) / 8 : 0;
      if (
        !bytesPerPixel ||
        data[10] ||
        data[11] ||
        data[12] ||
        Math.min(width, height) < 64 ||
        Math.max(width, height) > 4096 ||
        Math.abs(width / height - aspect) > 2 / height
      )
        return false;
    } else if (type === "tEXt") tags.add(data.toString("latin1"));
    else if (type === "IDAT") compressed.push(data);
    else if (type === "IEND") {
      ended = length === 0 && end + 4 === file.length;
      break;
    }
    offset = end + 4;
  }
  if (
    !ended ||
    !bytesPerPixel ||
    !compressed.length ||
    !tags.has("sketch_creation_attempt\0" + attemptId) ||
    !tags.has("sketch_creation_submission\0" + commandId)
  )
    return false;
  const stride = width * bytesPerPixel + 1;
  try {
    const rows = inflateSync(Buffer.concat(compressed), { maxOutputLength: height * stride });
    if (rows.length !== height * stride) return false;
    for (let at = 0; at < rows.length; at += stride) if (rows[at]! > 4) return false;
    return true;
  } catch {
    return false;
  }
}

/** Blender 4.5 uncompressed 64-bit little-endian file. Check block boundaries through ENDB. */
export function validCreationProject(file: Buffer, attemptId: string, commandId: string) {
  if (!/^BLENDER-v\d{3}$/.test(file.toString("ascii", 0, 12))) return false;
  let scene = false,
    dna = false;
  for (let offset = 12; offset + 24 <= file.length;) {
    const code = file.toString("latin1", offset, offset + 4);
    const length = file.readUInt32LE(offset + 4);
    const end = offset + 24 + length;
    if (end > file.length) return false;
    if (code === "SC\0\0" && length > 0) scene = true;
    if (code === "DNA1" && file.toString("ascii", offset + 24, offset + 28) === "SDNA") dna = true;
    if (code === "ENDB")
      return (
        scene &&
        dna &&
        length === 0 &&
        end === file.length &&
        [attemptId, commandId, "sketch_creation_attempt", "sketch_creation_submission"].every(
          (marker) => file.includes(marker),
        )
      );
    offset = end;
  }
  return false;
}

async function acceptFiles(
  ctx: ConnectorContext,
  command: CommandRecord,
  snapshot: Snapshot,
): Promise<FinishFiles> {
  const { attemptId, commandId } = command;
  const { creationRenderPath, creationProjectPath } = creationPaths(ctx, attemptId, commandId);
  const files = await Promise.all([
    readBounded(creationRenderPath, 64 * 1024 * 1024),
    readBounded(creationProjectPath, 512 * 1024 * 1024),
  ]).catch(() => null);
  if (
    !files ||
    !validCreationPng(
      files[0],
      attemptId,
      commandId,
      snapshot.cameras?.["camera-main"]?.aspect ?? NaN,
    ) ||
    !validCreationProject(files[1], attemptId, commandId)
  ) {
    fail(
      422,
      "creation_adjustment",
      "未能核对本次渲染的成图与作品文件。请回到这份静物，重新提交。",
    );
  }
  const expected = command.result?.["creationDigests"] as Partial<FinishFiles> | undefined;
  const digests = { render: sha256(files[0]), project: sha256(files[1]) };
  if (expected?.render !== digests.render || expected.project !== digests.project) {
    fail(422, "creation_adjustment", "作品文件与刚渲染的版本不一致。请重新提交这份静物。");
  }
  return digests;
}

function studentText(raw: unknown, max: number, message: string) {
  if (typeof raw !== "string" || !raw.trim() || raw.trim().length > max)
    fail(400, "creation_adjustment", message);
  return raw.trim();
}

export async function checkCreationHomework(
  ctx: ConnectorContext,
  command: CommandRecord,
  request: HomeworkBody,
  raw: unknown,
) {
  const step = request.stepId;
  const snapshot = command.result?.["snapshot"] as Snapshot | undefined;
  if (
    step !== "submit" ||
    step !== command.stepId ||
    command.type !== "read_scene" ||
    !snapshot
  ) {
    fail(409, "creation_adjustment", "请回到自由创作台，重新点击「收入画册」。");
  }
  if (
    !command.extensionSession ||
    command.extensionSession !== ctx.store.read().pairing?.targetSession
  ) {
    fail(409, "creation_adjustment", "窗口已经切换，请在当前窗口重新入册。");
  }
  const input = (raw ?? {}) as Record<string, unknown>;
  const theme = studentText(input["theme"], 120, "请先选择作品主题。");
  const title = studentText(input["title"], 120, "请为作品命名。");
  const reflection = studentText(input["reflection"], 600, "请写一句作品自评。");
  const files = await acceptFiles(ctx, command, snapshot);
  // passed 表示文件已归档。创作不参与评分。
  return { creation: { theme, title, reflection, files }, score: 0, passed: true, stars: null, terms: null };
}

/** Archives are immutable. Cache verified digests until the filesystem signals a modification. */
const verified = new Map<string, string>();
async function intact(path: string, digest: string) {
  try {
    const info = await stat(path, { bigint: true });
    if (!info.isFile() || info.size > 512n * 1024n * 1024n) return false;
    const key = [digest, info.ino, info.size, info.mtimeNs, info.ctimeNs].join("/");
    if (verified.get(path) === key) return true;
    if (sha256(await readFile(path)) !== digest) return false;
    if (verified.size >= 256) verified.delete(verified.keys().next().value!);
    verified.set(path, key);
    return true;
  } catch {
    return false;
  }
}

async function verifiedCreationPaths(ctx: ConnectorContext, record: HomeworkRecord) {
  const files = record.creation?.files;
  if (!files) return null;
  const paths = creationPaths(ctx, record.attemptId, record.commandId);
  const verified = await Promise.all([
    intact(paths.creationRenderPath, files.render),
    intact(paths.creationProjectPath, files.project),
  ]);
  return verified.every(Boolean) ? paths : null;
}

export async function creationView(ctx: ConnectorContext, record: HomeworkRecord) {
  const data = record.creation;
  if (!data) return {};
  const valid = await verifiedCreationPaths(ctx, record);
  return {
    creation: {
      ...(data.title ? { title: data.title } : {}),
      ...(data.theme ? { theme: data.theme } : {}),
      ...(data.reflection ? { reflection: data.reflection } : {}),
      ...(valid
        ? {
            renderUrl: prefix + record.homeworkId + "/final.png",
            projectUrl: prefix + record.homeworkId + "/final.blend",
          }
        : {}),
    },
  };
}

export async function sendCreationFile(
  ctx: ConnectorContext,
  response: ServerResponse,
  record: HomeworkRecord,
  name: string,
) {
  const paths = await verifiedCreationPaths(ctx, record);
  if (!paths) fail(404, "submission_not_found", "找不到成图或工程文件，请回到创作台重新入册。");
  const png = name === "final.png";
  const file = png ? paths.creationRenderPath : paths.creationProjectPath;
  const info = await stat(file);
  streamFile(response, file, info.size, png ? "image/png" : "application/octet-stream", {
    "Content-Disposition":
      (png ? "inline" : "attachment") +
      '; filename="still-life-' +
      record.homeworkId +
      (png ? '.png"' : '.blend"'),
  });
}
