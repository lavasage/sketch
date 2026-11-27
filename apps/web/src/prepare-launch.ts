import { classroomPluginNeedsUpdate, windowSelected, type ConnectionStatus } from "./connection-diagnosis";

/**
 * `/setup/blender-launch` 的回执只有 blender 状态和这次的启动码，
 * 没有 protocolVersion，也没有 extension。不能把它当成「已经连上」。
 * 启动之后要再读 `/status`，页面才知道窗口有没有选定。
 */
export function isClassroomStatus(value: unknown): value is ConnectionStatus {
  if (!value || typeof value !== "object") return false;
  const data = value as Partial<ConnectionStatus>;
  return (
    typeof data.protocolVersion === "string" &&
    typeof data.blender?.state === "string" &&
    (data.blender.version == null || typeof data.blender.version === "string") &&
    typeof data.extension?.state === "string"
  );
}

/** 开始实练前同时确认可用程序、已接入窗口和插件版本。 */
export function practiceWindow(status: ConnectionStatus | undefined): string | undefined {
  if (!status || !["ready", "starting", "running"].includes(status.blender.state) ||
      !windowSelected(status) || classroomPluginNeedsUpdate(status)) return undefined;
  return status.extension.selection?.sessionId ?? status.extension.target?.sessionId ?? "online";
}

export async function statusAfterLaunch(
  launch: () => Promise<unknown>,
  readStatus: () => Promise<unknown>,
): Promise<ConnectionStatus> {
  await launch();
  const status = await readStatus();
  if (!isClassroomStatus(status)) {
    throw new Error("课堂没有收到 Blender 启动状态，请重新检测。");
  }
  return status;
}
