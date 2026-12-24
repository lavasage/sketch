import { useEffect, useRef, useState, type ComponentProps, type MouseEvent } from "react";
import { CLASSROOM_ADDON_VERSION } from "../../../../services/local-connector/src/protocol";
import {
  classroomAddonVersion,
  classroomPluginNeedsUpdate,
  windowSelected,
  type ConnectionStatus,
} from "../connection-diagnosis";
import {
  readReconnect,
  readResume,
  resumeHash,
  takeReconnect,
} from "../course/resume-page";
import { blenderLaunchReady } from "../prepare-launch";
import { courseTitle } from "../course/course-data";
import { CourseTopbarHome, useBlenderConnection } from "../course/topbar";
import { PrepareArt } from "./prepare-art";
import { prepareView } from "./connection-status";
import { resetProgress } from "./reset-progress";
import {
  BLENDER_DOWNLOAD_URL,
  COMPANION_DOWNLOAD,
  PLUGIN_DOWNLOAD,
  PLUGIN_FILENAME,
  usePrepareTools,
} from "./use-prepare-tools";

function SetupTag({ name }: { name: string }) {
  const installer = name.startsWith("安装并启动助手");
  return (
    <span className="setup-tag">
      <svg aria-hidden="true" viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round">
        {installer ? <>
          <rect x="1" y="1" width="22" height="22" rx="3" fill="#a33824" stroke="none" />
          <path d="M4 18 9 7l5 8 3-5 4 8Z" stroke="#fff5df" />
          <circle cx="16" cy="6" r="2" fill="#fff5df" stroke="none" />
        </> : <path d="M4 3h16v14H4zM8 21h8M12 17v4M8 10l3 3 5-6" />}
      </svg>
      {name}
    </span>
  );
}

