import type { ConnectionStatus } from "../connection-diagnosis";
import catalog from "../../../../docs/design/levels/light-unit.levels.json";

export const ASSETS = "/blender-lessons";
const API = "/local-blender/v1";
/** 影子进格关卡的 lessonId：归档与「我的作业」按关卡查都用这一个（P0-38 §7）。 */
export const SHADOW_LESSON_ID = "light-01-shadow-tile";
export const CONNECTION_RETRY_DELAYS = [3_000, 8_000, 20_000];

export const { levels } = catalog;
export const unitTitle = catalog.unit.title;

export type Level = (typeof levels)[number];
export type View = { page: "map" | "prepare" } | { page: "level"; index: number };
export type Connection = ConnectionStatus;
export type PairCode = { code: string; expiresAt: string; rotated?: boolean };

export function readView(): View {
  const hash = window.location.hash;
  if (hash === "#prepare") return { page: "prepare" };
  const match = /^#level\/([1-3])$/.exec(hash);
  if (match) return { page: "level", index: Number(match[1]) - 1 };
  return { page: "map" };
}

export function imageFor(level: Level, state: "start" | "solved") {
  return `${ASSETS}/levels/${level.id}-${state}.jpg`;
}

/** 关卡 feedback 按分数从高到低取第一条够到的。文案来自关卡配置。 */
export function feedbackFor(level: Level, score: number): string {
  const tiers = [...level.feedback].sort((left, right) => right.minScore - left.minScore);
  return tiers.find((tier) => score >= tier.minScore)?.text ?? "";
}

export async function localRequest(path: string, method: "GET" | "POST" = "GET"): Promise<unknown> {
  const response = await fetch(API + path, { method, signal: AbortSignal.timeout(6000) });
  if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) {
    throw new Error("Local connector unavailable");
  }
  return response.json() as Promise<unknown>;
}

export function isConnection(value: unknown): value is Connection {
  if (!value || typeof value !== "object") return false;
  const data = value as Partial<Connection>;
  return (
    typeof data.protocolVersion === "string" &&
    typeof data.blender?.state === "string" &&
    (data.blender.version == null || typeof data.blender.version === "string") &&
    typeof data.extension?.state === "string"
  );
}

export const blenderState: Record<string, string> = {
  unconfigured: "未配置路径",
  incompatible: "版本不兼容",
  ready: "已就绪",
  starting: "启动中",
  running: "已运行",
};

export const extensionState: Record<string, string> = {
  unpaired: "未配对",
  online: "在线",
  offline: "已离线",
  incompatible: "版本不兼容",
};

export function soundEffect(kind: "pencil" | "stamp" | "paper") {
  if (!window.AudioContext) return;
  const context = new AudioContext();
  const duration = kind === "stamp" ? 0.2 : 0.12;
  const buffer = context.createBuffer(
    1,
    Math.ceil(context.sampleRate * duration),
    context.sampleRate,
  );
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++)
    data[i] = (Math.random() * 2 - 1) * Math.exp((-i / data.length) * 5);
  const source = context.createBufferSource();
  const filter = context.createBiquadFilter();
  filter.type = kind === "stamp" ? "lowpass" : "bandpass";
  filter.frequency.value = kind === "stamp" ? 320 : kind === "paper" ? 1200 : 2600;
  const gain = context.createGain();
  gain.gain.value = 0.2;
  source.buffer = buffer;
  source.connect(filter).connect(gain).connect(context.destination);
  source.onended = () => {
    void context.close();
  };
  source.start();
}
