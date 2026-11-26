import { classroomPluginNeedsUpdate, diagnose, type Diagnosis } from "../connection-diagnosis";
import type { Connection } from "./classroom-helpers";

export function ConnectionLine({
  status,
  checking = false,
}: {
  status?: Connection | undefined;
  checking?: boolean;
}) {
  // §9：选定窗口在线才算连上；只有候选心跳不算。
  const connected =
    status?.extension.selection?.state === "selected_online" ||
    (!status?.extension.selection && status?.extension.state === "online");
  const invalid = status?.blender.state === "incompatible" || classroomPluginNeedsUpdate(status);
  const state = invalid ? "invalid" : connected ? "online" : checking ? "checking" : "offline";
  return (
    <div className="game-connection" data-state={state}>
      <span>网页</span>
      <span className="game-connection-line" aria-hidden="true" />
      <span>Blender</span>
      <strong>
        {invalid ? "需要更新" : connected ? "已连接" : checking ? "检测中" : "未连接"}
      </strong>
    </div>
  );
}

/** P0-38 诊断卡：把 /status 增量字段翻成一句原因 + 一个可执行动作。 */
export function DiagnosisLine({
  status,
  onRepair,
  inline = false,
}: {
  status: Connection | undefined;
  onRepair: () => void;
  /** 在准备页里就地显示：未配对时下面就是入口，不再给一个跳回本页的按钮。 */
  inline?: boolean;
}) {
  const diagnosis: Diagnosis | undefined = status ? diagnose(status) : undefined;
  if (!diagnosis || diagnosis.kind === "healthy") return null;
  // 准备页的选定区块已经把「还没选窗口／选定窗口掉线」说清楚了，不再叠同义诊断卡。
  if (
    inline &&
    status?.extension.selection &&
    (diagnosis.kind === "unpaired" || diagnosis.kind === "target_offline")
  )
    return null;
  const actionText: Record<Diagnosis["action"], string> = {
    update_connector: "更新本机连接器",
    update_extension: "打开准备工具",
    repair: "到下方重新配对",
    connect: "到准备页连接 Blender",
    back_to_lesson: "返回练习",
    none: "",
  };
  const showAction = diagnosis.action !== "none" && !(inline && diagnosis.kind === "unpaired");
  return (
    <div className="game-diagnosis" data-kind={diagnosis.kind} role="status">
      <strong>{diagnosis.title}</strong>
      <p>{diagnosis.detail}</p>
      {showAction && (
        <button type="button" className="game-text-button" onClick={onRepair}>
          {actionText[diagnosis.action]} →
        </button>
      )}
    </div>
  );
}