function SetupHint({ text }: { text: string }) {
  return <>{text.split(/「([^」]+)」/).map((part, i) =>
    i % 2 ? <SetupTag key={i} name={part} /> : part
  )}</>;
}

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
  welcome = false,
}: {
  status: ConnectionStatus | undefined;
  checkingStatus?: boolean;
  welcome?: boolean;
}) {
  const [help, setHelp] = useState(false);
  const {
    probeFailed,
    waking,
    wake,
    checking,
    notice,
    canPractice,
    pair,
    pairExpired,
    autoPairUntil,
    extensionDownload,
    retryUpdate,
    check,
    rescan,
    scanning,
    issuePairCode,
    launchFromClassroom,
    chooseBlender,
  } = usePrepareTools(status, checkingStatus, help);
  const selection = status?.extension.selection;
  const addonVersion = classroomAddonVersion(status);
  const connected = windowSelected(status);
  const blenderReady = blenderLaunchReady(status);
  const onlineClassroom =
    typeof window !== "undefined" &&
    window.location.protocol === "https:" &&
    !["127.0.0.1", "localhost"].includes(window.location.hostname);
  const [downloaded, setDownloaded] = useState(false);
  const pluginNeedsUpdate = classroomPluginNeedsUpdate(status);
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
  const oldWindow = selection?.state === "selected_offline";
  const pairing = checking || Boolean(autoPairUntil);
  const picking = status?.blender.state === "picking";
  const launchLabel = !welcome && oldWindow ? "重新启动 Blender" : "启动并连接 Blender";
  const pluginGuideTitle = pluginNeedsUpdate ? "覆盖安装课堂插件" : "手动安装课堂插件";
  const view =
    checkingStatus && !status
      ? { state: "checking", title: "正在检测课堂助手", label: "检测中", hint: "请稍候。" }
      : prepareView({
          status,
          online: onlineClassroom,
          waiting: Boolean(autoPairUntil),
          waking,
          failed: probeFailed && !downloaded,
          downloaded,
          retryUpdate,
        });

  const stage = canPractice ? 2 : status && blenderReady ? 1 : 0;
  return (
    <>
      {welcome && <header className="game-page-heading">
        <h2>开课准备</h2>
        <ol className="setup-route" aria-label="开课准备进度">
          {["准备课堂助手", "启动 Blender", "开始第一课"].map((label, index) =>
            <li key={label} aria-current={stage === index ? "step" : undefined}>
              <span>0{index + 1}</span>{label}
            </li>
          )}
        </ol>
      </header>}
      <section className="game-prepare game-sheet" aria-label="连接 Blender">
        <div className="prepare-focus">
          <div className="game-connection" data-state={view.state}>
            <strong>{view.label}</strong>
          </div>
          <h2>{welcome && canPractice ? "走进画室" : view.title}</h2>
          <p className="game-setup-next" role="status">
            {welcome && canPractice
              ? "请保持 Blender 打开。第一课，我们从不同角度观察一组静物。"
              : <SetupHint text={notice ?? (welcome && view.state === "ready"
                ? "点击下方按钮，助手会启动 Blender 并连接课堂。窗口打开后，请回到此页。"
                : view.hint)} />}
          </p>
          <div className="game-actions">
            {checkingStatus && !status ? (
              <Action primary disabled>
                正在检测…
              </Action>
            ) : canPractice ? (
              <a
                className="game-primary"
                href={welcome ? FIRST_LESSON : returnHash ?? (saved ? resumeHash(saved) : FIRST_LESSON)}
                onClick={welcome ? undefined : resumeClass}
              >
                {welcome ? "开始第一课" : "已连接，进入画室"}
              </a>
            ) : !status ? (
              <>
                {onlineClassroom && !waking && !downloaded && (
                  <a
                    className="game-primary"
                    href={COMPANION_DOWNLOAD}
                    download
                    onClick={() => setDownloaded(true)}
                  >
                    下载课堂助手
                  </a>
                )}
                {(waking || downloaded || (probeFailed && onlineClassroom)) && (
                  <Action
                    primary={downloaded && !waking}
                    disabled={checking}
                    onClick={() => void check()}
                  >
                    {checking ? "检测中…" : "检测连接"}
                  </Action>
                )}
                {!downloaded && (
                  <a
                    className={onlineClassroom ? "game-secondary" : "game-primary"}
                    href="sketch-classroom://open"
                    aria-disabled={waking || undefined}
                    onClick={(event) => (waking ? event.preventDefault() : wake())}
                  >
                    {waking ? "正在唤醒…" : "启动已安装的助手"}
                  </a>
                )}
                {downloaded && !waking && (
                  <a className="game-secondary" href={COMPANION_DOWNLOAD} download>
                    重新下载
                  </a>
                )}
              </>
            ) : !blenderReady ? (
              <Action primary disabled={checking || picking} onClick={() => void rescan()}>
                {scanning ? "正在重新检测…" : "重新自动检测"}
              </Action>
            ) : view.state === "update" && retryUpdate ? (
              onlineClassroom ? (
                <a className="game-primary" href={COMPANION_DOWNLOAD} download>
                  下载新版助手
                </a>
              ) : (
                <Action primary disabled={checking} onClick={() => void check()}>
                  检测连接
                </Action>
              )
            ) : (
              <Action primary disabled={pairing} onClick={() => void launchFromClassroom()}>
                {pairing ? "正在连接…" : launchLabel}
              </Action>
            )}
          </div>
          <div className="prepare-links">
            {!welcome && !saved && !canPractice && <a href="#/">返回画室首页</a>}
            {welcome && !canPractice && <a href={FIRST_LESSON}>先看第一课，稍后连接</a>}
            {!welcome && saved && !canPractice && resetStage !== "done" && (
              <a href={resumeHash(saved)} onClick={resumeClass}>
                返回学习页面
              </a>
            )}
            <button
              type="button"
              className="prepare-help-toggle"
              aria-label={help ? "收起帮助" : "连接帮助"}
              title={help ? "收起帮助" : "连接帮助"}
              aria-controls="prepare-help"
              aria-expanded={help}
              onClick={() => setHelp(!help)}
            >
              <svg aria-hidden="true" width="23" height="23" viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="1.8">
                <circle cx="16" cy="16" r="13.5"/>
                <path d="M11.9 12.1c.2-5 8.4-5.1 8.4-.1 0 3.6-4.3 3.3-4.3 6.6" strokeWidth="2.3" strokeLinecap="round"/>
                <circle cx="16" cy="23" r="1.45" stroke="none" fill="currentColor"/>
              </svg>
              {help ? "收起帮助" : "连接帮助"}
            </button>
          </div>
        </div>
        {!help && <PrepareArt connected={canPractice} waiting={waking || Boolean(autoPairUntil)} />}
        <div id="prepare-help" hidden={!help}>
          <header className="help-heading">
            <h2>连接帮助</h2>
            <Action disabled={pairing || checking} onClick={() => void check()}>
              <svg aria-hidden="true" width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="M17 8a7 7 0 1 0 0 5M17 3v5h-5" />
              </svg>
              {checking ? "检测中…" : pluginNeedsUpdate ? "重新连接" : "重新检测"}
            </Action>
          </header>
          <div className="game-actions">
            {status && !blenderReady && !canPractice && (
              <Action disabled={checking || picking} onClick={() => void chooseBlender()}>
                选择 Blender 路径
              </Action>
            )}
            {status && !blenderReady && !canPractice && (
              <a href={BLENDER_DOWNLOAD_URL} target="_blank" rel="noopener noreferrer">
                Blender 官方下载
              </a>
            )}
            {onlineClassroom && pluginNeedsUpdate && !retryUpdate && (
              <a href={COMPANION_DOWNLOAD} download>
                下载新版助手
              </a>
            )}
          </div>
          {!status && (
            <p>
              如果文件名没有显示扩展名，请双击 <SetupTag name="安装并启动助手" />。
            </p>
          )}
          {status && (
            <details className="game-repair" name="prepare-connection-more">
              <summary>{pluginGuideTitle}</summary>
              {extensionDownload ? (
                <>
                  <a className="game-secondary" href={PLUGIN_DOWNLOAD} download>
                    下载课堂插件 ZIP
                  </a>
                  <ol className="game-plugin-guide" aria-label={pluginGuideTitle}>
                    <li>
                      点上方按钮下载 <code>{PLUGIN_FILENAME}</code>
                      ，默认在浏览器的「下载」文件夹里。
                    </li>
                    <li>
                      在 Blender 顶部菜单打开「<strong>编辑 / 偏好设置 / 获取扩展</strong>
                      」（也可选「插件」），点右上角下拉菜单， 选「<strong>从磁盘安装…</strong>
                      」。选中刚才的 <code>{PLUGIN_FILENAME}</code>，保持勾选「安装后启用」，
                      {pluginNeedsUpdate ? "确认覆盖安装。" : "确认安装。"}
                      <span className="game-plugin-menu-en" lang="en">
                        Edit / Preferences / Get Extensions / Install from Disk...
                      </span>
                    </li>
                    <li>
                      鼠标移到 Blender 的 3D 视图，按 <kbd className="game-key">N</kbd> 打开侧栏，
                      在「课堂」面板点「接入此窗口」。
                      {!connected && blenderReady && `也可以回到本页点「${launchLabel}」。`}
                      {connected &&
                        pluginNeedsUpdate &&
                        "若尚未重载插件，可回到本页点「重新连接」。"}
                      {!connected && pluginNeedsUpdate && "覆盖安装后可点「重新连接」。"}
                    </li>
                  </ol>
                </>
              ) : (
                <p>当前站点暂无匹配的插件包，请使用配套的课堂助手。</p>
              )}
            </details>
          )}
          {status && (blenderReady || connected) && (
            <details className="game-repair" name="prepare-connection-more">
              <summary>{connected ? "换用另一扇 Blender 窗口" : "使用已经打开的 Blender"}</summary>
              <ol className="game-attach-guide">
                <li>切到要使用的 Blender 窗口，把鼠标移到 3D 视图上。</li>
                <li>
                  按 <kbd className="game-key">N</kbd> 打开侧栏，点「课堂 / 接入此窗口」。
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
                  ["课堂插件版本", addonVersion ?? "未知"],
                  ["课程要求", "v" + CLASSROOM_ADDON_VERSION + " 或更高"],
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
          <details
            className="game-repair"
            name="prepare-connection-more"
            aria-labelledby="game-progress-title"
          >
            <summary id="game-progress-title">重置学习进度、收藏与本地缓存</summary>
            {resetStage === "confirm" ? (
              <div className="game-repair-confirm" role="group" aria-label="确认重置学习进度">
                <p>
                  确认清空全部学习进度、答题记录与本机作业画面缓存吗？名画收藏也会清空，此操作无法撤销。
                </p>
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
                      重置会清空名画收藏，并从第一课重新开始。Blender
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
          </details>
        </div>
      </section>
    </>
  );
}

export function BlenderClassroom({ welcome = false }: { welcome?: boolean }) {
  const connection = useBlenderConnection();

  useEffect(() => {
    document.title = (welcome ? "开课准备" : "准备工具") + " · " + courseTitle;
  }, [welcome]);

  return (
    <main className="blender-game blender-course studio-setup">
      <CourseTopbarHome setup />
      <div className="game-wrap game-main">
        <PrepareTools welcome={welcome} status={connection.status} checkingStatus={connection.state === "checking"} />
      </div>
    </main>
  );
}
