import { classroomPluginNeedsUpdate, windowSelected } from "../connection-diagnosis";
import type { ConnectionStatus } from "../connection-diagnosis";

export function ConnectionLine({
  status,
  checking = false,
}: {
  status?: ConnectionStatus | undefined;
  checking?: boolean;
}) {
  const connected = windowSelected(status);
  const invalid =
    (!connected && status?.blender.state === "incompatible") || classroomPluginNeedsUpdate(status);
  const state = connected ? "online" : invalid ? "invalid" : checking ? "checking" : "offline";
  return (
    <div className="game-connection" data-state={state}>
      <span>网页</span>
      <span className="game-connection-line" aria-hidden="true" />
      <span>Blender</span>
      <strong>
        {connected ? "已连接" : invalid ? "需要更新" : checking ? "检测中" : "未连接"}
      </strong>
      {connected && invalid && <span className="game-connection-update">需要更新</span>}
    </div>
  );
}
