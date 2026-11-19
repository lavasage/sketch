/**
 * 本机课堂登记（协议 v0.2 第 9.1 节）。
 *
 * 连接器启动时写一份「课堂在哪」，Blender 插件只读自己 profile 的那一份就能找到地址，
 * 学生不用记端口、也不用抄配对码。登记文件是**唯一的学生入口发现方式**，所以隔离要求
 * 很硬：开发与 QA 用别的 profile，绝不写进学生的 `classroom.json`。
 *
 * 位置：`<registryDir>\classroom.json`（profile 为 `student`）；
 * 其它 profile 用 `classroom-<profile>.json`，只有同 profile 的连接器与插件会读。
 */

import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { PROTOCOL_VERSION } from "./protocol.ts";

export interface RegistryRecord {
  profile: string;
  baseUrl: string;
  dataDir: string;
  pid: number;
  startedAt: string;
  protocolVersion: string;
}

/** `student` 用默认文件名，其余 profile 各占一份，互不覆盖。 */
export function registryFileName(profile: string): string {
  return profile === "student" ? "classroom.json" : `classroom-${profile}.json`;
}

export function registryPath(dir: string, profile: string): string {
  return join(dir, registryFileName(profile));
}

/**
 * 覆盖写入本次进程的登记。
 *
 * 写不下来（目录只读、磁盘满）不阻断开课：插件还有手填地址这条退路，
 * 但学生体验会差一截，所以调用方要能把错误记进日志。
 */
export async function writeRegistry(
  dir: string,
  record: Omit<RegistryRecord, "pid" | "protocolVersion">,
): Promise<string> {
  await mkdir(dir, { recursive: true });
  const target = registryPath(dir, record.profile);
  const payload: RegistryRecord = {
    profile: record.profile,
    baseUrl: record.baseUrl,
    dataDir: record.dataDir,
    pid: process.pid,
    startedAt: record.startedAt,
    protocolVersion: PROTOCOL_VERSION,
  };
  await writeFile(target, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  return target;
}

/**
 * 只删本进程写的那一份。
 *
 * 同一 profile 后来又起了新连接器（旧进程还没退干净）时，登记文件已经指向新进程，
 * 这时删掉会把学生的入口一起删掉——先读 `pid`，对得上才动手。
 */
export async function removeOwnRegistry(dir: string, profile: string): Promise<void> {
  const target = registryPath(dir, profile);
  const raw = await readFile(target, "utf8").catch(() => null);
  if (raw === null) return;
  try {
    const parsed = JSON.parse(raw) as { pid?: unknown };
    if (parsed.pid !== process.pid) return;
  } catch {
    return;
  }
  await rm(target, { force: true });
}

/** 读登记；插件侧同口径，这里只给测试与诊断用。 */
export async function readRegistry(dir: string, profile: string): Promise<RegistryRecord | null> {
  const raw = await readFile(registryPath(dir, profile), "utf8").catch(() => null);
  if (raw === null) return null;
  try {
    return JSON.parse(raw) as RegistryRecord;
  } catch {
    return null;
  }
}
