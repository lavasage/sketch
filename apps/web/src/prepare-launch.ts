import type { ConnectionStatus } from "./connection-diagnosis";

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

export function windowSelected(status: ConnectionStatus): boolean {
  return (
    status.extension.selection?.state === "selected_online" ||
    (!status.extension.selection && status.extension.state === "online")
  );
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
