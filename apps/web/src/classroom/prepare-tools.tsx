import { useEffect, useRef, useState, type MouseEvent } from "react";
import { placeFromHash, readReconnect, readResume, resumeHash, takeReconnect } from "../course/resume-page";
import type { Connection } from "./classroom-helpers";
import { ConnectionLine } from "./connection-status";
import { resetProgress } from "./reset-progress";
import { StudentManualDialog } from "./student-manual-dialog";
import { PLUGIN_DOWNLOAD, PLUGIN_FILENAME, usePrepareTools } from "./use-prepare-tools";

const FIRST_LESSON = "#/unit/studio/learn";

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
    pair,
    pairExpired,
    autoPairUntil,
    extensionDownload,
    blenderReady,
    pluginNeedsUpdate,
    selection,
    connected,
    check,
    issuePairCode,
    launchFromClassroom,
    chooseBlender,
  } = usePrepareTools(status, onStatus);
  const [manualOpen, setManualOpen] = useState(false);
  const manualButton = useRef<HTMLButtonElement>(null);
  const [confirmPair, setConfirmPair] = useState(false);
  const [resetStage, setResetStage] = useState<"idle" | "confirm" | "working" | "failed" | "done">(
    "idle",
  );
  const [resetMessage, setResetMessage] = useState("");
  const resetButton = useRef<HTMLButtonElement>(null);
  const firstLessonLink = useRef<HTMLAnchorElement>(null);
  const restoreResetFocus = useRef(false);

  useEffect(() => {
    const target = resetButton.current ?? firstLessonLink.current;
    if (restoreResetFocus.current && target) {
      restoreResetFocus.current = false;
      target.focus();
    }
  }, [resetStage]);

  useEffect(() => {
    if (pair || connected) setConfirmPair(false);
  }, [pair, connected]);

  async function runReset() {
    setResetStage("working");
    const outcome = await resetProgress();
    restoreResetFocus.current = true;
    setResetMessage(outcome.message);
    setResetStage(outcome.connectorOk ? "done" : "failed");
  }

  function resumeClass(event: MouseEvent<HTMLAnchorElement>) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const returning = takeReconnect();
    if (!returning) return;
    event.preventDefault();
    window.location.hash = returning;
  }

  const saved = readResume();
  const returnHash = readReconnect();
  const source = returnHash ? placeFromHash(returnHash) : undefined;
  const returnLabel = source?.practiceStep !== undefined ? `返回练习 · 第 ${source.practiceStep + 1} 步` : undefined;
  const oldWindow = selection?.state === "selected_offline";
  const document = selection?.document?.name;
  const pairing = checking || Boolean(autoPairUntil);
  const picking = status?.blender.state === "picking";
  const launchLabel = oldWindow ? "重新启动 Blender" : "启动并连接 Blender";
  const showPluginGuide = blenderReady && !connected;
  const diagnosis = !status
    ? checking
      ? "正在检测本机课堂。"
      : "请双击离线课堂文件夹里的「启动课堂」，再检测连接。"
    : !blenderReady
      ? "请选择已安装的 Blender 4.5 LTS。"
      : autoPairUntil
        ? "正在等待 Blender 启动。课堂会自动连接。"
        : pluginNeedsUpdate
          ? extensionDownload
            ? "若尚未覆盖安装，请先下载 ZIP，按下方步骤安装。"
            : "若尚未覆盖安装，请按下方步骤操作。"
          : connected
            ? document
              ? `已连上 Blender，当前文件是 ${document}。`
              : "已连上 Blender，可以开始练习。"
            : oldWindow
              ? "先切回上次选定的 Blender 窗口。若它已关闭，可以重新启动 Blender。"
              : "从这里启动 Blender，课堂会自动连接。";

  return (
    <>
      <header className="game-page-heading game-prepare-heading">
        <h1>准备工具</h1>
        <button
          ref={manualButton}
          type="button"
          className="game-secondary"
          aria-haspopup="dialog"
          onClick={() => setManualOpen(true)}
        >
          学生自学手册
        </button>
      </header>
      <div className="game-prepare">
        <div className="game-prepare-left">
          <ol className="game-install game-sheet">
            <li data-complete={blenderReady}>
              <h2>安装 Blender 4.5 LTS {blenderReady && <span className="game-mark">✓</span>}</h2>
              <p>
                {blenderReady
                  ? "已找到可用的 Blender。"
                  : "已装好时，请在右侧选择 Blender 的安装路径。"}
              </p>
              {!blenderReady && (
                <a
                  href="https://www.blender.org/releases/4-5/"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Blender 官方下载（需联网）
                </a>
              )}
            </li>
            <li data-complete={connected}>
              <h2>安装课堂插件 {connected && <span className="game-mark">✓</span>}</h2>
              <p>
                {connected
                  ? "课堂插件已就绪。"
                  : showPluginGuide
                    ? "需要手动安装时，请按右侧指引操作。"
                    : "请先完成右侧的 Blender 连接准备。"}
              </p>
            </li>
          </ol>
          <section
            className="game-preflight game-sheet game-progress-card"
            aria-labelledby="game-progress-title"
          >
            <h2 id="game-progress-title">学习进度与本地缓存</h2>
            {resetStage === "confirm" ? (
              <div className="game-repair-confirm" role="group" aria-label="确认重置学习进度">
                <p>确认清空全部学习进度、答题记录与本机作业画面缓存吗？此操作无法撤销。</p>
                <button
                  ref={resetButton}
                  type="button"
                  className="game-secondary"
                  onClick={() => {
                    restoreResetFocus.current = true;
                    setResetStage("idle");
                  }}
                >
                  取消
                </button>
                <button type="button" className="game-secondary" onClick={() => void runReset()}>
                  确认重置
                </button>
              </div>
            ) : (
              <>
                {resetStage === "idle" && (
                  <>
                    <p>
                      重置后从第一课重新开始。Blender
                      的安装路径、窗口连接和另存到其他位置的作品会保留。
                    </p>
                    <button
                      ref={resetButton}
                      type="button"
                      className="game-secondary"
                      onClick={() => {
                        restoreResetFocus.current = true;
                        setResetStage("confirm");
                      }}
                    >
                      重置学习进度
                    </button>
                  </>
                )}
                {resetStage === "working" && <p role="status">正在重置学习进度……</p>}
                {resetStage === "failed" && (
                  <>
                    <p role="alert" className="game-annotation game-error">
                      {resetMessage}
                    </p>
                    <button
                      ref={resetButton}
                      type="button"
                      className="game-secondary"
                      onClick={() => void runReset()}
                    >
                      重试重置
                    </button>
                  </>
                )}
                {resetStage === "done" && (
                  <>
                    <p role="status" className="game-annotation">
                      {resetMessage}
                    </p>
                    <a ref={firstLessonLink} className="game-secondary" href={FIRST_LESSON}>
                      从第一课开始
                    </a>
                  </>
                )}
              </>
            )}
          </section>
        </div>
        <section className="game-preflight game-sheet" aria-labelledby="game-setup-title">
          <h2 id="game-setup-title">连接 Blender</h2>
          <ConnectionLine status={status} checking={checking} />
          <p className={notice ? "game-setup-next game-annotation" : "game-setup-next"} role="status">
            {notice || diagnosis}
          </p>
          <div className="game-actions">
            {!status ? (
              <button
                type="button"
                className="game-primary"
                disabled={checking}
                onClick={() => void check()}
              >
                {checking ? "检测中…" : "检测连接"}
              </button>
            ) : !blenderReady ? (
              <button
                type="button"
                className="game-primary"
                disabled={checking || picking}
                onClick={() => void chooseBlender()}
              >
                选择 Blender 路径
              </button>
            ) : connected ? (
              <a
                className="game-primary"
                href={returnHash ?? (saved ? resumeHash(saved) : FIRST_LESSON)}
                onClick={resumeClass}
              >
                {returnLabel ?? (saved || returnHash ? "继续上次" : "进入第一课")}
              </a>
            ) : (
              <button
                type="button"
                className="game-primary"
                disabled={pairing}
                onClick={() => void launchFromClassroom()}
              >
                {pairing ? "正在连接…" : launchLabel}
              </button>
            )}
            {showPluginGuide && extensionDownload && (
              <a
                className="game-secondary"
                href={PLUGIN_DOWNLOAD}
                download
              >
                下载课堂插件 ZIP
              </a>
            )}
            {showPluginGuide && pluginNeedsUpdate && (
              <button
                type="button"
                className="game-secondary"
                disabled={pairing}
                onClick={() => void check()}
              >
                重新连接
              </button>
            )}
            {saved && !connected && resetStage !== "done" && (
              <a className="game-secondary" href={resumeHash(saved)} onClick={resumeClass}>
                返回学习页面
              </a>
            )}
          </div>
          {showPluginGuide && (
            <ol
              className="game-plugin-guide"
              aria-label={pluginNeedsUpdate ? "覆盖安装课堂插件" : "手动安装课堂插件"}
            >
              <li>
                {extensionDownload ? (
                  <>点上方按钮下载 <code>{PLUGIN_FILENAME}</code>，默认在浏览器的「下载」文件夹里。</>
                ) : (
                  <>在离线课堂的 <code>extension</code> 文件夹里找到 <code>{PLUGIN_FILENAME}</code>。</>
                )}
              </li>
              <li>
                在 Blender 顶部菜单打开「<strong>编辑 → 偏好设置 → 获取扩展</strong>」，点右上角下拉菜单，
                选「<strong>从磁盘安装…</strong>」。选中刚才的 <code>{PLUGIN_FILENAME}</code>，保持勾选「安装后启用」，
                {pluginNeedsUpdate ? "确认覆盖安装。" : "确认安装。"}
                <span className="game-plugin-menu-en" lang="en">
                  Edit → Preferences → Get Extensions → Install from Disk...
                </span>
              </li>
              <li>
                {pluginNeedsUpdate
                  ? `装好后回到本页，点「${launchLabel}」。已接入的窗口可点「重新连接」。`
                  : `回到本页点「${launchLabel}」。`}
              </li>
            </ol>
          )}
          {status && blenderReady && (
            <details className="game-repair" name="prepare-connection-more">
              <summary>{connected ? "换用另一扇 Blender 窗口" : "使用已经打开的 Blender"}</summary>
              <ol className="game-attach-guide">
                <li>切到要使用的 Blender 窗口，把鼠标移到 3D 视图上。</li>
                <li>
                  按 <kbd className="game-key">N</kbd> 打开侧栏，点「课堂 → 接入此窗口」。
                </li>
              </ol>
              {!pair && !confirmPair && !connected && (
                <button
                  type="button"
                  className="game-secondary"
                  disabled={checking}
                  onClick={() => setConfirmPair(true)}
                >
                  无法接入？使用配对码
                </button>
              )}
              {confirmPair && !pair && (
                <div className="game-repair-confirm">
                  <p>生成配对码会断开原来的课堂连接。</p>
                  <button
                    type="button"
                    className="game-secondary"
                    onClick={() => setConfirmPair(false)}
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    className="game-secondary"
                    disabled={checking}
                    onClick={() => void issuePairCode()}
                  >
                    生成配对码
                  </button>
                </div>
              )}
              {pair && (
                <div className="game-pair-code" role="status">
                  {pairExpired ? (
                    <button
                      type="button"
                      className="game-secondary"
                      disabled={checking}
                      onClick={() => void issuePairCode()}
                    >
                      配对码已过期，重新获取
                    </button>
                  ) : (
                    <>
                      在 Blender 的「课堂」面板输入 <strong>{pair.code}</strong>
                    </>
                  )}
                </div>
              )}
            </details>
          )}
          {status && (
            <details className="game-repair" name="prepare-connection-more">
              <summary>查看连接详情</summary>
              <dl className="game-status-list">
                <div>
                  <dt>Blender 版本</dt>
                  <dd>{status.blender.version ?? "未知"}</dd>
                </div>
                <div>
                  <dt>课堂插件版本</dt>
                  <dd>
                    {selection?.addonVersion ?? status.extension.target?.addonVersion ?? "未知"}
                  </dd>
                </div>
                <div>
                  <dt>课堂窗口编号</dt>
                  <dd>{selection?.sessionId?.slice(0, 8) ?? "尚未选定"}</dd>
                </div>
              </dl>
              {blenderReady && (
                <button
                  type="button"
                  className="game-secondary"
                  disabled={checking}
                  onClick={() => void chooseBlender()}
                >
                  重新选择 Blender 路径
                </button>
              )}
            </details>
          )}
        </section>
      </div>
      {manualOpen && (
        <StudentManualDialog
          onClose={() => {
            setManualOpen(false);
            manualButton.current?.focus();
          }}
        />
      )}
    </>
  );
}
