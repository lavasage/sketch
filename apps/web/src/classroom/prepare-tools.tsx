import { useState } from "react";
import { blenderState, extensionState, type Connection } from "./classroom-helpers";
import { ConnectionLine, DiagnosisLine } from "./connection-status";
import { resetProgress } from "./reset-progress";
import { usePrepareTools } from "./use-prepare-tools";

export function PrepareTools({
  status,
  onStatus,
}: {
  status: Connection | undefined;
  onStatus: (status: Connection | undefined) => void;
}) {
  const {
    checking,
    notice,
    setNotice,
    pair,
    autoPairUntil,
    confirmRepair,
    setConfirmRepair,
    attachGuide,
    setAttachGuide,
    extensionDownload,
    blenderReady,
    unpaired,
    pairExpired,
    selection,
    candidates,
    selectedShort,
    documentName,
    selectionReady,
    extensionReady,
    pairingDone,
    offerLaunch,
    check,
    issuePairCode,
    launchFromClassroom,
    action,
    scrollToPair,
  } = usePrepareTools(status, onStatus);
  const [resetStage, setResetStage] = useState<"idle" | "confirm" | "working" | "done">("idle");
  const [resetMessage, setResetMessage] = useState("");

  async function runReset() {
    setResetStage("working");
    const outcome = await resetProgress();
    setResetMessage(outcome.message);
    setResetStage("done");
  }

  return (
    <>
      <header className="game-page-heading">
        <h1>准备工具</h1>
        <p>从这里启动 Blender，课堂会自动完成连接。</p>
      </header>
      <div className="game-prepare">
        <div className="game-prepare-left">
          <ol className="game-install game-sheet">
            <li data-complete={blenderReady}>
            <h2>下载 Blender 4.5 LTS {blenderReady && <span className="game-mark">✓ 好</span>}</h2>
            <p>已安装 4.5 系列，直接检测即可。</p>
            <a href="https://www.blender.org/releases/4-5/" target="_blank" rel="noopener">
              打开 Blender 官方下载
            </a>
          </li>
          <li data-complete={extensionReady}>
            <h2>安装课堂插件 {extensionReady && <span className="game-mark">✓ 好</span>}</h2>
            <p>取得课程插件 ZIP 后，在 Blender 扩展菜单选择「从磁盘安装」。</p>
            {extensionDownload && (
              <a href="/downloads/sketch_classroom.zip" download>
                下载课堂插件 ZIP
              </a>
            )}
          </li>
          <li data-complete={pairingDone}>
            <h2>连接配对 {pairingDone && <span className="game-mark">✓ 好</span>}</h2>
            <p>选好窗口就能开始练习；插件认不出本机课堂时，再用下面的手动配对码。</p>
          </li>
        </ol>
        <section className="game-preflight game-sheet game-progress-card" aria-labelledby="game-progress-title">
          <h2 id="game-progress-title">学习进度与本地缓存</h2>
          {resetStage === "confirm" ? (
            <div className="game-repair-confirm" role="group" aria-label="确认重置学习进度">
              <p>
                确认清空全部学习进度、答题记录与本机作业画面缓存吗？Blender 路径与窗口配对会保留，此操作不可撤销。
              </p>
              <button type="button" className="game-primary" onClick={() => void runReset()}>
                确认重置
              </button>
              <button
                type="button"
                className="game-secondary"
                onClick={() => setResetStage("idle")}
              >
                取消
              </button>
            </div>
          ) : (
            <>
              <p>
                重置会清空全部学习进度、答题记录与本机已保存的作业画面缓存，下次从第一课重新开始；Blender 路径与窗口配对会保留。
              </p>
              {resetStage === "idle" && (
                <div className="game-actions">
                  <button
                    type="button"
                    className="game-secondary"
                    onClick={() => setResetStage("confirm")}
                  >
                    重置学习进度
                  </button>
                </div>
              )}
              {resetStage === "working" && <p role="status">正在重置学习进度与本地缓存……</p>}
              {resetStage === "done" && (
                <p role="status" className="game-annotation">
                  {resetMessage}
                </p>
              )}
            </>
          )}
        </section>
        </div>
        <section className="game-preflight game-sheet" aria-labelledby="game-setup-title">
          <h2 id="game-setup-title">本机连接</h2>
          <ConnectionLine status={status} checking={checking} />
          <dl className="game-status-list">
            <div>
              <dt>连接器</dt>
              <dd>{status ? "运行正常" : "未检测"}</dd>
            </div>
            <div>
              <dt>Blender</dt>
              <dd>
                {status ? (blenderState[status.blender.state] ?? status.blender.state) : "—"}{" "}
                {status?.blender.version}
              </dd>
            </div>
            <div>
              <dt>课堂插件</dt>
              <dd>
                {status ? (extensionState[status.extension.state] ?? status.extension.state) : "—"}
                {status?.extension.target?.addonVersion
                  ? ` · v${status.extension.target.addonVersion}`
                  : ""}
              </dd>
            </div>
            {status?.extension && "target" in status.extension && !selection && (
              <div>
                <dt>目标窗口</dt>
                <dd>
                  {status.extension.target
                    ? `${status.extension.target.sessionId?.slice(0, 8) ?? "未命名"} · ${
                        status.extension.target.online ? "在线" : "掉线"
                      }`
                    : status.extension.legacy
                      ? "老插件单窗口"
                      : "未确定"}
                  {(status.extension.conflict?.activeSessions ?? 0) > 1
                    ? ` · 检测到 ${status.extension.conflict?.activeSessions} 扇窗口`
                    : ""}
                </dd>
              </div>
            )}
          </dl>
          {/* §9 选定窗口：谁在被使用只由学生的动作决定；网页不提供「换窗」按钮。 */}
          {selection && (
            <section className="game-selection" data-state={selection.state} aria-label="选定窗口">
              {selection.state === "waiting" ? (
                <>
                  <h3>先选一扇 Blender 窗口</h3>
                  <p>课堂只把指令送到你选定的那一扇；两扇同时开着也不会互相顶掉。</p>
                </>
              ) : (
                <>
                  <h3>
                    {selection.state === "selected_online" ? "正在使用 " : "选定的窗口掉线了 "}
                    <span className="game-window-id">{selectedShort ?? "未命名会话"}</span>
                  </h3>
                  <dl className="game-selection-facts">
                    <div>
                      <dt>当前文件</dt>
                      <dd>{documentName}</dd>
                    </div>
                    <div>
                      <dt>课堂练习</dt>
                      <dd>
                        {selection.document?.exerciseOpen ? "已打开本课练习" : "还没打开本课练习"}
                      </dd>
                    </div>
                    <div>
                      <dt>插件</dt>
                      <dd>{selection.addonVersion ? `v${selection.addonVersion}` : "版本未知"}</dd>
                    </div>
                    <div>
                      <dt>拍摄</dt>
                      <dd>
                        {selection.state === "selected_offline"
                          ? "掉线，暂不可拍"
                          : selection.captureView
                            ? "可拍摄"
                            : "不可拍摄"}
                      </dd>
                    </div>
                  </dl>
                  {selection.state === "selected_offline" && (
                    <p className="game-annotation">
                      回到那扇窗口就能继续；那扇已经关了，就重新启动，或在另一扇窗口点「接入此窗口」换窗。
                    </p>
                  )}
                  {candidates.length > 0 && (
                    <p className="game-annotation">
                      本机还连着 {candidates.length}{" "}
                      扇其它窗口。要换窗，请在目标窗口的「课堂」面板确认。
                    </p>
                  )}
                </>
              )}
              {!selectionReady && !autoPairUntil && (
                <div className="game-selection-actions">
                  <button
                    type="button"
                    className="game-primary"
                    disabled={checking}
                    onClick={() => void launchFromClassroom()}
                  >
                    {selection.state === "selected_offline"
                      ? "重新启动 Blender"
                      : "启动并连接 Blender"}
                  </button>
                  <button
                    type="button"
                    className="game-secondary"
                    aria-expanded={attachGuide}
                    onClick={() => setAttachGuide(!attachGuide)}
                  >
                    使用已打开的 Blender
                  </button>
                </div>
              )}
              {attachGuide && !selectionReady && (
                <ol className="game-attach-guide">
                  <li>切到桌面上那扇 Blender 窗口。</li>
                  <li>
                    在 3D 视图按 <span className="game-key">N</span> 打开侧栏，切到「课堂」页签。
                  </li>
                  <li>点「接入此窗口」；网页会自己认出它，不用输地址或配对码。</li>
                </ol>
              )}
            </section>
          )}
          <DiagnosisLine status={status} onRepair={scrollToPair} inline />
          {status?.blender.state === "incompatible" && (
            <p className="game-annotation game-error">
              请安装 Blender 4.5 LTS，并在下方重新选择路径。
            </p>
          )}
          {status?.extension.state === "incompatible" && (
            <p className="game-annotation game-error">请更新课程插件，然后重新配对。</p>
          )}
          <div className="game-actions">
            {offerLaunch && (
              <button
                className="game-primary"
                disabled={checking}
                onClick={() => void launchFromClassroom()}
              >
                启动并连接 Blender
              </button>
            )}
            {!selection &&
              status?.blender.state === "running" &&
              unpaired &&
              !pair &&
              !autoPairUntil && (
                <button
                  className="game-primary"
                  disabled={checking}
                  onClick={() => void issuePairCode()}
                >
                  手动获取配对码
                </button>
              )}
            <button
              className={status ? "game-secondary" : "game-primary"}
              disabled={checking}
              onClick={() => void check()}
            >
              {checking ? "处理中…" : "检测连接"}
            </button>
            {status && (
              <button
                className="game-secondary"
                disabled={checking}
                onClick={() => void action("/setup/blender-picker")}
              >
                选择 Blender 路径
              </button>
            )}
          </div>
          {/* 手动短码保留给旧路径；§9 的换窗在学生那扇 Blender 的「课堂」面板里确认。 */}
          {status && !unpaired && !autoPairUntil && (
            <div className="game-repair" id="game-pair-action">
              <h3>手动配对码</h3>
              <p>
                插件认不出本机课堂，或需要重新发一次短码时使用。换窗请在目标 Blender
                的「课堂」面板点「接入此窗口」。
                发新码会作废旧窗口的配对和未完成的指令；你自己打开的工程和未保存改动不受影响。
              </p>
              {!confirmRepair ? (
                <button
                  type="button"
                  className="game-secondary"
                  disabled={checking}
                  onClick={() => setConfirmRepair(true)}
                >
                  生成配对码
                </button>
              ) : (
                <div className="game-repair-confirm" role="group" aria-label="确认重新配对">
                  <p>确认让旧窗口失效、只认接下来输入新短码的那扇窗口吗？</p>
                  <button
                    type="button"
                    className="game-primary"
                    disabled={checking}
                    onClick={() => void issuePairCode()}
                  >
                    {checking ? "处理中…" : "确认重配"}
                  </button>
                  <button
                    type="button"
                    className="game-secondary"
                    disabled={checking}
                    onClick={() => {
                      setConfirmRepair(false);
                      setNotice("已取消重配，原配对继续使用。");
                    }}
                  >
                    取消
                  </button>
                </div>
              )}
            </div>
          )}
          {notice && <p role="status">{notice}</p>}
          {pair && !pairExpired && (
            <div className="game-pair-code" role="status">
              {pair.rotated && <strong>重配新短码：</strong>}在 Blender 扩展面板输入{" "}
              <strong>{pair.code}</strong>
              <span>
                只在你正在用的那扇窗口输入；有效至{" "}
                {new Date(pair.expiresAt).toLocaleTimeString("zh-CN")}
              </span>
            </div>
          )}
          {pair && pairExpired && (
            <div className="game-pair-code" role="status">
              <strong>短码已失效。</strong>
              <span>旧短码不再能用，请重新取一个新的。</span>
              <button
                type="button"
                className="game-secondary"
                disabled={checking}
                onClick={() => void issuePairCode()}
              >
                {checking ? "处理中…" : "重新取码"}
              </button>
            </div>
          )}
        </section>
      </div>
    </>
  );
}
