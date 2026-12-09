import { useEffect, useRef, useState, type ComponentProps, type MouseEvent } from "react";
import { CLASSROOM_ADDON_VERSION } from "../../../../services/local-connector/src/protocol";
import {
  classroomAddonVersion,
  classroomPluginNeedsUpdate,
  windowSelected,
  type ConnectionStatus,
} from "../connection-diagnosis";
import {
  placeFromHash,
  readReconnect,
  readResume,
  resumeHash,
  takeReconnect,
} from "../course/resume-page";
import { blenderLaunchReady } from "../prepare-launch";
import { courseTitle } from "../course/course-data";
import { CourseTopbarUnit, useBlenderConnection } from "../course/topbar";
import { ConnectionLine } from "./connection-status";
import { resetProgress } from "./reset-progress";
import { StudentManualDialog } from "./student-manual-dialog";
import {
  BLENDER_DOWNLOAD_URL,
  COMPANION_DOWNLOAD,
  PLUGIN_DOWNLOAD,
  PLUGIN_FILENAME,
  usePrepareTools,
} from "./use-prepare-tools";

const FIRST_LESSON = "#/unit/studio/learn";

/** The button root and its ref stay the same across prepare states. */
function Action({ primary = false, ...props }: ComponentProps<"button"> & { primary?: boolean }) {
  return (
    <button type="button" className={primary ? "game-primary" : "game-secondary"} {...props} />
  );
}

