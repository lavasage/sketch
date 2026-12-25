import { join } from "node:path";
import process from "node:process";
import { ClassroomRealtimeServer, DEFAULT_TEACHERS } from "./server.ts";
import type { TeacherAccount } from "./types.ts";

function arg(name: string): string | null {
  const index = process.argv.indexOf(`--${name}`);
  if (index < 0) return null;
  const val = process.argv[index + 1];
  return val && !val.startsWith("--") ? val : null;
}

function loadTeachers(): TeacherAccount[] {
  const raw = process.env["SKETCH_TEACHER_TOKENS"];
  if (!raw) return DEFAULT_TEACHERS;
  try {
    const parsed = JSON.parse(raw) as TeacherAccount[];
    return Array.isArray(parsed) && parsed.length ? parsed : DEFAULT_TEACHERS;
  } catch {
    return DEFAULT_TEACHERS;
  }
}

const port = Number(arg("port") ?? process.env["SKETCH_REALTIME_PORT"] ?? "47860");
const host = arg("host") ?? process.env["SKETCH_REALTIME_HOST"] ?? "0.0.0.0";
const dataFile =
  arg("data") ??
  process.env["SKETCH_REALTIME_DATA"] ??
  join(import.meta.dirname, "..", "data", "classroom-live.json");

const server = await ClassroomRealtimeServer.open({ dataFile, teachers: loadTeachers() });
const info = await server.listen(port, host);
console.log(`3D 光影画室跨设备协作服务已启动：${info.url}（监听 ${info.host}:${info.port}）`);
console.log(`真实课堂数据文件：${dataFile}（演示数据独立运行于内存，绝不污染真实数据）`);

const shutdown = () => {
  void server.close().then(() => process.exit(0));
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