export function PrepareTools({
  status,
  checkingStatus = false,
}: {
  status: ConnectionStatus | undefined;
  checkingStatus?: boolean;
}) {
  const {
    checking,
    notice,
    canPractice,
    pair,
    pairExpired,
    autoPairUntil,
    extensionDownload,
    check,
    rescan,
    scanning,
    issuePairCode,
    launchFromClassroom,
    chooseBlender,
  } = usePrepareTools(status, checkingStatus);
  const selection = status?.extension.selection;
  const addonVersion = classroomAddonVersion(status);
  const connected = windowSelected(status);
  const blenderReady = blenderLaunchReady(status);
  const onlineClassroom = typeof window !== "undefined" &&
    window.location.protocol === "https:" &&
    !["127.0.0.1", "localhost"].includes(window.location.hostname);
  const needsCompanion = onlineClassroom && !status;
  const canLaunchAutomatically = onlineClassroom && blenderReady && !connected;
  const pluginNeedsUpdate = classroomPluginNeedsUpdate(status);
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
    if (pair || canPractice) setConfirmPair(false);
  }, [pair, canPractice]);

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
  const pluginGuideTitle = canLaunchAutomatically
    ? "无法自动连接时手动安装"
    : pluginNeedsUpdate
    ? "覆盖安装课堂插件"
    : canPractice
      ? "安装或重装课堂插件"
      : "手动安装课堂插件";
  // In the current connector, only a process launched by the classroom reports "running".
  const classroomLaunch = status?.blender.launchedByClassroom ?? status?.blender.state === "running";
  let diagnosis: string;
  if (canPractice) {
    diagnosis = !classroomLaunch
      ? "已接入当前 Blender 窗口（手动打开），可以直接去上课。"
      : document
        ? `已连上 Blender，当前文件是 ${document}。`
        : "已连上 Blender，可以开始练习。";
  } else if (!status) {
    diagnosis = needsCompanion
      ? "在网页上使用 3D 实操，需先在本机运行「3D 光影画室本机助手」。首次安装会自动配置插件与本机环境。"
      : checking
        ? "正在检测本机课堂。"
        : "请双击离线课堂文件夹里的「启动课堂」，再检测连接。";
  } else if (autoPairUntil) {
    diagnosis = "正在等待 Blender 启动。课堂会自动连接。";
  } else if (canLaunchAutomatically) {
    diagnosis = `点击「${launchLabel}」，本机助手会自动安装或更新课堂插件并连接 Blender。`;
  } else if (pluginNeedsUpdate) {
    diagnosis = connected && !classroomLaunch
      ? "已接入当前 Blender 窗口（手动打开）。请按下方三步更新课堂插件。"
      : "请按下方三步覆盖安装新版课堂插件。";
  } else if (!blenderReady) {
    diagnosis = "请选择已安装的 Blender 4.5 LTS。";
  } else if (oldWindow) {
    diagnosis = "先切回上次选定的 Blender 窗口。若它已关闭，可以重新启动 Blender。";
  } else {
    diagnosis = "从这里启动 Blender，课堂会自动连接。";
  }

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
            <li data-complete={blenderReady || connected}>
              <h2>安装 Blender 4.5 LTS {(blenderReady || connected) && <span className="game-mark">✓</span>}</h2>
              <p>
                {blenderReady
                  ? "已找到可用的 Blender。"
                  : connected
                    ? "已检测到当前使用的 Blender。"
                    : checkingStatus
                      ? "正在检测 Blender…"
                      : status
                        ? "已装好时，请在右侧选择 Blender 的安装路径。"
                        : "连接本机课堂后会检测 Blender 的安装。"}
              </p>
              {!blenderReady && !connected && (
                <a
                  href={BLENDER_DOWNLOAD_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Blender 官方下载（需联网）
                </a>
              )}
            </li>
            <li data-complete={canPractice}>
              <h2>安装课堂插件 {canPractice && <span className="game-mark">✓</span>}</h2>
              <p>
                {needsCompanion
                  ? "下载并启动右侧「3D 光影画室本机助手」后，会自动安装并更新课堂插件。"
                  : canLaunchAutomatically
                  ? "从网页启动 Blender 时，本机助手会自动安装或更新课堂插件。"
                  : pluginNeedsUpdate && addonVersion
                  ? `当前插件 v${addonVersion}，请按右侧三步更新至 v${CLASSROOM_ADDON_VERSION} 或更高版本。`
                  : connected && addonVersion
                  ? `已检测到课堂插件 v${addonVersion}。`
                  : canPractice
                    ? "课堂插件已就绪。"
                    : pluginNeedsUpdate
                      ? "请按右侧的三步指引升级课堂插件。"
                      : "请按右侧的三步指引安装并接入课堂。"}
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
                <Action
                  ref={resetButton}
                  onClick={() => {
                    restoreResetFocus.current = true;
                    setResetStage("idle");
                  }}
                >
                  取消
                </Action>
                <Action onClick={() => void runReset()}>确认重置</Action>
              </div>
            ) : (
              <>
                {resetStage === "idle" && (
                  <>
                    <p>
                      重置后从第一课重新开始。Blender
                      的安装路径、窗口连接和另存到其他位置的作品会保留。
                    </p>
                    <Action
                      ref={resetButton}
                      onClick={() => {
                        restoreResetFocus.current = true;
                        setResetStage("confirm");
                      }}
                    >
                      重置学习进度
                    </Action>
                  </>
                )}
                {resetStage === "working" && <p role="status">正在重置学习进度……</p>}
                {resetStage === "failed" && (
                  <>
                    <p role="alert" className="game-annotation game-error">
                      {resetMessage}
                    </p>
                    <Action ref={resetButton} onClick={() => void runReset()}>
                      重试重置
                    </Action>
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
          <p className={notice && !needsCompanion ? "game-setup-next game-annotation" : "game-setup-next"} role="status">
            {needsCompanion ? diagnosis : notice || diagnosis}
          </p>
          <div className="game-actions">
            {needsCompanion ? (
              <>
                <a className="game-primary" href={COMPANION_DOWNLOAD} download>
                  下载本机助手
                </a>
                <a className="game-secondary" href="sketch-classroom://open">
                  唤醒已装助手
                </a>
                <Action disabled={checking} onClick={() => void check()}>
                  {checking ? "检测中…" : "检测连接"}
                </Action>
              </>
            ) : !status ? (
              <Action primary disabled={checking} onClick={() => void check()}>
                {checking ? "检测中…" : "检测连接"}
              </Action>
            ) : canPractice ? (
              <a
                className="game-primary"
                href={returnHash ?? (saved ? resumeHash(saved) : FIRST_LESSON)}
                onClick={resumeClass}
              >
                {returnLabel ?? (saved || returnHash ? "继续上次" : "进入第一课")}
              </a>
            ) : !blenderReady ? (
              <>
                <Action primary disabled={checking || picking} onClick={() => void chooseBlender()}>
                  选择 Blender 路径
                </Action>
                {onlineClassroom && (
                  <Action disabled={checking || picking} onClick={() => void rescan()}>
                    {scanning ? "正在重新检测…" : "重新自动检测"}
                  </Action>
                )}
              </>
            ) : (
              <Action primary disabled={pairing} onClick={() => void launchFromClassroom()}>
                {pairing ? "正在连接…" : launchLabel}
              </Action>
            )}
            {!needsCompanion && extensionDownload && (
              <a
                className="game-secondary"
                href={PLUGIN_DOWNLOAD}
                download
              >
                下载课堂插件 ZIP
              </a>
            )}
            {pluginNeedsUpdate && (
              <Action disabled={pairing} onClick={() => void check()}>
                重新连接
              </Action>
            )}
            {saved && !canPractice && resetStage !== "done" && (
              <a className="game-secondary" href={resumeHash(saved)} onClick={resumeClass}>
                返回学习页面
              </a>
            )}
          </div>
          {needsCompanion && (
            <div className="game-plugin-help">
              <ol className="game-plugin-guide" aria-label="启动本机助手并检测连接">
                <li>
                  首次使用，点「下载本机助手」，解压后双击里面的 <code>安装并启动助手.cmd</code>。
                  如果这台电脑已安装助手但尚未运行，点「唤醒已装助手」。
                </li>
                <li>运行安装文件或唤醒助手后，回到本页点「检测连接」。</li>
              </ol>
            </div>
          )}
          <section hidden={needsCompanion} className="game-plugin-help" aria-labelledby="game-plugin-help-title">
            <h3 id="game-plugin-help-title">{pluginGuideTitle}</h3>
            <ol className="game-plugin-guide" aria-label={pluginGuideTitle}>
              <li>
                {extensionDownload ? (
                  <>点上方按钮下载 <code>{PLUGIN_FILENAME}</code>，默认在浏览器的「下载」文件夹里。</>
                ) : (
                  <>在离线课堂的 <code>extension</code> 文件夹里找到 <code>{PLUGIN_FILENAME}</code>。</>
                )}
              </li>
              <li>
                在 Blender 顶部菜单打开「<strong>编辑 → 偏好设置 → 获取扩展</strong>」（也可选「插件」），点右上角下拉菜单，
                选「<strong>从磁盘安装…</strong>」。选中刚才的 <code>{PLUGIN_FILENAME}</code>，保持勾选「安装后启用」，
                {pluginNeedsUpdate ? "确认覆盖安装。" : "确认安装。"}
                <span className="game-plugin-menu-en" lang="en">
                  Edit → Preferences → Get Extensions → Install from Disk...
                </span>
              </li>
              <li>
                鼠标移到 Blender 的 3D 视图，按 <kbd className="game-key">N</kbd> 打开侧栏，
                在「课堂」面板点「接入此窗口」。
                {!connected && blenderReady && `也可以回到本页点「${launchLabel}」。`}
                {connected && pluginNeedsUpdate && "若尚未重载插件，可回到本页点「重新连接」。"}
                {!connected && pluginNeedsUpdate && "覆盖安装后可点「重新连接」。"}
              </li>
            </ol>
          </section>
          {status && (blenderReady || connected) && (
            <details className="game-repair" name="prepare-connection-more">
              <summary>{connected ? "换用另一扇 Blender 窗口" : "使用已经打开的 Blender"}</summary>
              <ol className="game-attach-guide">
                <li>切到要使用的 Blender 窗口，把鼠标移到 3D 视图上。</li>
                <li>
                  按 <kbd className="game-key">N</kbd> 打开侧栏，点「课堂 → 接入此窗口」。
                </li>
              </ol>
              {!pair && !confirmPair && !connected && (
                <Action disabled={checking} onClick={() => setConfirmPair(true)}>
                  无法接入？使用配对码
                </Action>
              )}
              {confirmPair && !pair && (
                <div className="game-repair-confirm">
                  <p>生成配对码会断开原来的课堂连接。</p>
                  <Action onClick={() => setConfirmPair(false)}>取消</Action>
                  <Action disabled={checking} onClick={() => void issuePairCode()}>
                    生成配对码
                  </Action>
                </div>
              )}
              {pair && (
                <div className="game-pair-code" role="status">
                  {pairExpired ? (
                    <Action disabled={checking} onClick={() => void issuePairCode()}>
                      配对码已过期，重新获取
                    </Action>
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
                {[
                  ["Blender 版本", status.blender.version ?? "未知"],
                  [
                    "课堂插件版本",
                    selection?.addonVersion ?? status.extension.target?.addonVersion ?? "未知",
                  ],
                  ["课堂窗口编号", selection?.sessionId?.slice(0, 8) ?? "尚未选定"],
                ].map(([label, value]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
              {blenderReady && (
                <Action disabled={checking} onClick={() => void chooseBlender()}>
                  重新选择 Blender 路径
                </Action>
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

export function BlenderClassroom() {
  const connection = useBlenderConnection();

  useEffect(() => {
    document.title = `准备工具 · ${courseTitle}`;
  }, []);

  return (
    <main className="blender-game blender-course">
      <CourseTopbarUnit />
      <div className="game-wrap game-main">
        <PrepareTools status={connection.status} checkingStatus={connection.state === "checking"} />
      </div>
    </main>
  );
}
