import { useEffect, useRef, useState } from "react";
import type { AttemptView } from "../../../services/local-connector/src/protocol";
import {
  archiveHomework,
  bestSavedShadowStars,
  classroomStatus,
  createShadowAttempt,
  gradeShadow,
  listHomework,
  loadShadowSubmission,
  requestLocal as requestClassroom,
  runClassroomCommand,
  submitOutcome,
  type HomeworkEntry,
  type ShadowGrade,
} from "./blender-classroom-live";
import { setCheckAnchor } from "./course/check-anchor";
import {
  markShadowResultRevealed,
  readShadowPrediction,
  saveShadowPrediction,
  shadowPredictionSentence,
  shadowResultRevealed,
} from "./course/shadow-prediction";
import { attachHomeworkToEvidence, recordScoreEvidence } from "./course/knowledge";
import { LocalImage } from "./course/local-image";
import {
  anyRendering,
  imageDetail,
  imageLabel,
  imageStateOf,
  imageUrlOf,
  savedNote,
} from "./homework-image";
import { useRenderWatch } from "./render-watch";
import {
  blockingDiagnosis,
  diagnose,
  type ConnectionStatus,
  type Diagnosis,
} from "./connection-diagnosis";
import { statusAfterLaunch, windowSelected } from "./prepare-launch";
import { openLessonIds } from "./course/course-data";
import { CourseTopbarUnit } from "./course/topbar";
import { BlenderViewportStage } from "./course/blender-viewport";
import catalog from "../../../docs/design/levels/light-unit.levels.json";
import "./sketch-paper.css";
import "./course/course-page.css";
import "./blender-classroom.css";

const assets = "/blender-lessons";
const api = "/local-blender/v1";
/** 影子进格关卡的 lessonId：归档与「我的作业」按关卡查都用这一个（P0-38 §7）。 */
const shadowLessonId = "light-01-shadow-tile";
const { levels } = catalog;

type Level = (typeof levels)[number];
type View = { page: "map" | "prepare" } | { page: "level"; index: number };
type Connection = ConnectionStatus;
type PairCode = { code: string; expiresAt: string; rotated?: boolean };

function readView(): View {
  const hash = window.location.hash;
  if (hash === "#prepare") return { page: "prepare" };
  const match = /^#level\/([1-3])$/.exec(hash);
  if (match) return { page: "level", index: Number(match[1]) - 1 };
  return { page: "map" };
}

function imageFor(level: Level, state: "start" | "solved") {
  return `${assets}/levels/${level.id}-${state}.jpg`;
}

/** 关卡 feedback 按分数从高到低取第一条够到的。文案来自关卡配置。 */
function feedbackFor(level: Level, score: number): string {
  const tiers = [...level.feedback].sort((left, right) => right.minScore - left.minScore);
  return tiers.find((tier) => score >= tier.minScore)?.text ?? "";
}

async function localRequest(path: string, method: "GET" | "POST" = "GET"): Promise<unknown> {
  const response = await fetch(api + path, { method, signal: AbortSignal.timeout(6000) });
  if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) {
    throw new Error("Local connector unavailable");
  }
  return response.json() as Promise<unknown>;
}

function isConnection(value: unknown): value is Connection {
  if (!value || typeof value !== "object") return false;
  const data = value as Partial<Connection>;
  return (
    typeof data.protocolVersion === "string" &&
    typeof data.blender?.state === "string" &&
    (data.blender.version == null || typeof data.blender.version === "string") &&
    typeof data.extension?.state === "string"
  );
}

const blenderState: Record<string, string> = {
  unconfigured: "未配置路径",
  incompatible: "版本不兼容",
  ready: "已就绪",
  starting: "启动中",
  running: "已运行",
};
const extensionState: Record<string, string> = {
  unpaired: "未配对",
  online: "在线",
  offline: "已离线",
  incompatible: "版本不兼容",
};

function ConnectionLine({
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
  const invalid =
    status?.blender.state === "incompatible" || status?.extension.state === "incompatible";
  const state = invalid ? "invalid" : connected ? "online" : checking ? "checking" : "offline";
  return (
    <div className="game-connection" data-state={state}>
      <span>网页</span>
      <span className="game-connection-line" aria-hidden="true" />
      <span>Blender</span>
      <strong>
        {invalid ? "版本不符" : connected ? "插件在线" : checking ? "检测中" : "未连接"}
      </strong>
    </div>
  );
}

/** P0-38 诊断卡：把 /status 增量字段翻成一句原因 + 一个可执行动作。 */
function DiagnosisLine({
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
    update_extension: "安装插件 0.2.4 后重新配对",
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

function PrepareTools({
  status,
  onStatus,
}: {
  status: Connection | undefined;
  onStatus: (status: Connection | undefined) => void;
}) {
  const [checking, setChecking] = useState(false);
  const [notice, setNotice] = useState("");
  const [pair, setPair] = useState<PairCode>();
  const [autoPairUntil, setAutoPairUntil] = useState(0);
  const [confirmRepair, setConfirmRepair] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const blenderReady = status?.blender.state === "ready" || status?.blender.state === "running";
  const unpaired = status?.extension.state === "unpaired";
  const pairExpired = pair ? new Date(pair.expiresAt).getTime() <= now : false;
  /** §9：有 selection 键就以选定窗口为准；老连接器没有这个键，走第 8 节旧路径。 */
  const selection = status?.extension.selection;
  const candidates = status?.extension.candidates ?? [];
  const selectedShort = selection?.sessionId?.slice(0, 8);
  const documentName = selection?.document?.name ?? "未命名";
  const [attachGuide, setAttachGuide] = useState(false);
  const selectionReady = selection?.state === "selected_online";
  const extensionReady = selection ? selectionReady : status?.extension.state === "online";
  /** 连接配对这一步按「选定了窗口」算完成，插件装好但还没选窗口不算。 */
  const pairingDone = extensionReady;
  /**
   * 非 §9 路径（老连接器）的启动入口：连接器还没回报，或 Blender 已就绪但窗口未选定，
   * 都得把「启动并连接 Blender」留在页面上——否则连接器一断，页面上没有任何可点的下一步。
   */
  const offerLaunch =
    !selection &&
    !extensionReady &&
    !autoPairUntil &&
    (status == null || status.blender.state === "ready");

  // 短码有效期按秒走；到期就把码收起，明确告诉学生要重新取，而不是留一个点不动的旧码。
  useEffect(() => {
    if (!pair) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [pair]);

  useEffect(() => {
    if ((!pair || pairExpired) && !autoPairUntil) return;
    let active = true;
    let pending = false;
    const timer = window.setInterval(async () => {
      if (pending) return;
      if (autoPairUntil && Date.now() >= autoPairUntil) {
        setAutoPairUntil(0);
        setNotice(
          "Blender 已启动，课堂还没有收到配对确认。请确认课堂插件已启用，或手动获取配对码。",
        );
        return;
      }
      pending = true;
      try {
        const data = await requestClassroom<Connection>("/status");
        const selected =
          data.extension.selection?.state === "selected_online" ||
          (!data.extension.selection && data.extension.state === "online");
        if (active && isConnection(data) && selected) {
          onStatus(data);
          setPair(undefined);
          setAutoPairUntil(0);
          setNotice("已选定这扇 Blender 窗口，可以回到课堂打开练习。");
        }
      } catch {
        // 保留仍有效的短码，学生可继续配对或主动检测。
      } finally {
        pending = false;
      }
    }, 2_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [autoPairUntil, onStatus, pair, pairExpired]);

  /**
   * 启动后追连接：点「启动并连接」时连接器可能还没把窗口选定，
   * 之前只在有短码或自动配对窗口时轮询，页面就停在「未连接」，要手动检测一次。
   * 这里只要「Blender 在启动中、窗口还没选定」就持续轮询，选定后自动停下。
   */
  const blenderStarting = status?.blender.state === "ready" || status?.blender.state === "running";
  const waitingForWindow = Boolean(blenderStarting && status && !extensionReady);
  useEffect(() => {
    if (!waitingForWindow) return;
    let active = true;
    let pending = false;
    let rounds = 0;
    const timer = window.setInterval(async () => {
      if (pending) return;
      rounds += 1;
      pending = true;
      try {
        const data = await requestClassroom<Connection>("/status");
        if (!active || !isConnection(data)) return;
        const selected =
          data.extension.selection?.state === "selected_online" ||
          (!data.extension.selection && data.extension.state === "online");
        // 每次拿到新状态都推给页面，哪怕还没选定：Blender 就绪与否要跟着变。
        onStatus(data);
        if (selected) {
          setPair(undefined);
          setAutoPairUntil(0);
          setNotice("已选定这扇 Blender 窗口，可以回到课堂打开练习。");
        }
      } catch {
        // 连接器暂时读不到：下一轮继续。
      } finally {
        pending = false;
        // 追 60 秒还没选定就停，交给学生点「检测连接」。
        if (rounds >= 30 && active) window.clearInterval(timer);
      }
    }, 2_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [waitingForWindow, onStatus]);

  const [extensionDownload, setExtensionDownload] = useState(false);
  useEffect(() => {
    const request = new AbortController();
    void fetch("/downloads/sketch_classroom.zip", {
      method: "HEAD",
      signal: request.signal,
    })
      .then((response) => {
        setExtensionDownload(
          response.ok && !response.headers.get("Content-Type")?.startsWith("text/html"),
        );
      })
      .catch(() => {});
    return () => request.abort();
  }, []);

  async function check() {
    setChecking(true);
    setNotice("");
    try {
      await localRequest("/browser/session", "POST");
      const data = await localRequest("/status");
      if (!isConnection(data)) throw new Error("Invalid status");
      onStatus(data);
      const currentSelection = data.extension.selection;
      if (
        currentSelection
          ? currentSelection.state === "selected_online"
          : data.extension.state === "online"
      ) {
        if (pair || autoPairUntil) setNotice("已选定这扇 Blender 窗口，可以回到课堂打开练习。");
        setPair(undefined);
        setAutoPairUntil(0);
      }
    } catch {
      onStatus(undefined);
      setPair(undefined);
      setNotice(
        "本机连接器暂未连上。点「启动并连接 Blender」再试一次；若仍失败，请双击离线课堂包里的「启动课堂」，再检测连接。",
      );
    } finally {
      setChecking(false);
    }
  }

  /**
   * P0-38：在线也能重配。二次确认后才 POST /pairing-codes（发码即重配），
   * rotated 表示这次换了目标——旧窗口当场失效，新短码只在想用的窗口输入。
   */
  async function issuePairCode() {
    setChecking(true);
    setNotice("");
    try {
      const data = await localRequest("/pairing-codes", "POST");
      const result = data as Partial<PairCode> | null;
      if (typeof result?.code !== "string" || typeof result.expiresAt !== "string")
        throw new Error("Invalid pairing code");
      setPair({ code: result.code, expiresAt: result.expiresAt, rotated: result.rotated === true });
      setConfirmRepair(false);
      setNotice(
        result.rotated
          ? "已重新配对。旧窗口当场失效；只在你正在用的 Blender 窗口输入下面的新短码。"
          : "课堂已生成短码。在 Blender 按 N，打开「课堂」面板输入短码。",
      );
    } catch {
      setNotice("重配未完成。请确认连接器仍在本机运行，再试一次。");
    } finally {
      setChecking(false);
    }
  }

  async function launchFromClassroom() {
    setChecking(true);
    setNotice("");
    try {
      // 启动回执不是 /status。先丢掉它，再读连接状态；窗口稍后才上线时继续轮询。
      const data = await statusAfterLaunch(
        () => requestClassroom("/setup/blender-launch", {}),
        () => requestClassroom<Connection>("/status"),
      );
      onStatus(data);
      if (windowSelected(data)) {
        setNotice("已选定新启动的 Blender 窗口，可以回到课堂打开练习。");
      } else {
        setAutoPairUntil(Date.now() + 60_000);
        setNotice("课堂正在启动 Blender 并自动连接，连上后这里会自动更新，不用再点检测。");
      }
    } catch (cause) {
      setNotice(cause instanceof Error ? cause.message : "Blender 启动失败，请重新检测。");
    } finally {
      setChecking(false);
    }
  }

  async function action(path: "/setup/blender-picker") {
    setChecking(true);
    setNotice("");
    try {
      await localRequest(path, "POST");
      setNotice("已请求打开本机文件选择器。选好 Blender 后重新检测。");
    } catch {
      setNotice("操作未完成，请重新检测连接。");
    } finally {
      setChecking(false);
    }
  }

  function scrollToPair() {
    setConfirmRepair(true);
    document.getElementById("game-pair-action")?.scrollIntoView({ block: "center" });
  }

  return (
    <>
      <header className="game-page-heading">
        <h1>准备工具</h1>
        <p>从这里启动 Blender，课堂会自动完成连接。</p>
      </header>
      <div className="game-prepare">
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
        <section className="game-preflight game-sheet" aria-labelledby="game-setup-title">
          <h2 id="game-setup-title">本机连接</h2>
          <ConnectionLine status={status} checking={checking} />
          <dl className="game-status-list">
            <div>
              <dt>连接器</dt>
              <dd>{status ? `协议 ${status.protocolVersion}` : "未检测"}</dd>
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
      <p className="game-support">
        外部 AI 工具（MCP）：先启用课堂插件并配对，服务发布后由连接器提供配置。
      </p>
    </>
  );
}

function Stamp({ count }: { count: number }) {
  return (
    <span className="game-stamps" aria-label={`${count} 星`}>
      {Array.from({ length: count }, (_, index) => (
        <svg key={index} className="game-stamp" viewBox="0 0 44 44" aria-hidden="true">
          <path d="M22 3C33 2 41 11 41 22C41 33 34 41 22 41C11 42 3 33 3 22C2 11 11 3 22 3Z" />
          <path d="m22 10 3.5 7 8 .8-5.8 5.6 1.6 8-7.3-4-7.2 4 1.6-8-5.8-5.6 8-.8Z" />
        </svg>
      ))}
    </span>
  );
}

function soundEffect(kind: "pencil" | "stamp" | "paper") {
  if (!window.AudioContext) return;
  const context = new AudioContext();
  const duration = kind === "stamp" ? 0.2 : 0.12;
  const buffer = context.createBuffer(
    1,
    Math.ceil(context.sampleRate * duration),
    context.sampleRate,
  );
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++)
    data[i] = (Math.random() * 2 - 1) * Math.exp((-i / data.length) * 5);
  const source = context.createBufferSource();
  const filter = context.createBiquadFilter();
  filter.type = kind === "stamp" ? "lowpass" : "bandpass";
  filter.frequency.value = kind === "stamp" ? 320 : kind === "paper" ? 1200 : 2600;
  const gain = context.createGain();
  gain.gain.value = 0.2;
  source.buffer = buffer;
  source.connect(filter).connect(gain).connect(context.destination);
  source.onended = () => {
    void context.close();
  };
  source.start();
}

function Thumbnail({ level, state }: { level: Level; state: "locked" | "current" | "done" }) {
  if (state === "done")
    return <img src={imageFor(level, "solved")} alt={`${level.title} · 完成构图`} />;
  return (
    <svg
      className="game-thumbnail"
      viewBox="0 0 240 130"
      aria-label={`${level.title}构图草稿`}
      role="img"
    >
      <path
        className="thumbnail-shadow"
        d={
          level.index === 1
            ? "M36 96 96 91 134 106 79 113Z M136 86Q225 65 230 98 205 115 143 104Z"
            : "M20 100 84 92 144 105 93 116Z M135 84Q167 65 223 87 248 112 146 110Z"
        }
      />
      <path d="M31 53 55 31 103 34 83 55ZM31 53v42l52 7V55m20-21v53l-20 15" />
      <path d="M184 91c-12 12-34 12-48 1-14-10-16-32-6-45 11-14 34-18 48-6 15 11 18 36 6 50Z" />
      {level.index === 1 && (
        <path className="thumbnail-guide" d="m42 104 22-12 35 2-18 15Z M13 114l185 10" />
      )}
    </svg>
  );
}

function LevelMap({ status, savedStars }: { status: Connection | undefined; savedStars: number }) {
  const current = savedStars > 0 ? 1 : 0;

  return (
    <>
      <header className="game-map-heading">
        <div>
          <h1>{catalog.unit.title}</h1>
          <p>移动一盏灯，观察投影怎样交代形体。</p>
        </div>
        <ConnectionLine status={status} />
      </header>
      <section className="game-book" aria-label="光影练习路径">
        <svg
          className="game-path game-path-wide"
          viewBox="0 0 1200 540"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path d="M20 254C87 249 128 207 197 210S318 262 355 322S466 438 550 416S663 345 730 254S858 141 943 187S1073 278 1021 345S963 405 1167 461" />
          <path d="M19 259C104 253 128 212 200 215S318 267 350 321S463 443 552 420S665 351 734 260S857 146 941 191S1077 284 1026 350S972 407 1167 466" />
        </svg>
        <svg
          className="game-path game-path-small"
          viewBox="0 0 340 820"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path d="M16 45C124 22 303 78 298 170S26 214 30 333 308 346 306 477 42 524 41 655 141 722 260 799" />
        </svg>
        <ol className="game-nodes">
          {levels
            .filter((level) => openLessonIds.includes(level.id))
            .map((level, index) => {
              const stars = index === 0 ? savedStars : 0;
              const state = stars > 0 ? "done" : current === index ? "current" : "locked";
              return (
                <li className="game-node" key={level.id} data-state={state}>
                  <div className="game-node-picture">
                    <Thumbnail level={level} state={state} />
                  </div>
                  <div className="game-node-meta">
                    <span className="game-index">{String(level.index).padStart(2, "0")}</span>
                    <div>
                      <h2>{level.title}</h2>
                      <p>亲手操作</p>
                    </div>
                  </div>
                  {state === "current" && <p className="game-annotation">从这里开始</p>}
                  {state === "current" && index === 0 && (
                    <a className="game-primary" href="#level/1">
                      进入实练
                    </a>
                  )}
                  {state === "locked" && <p className="game-annotation game-locked">未开放</p>}
                  {state === "done" && (
                    <div className="game-node-complete">
                      <Stamp count={stars} />
                      {index === 0 && <a href="#level/1">打开已保存练习</a>}
                    </div>
                  )}
                </li>
              );
            })}
        </ol>
      </section>
    </>
  );
}

export function LiveShadowLevel({
  sound,
  onSaved,
}: {
  sound?: boolean;
  onSaved: (stars: number) => void;
}) {
  const level = levels[0]!;
  const [attempt, setAttempt] = useState<AttemptView>();
  const [grade, setGrade] = useState<ShadowGrade>();
  const [submissionId, setSubmissionId] = useState<string>();
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [hint, setHint] = useState(false);
  const [explanation, setExplanation] = useState("");
  const [prediction, setPrediction] = useState<"front" | "back" | undefined>(readShadowPrediction);
  const [shadowTold, setShadowTold] = useState(() => shadowResultRevealed());
  const [homework, setHomework] = useState<HomeworkEntry[]>([]);
  const [homeworkNote, setHomeworkNote] = useState("");
  /** 左栏两页翻：操作指引 / 这次检查。固定画布装不下两段，就按页翻，不内滚。 */
  const [panel, setPanel] = useState<"guide" | "check">("guide");
  const homeworkIds = useRef(new Map<string, string>());
  const coverage = grade?.terms.find(({ id }) => id === "cover");
  const tip = grade?.terms.find(({ id }) => id === "tip-band");
  const yellowLine = level.scene.overlays?.find(({ id }) => id === "limit-line")?.from?.[1];
  const connected = attempt?.state === "connected";
  const score = grade ? Math.round(grade.score * 100) : undefined;

  // 作业按 lessonId 跨多次练习汇总：换练习／重开也读同一关，重开后旧作业仍在。
  useEffect(() => {
    let active = true;
    void listHomework(shadowLessonId).then((list) => {
      if (active) setHomework(list);
    });
    return () => {
      active = false;
    };
  }, []);

  // P0-51：图异步渲染。列表里还有「正在渲染」就每隔两秒重取，渲完自动换成正式图或预览图。
  useRenderWatch(anyRendering(homework), () => {
    void listHomework(shadowLessonId).then(setHomework);
  });

  useEffect(() => {
    if (!prediction) return;
    if (grade?.passed || homework.some((entry) => entry.passed)) {
      markShadowResultRevealed();
      setShadowTold(true);
    }
  }, [prediction, grade?.passed, homework]);

  async function work(action: () => Promise<void>) {
    setError("");
    setNotice("");
    setHomeworkNote("");
    setPending(true);
    try {
      await action();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "连接中断，请重新检测。");
    } finally {
      setPending(false);
    }
  }

  async function open(restart = false) {
    await work(async () => {
      const state = await classroomStatus();
      const savedSubmission = !restart && state.attempt?.submissionId;
      if (!savedSubmission) {
        const issue = blockingDiagnosis(state, "open_exercise");
        if (issue) throw new Error(issue.detail || issue.title);
      }
      const current =
        restart && attempt
          ? await createShadowAttempt(attempt.attemptId)
          : (state.attempt ?? (await createShadowAttempt()));
      setAttempt(current);
      if (current.submissionId) {
        const saved = await loadShadowSubmission(current.submissionId);
        setGrade(saved.grade);
        setSubmissionId(saved.submissionId);
        onSaved(saved.grade.stars);
      } else {
        setSubmissionId(undefined);
        setGrade(undefined);
        if (restart) setExplanation("");
      }
      const result = await runClassroomCommand(current.attemptId, "open_exercise");
      if (!result?.snapshot) throw new Error("Blender 未返回练习状态。请重新打开练习。");
      setAttempt({
        ...current,
        initialSnapshot: current.initialSnapshot ?? result.snapshot,
        state: "connected",
      });
      setNotice(
        current.submissionId
          ? "已恢复上次保存的课堂练习，Blender 窗口已切到前面。"
          : "个人练习已打开，Blender 窗口已切到前面。点击「定位主光」继续。",
      );
    });
  }

  async function act(command: "select_key_light" | "read_scene") {
    if (!attempt) return;
    await work(async () => {
      setGrade(undefined);
      const result = await runClassroomCommand(attempt.attemptId, command);
      if (command === "select_key_light") {
        setNotice("已选中主光。切回 Blender，使用 3D 视口里的原生移动工具，沿绿色 Y 轴拖动主光。");
        return;
      }
      const next = gradeShadow(attempt.initialSnapshot, result?.snapshot);
      setGrade(next);
      // 检查完把左栏翻到「这次检查」：分数、覆盖与作业图都在那一页，不用自己找。
      setPanel("check");
      // 判分项即知识证据：同一次检查（attempt + command）重复保存不增加记录。
      recordScoreEvidence({
        lessonId: shadowLessonId,
        attemptId: attempt.attemptId,
        commandId: result.commandId,
        passed: next.passed,
        terms: next.terms,
      });
      if (sound && next.passed) soundEffect("stamp");
      // 记下同次锚点，供「比」页按 commandId 定位这次检查的画面。
      setCheckAnchor({
        attemptId: attempt.attemptId,
        commandId: result.commandId,
        passed: next.passed,
      });
      // 评分即存档：同一次检查只归档一条；重试沿用同一 homeworkId，连接器按 commandId 去重。
      const homeworkId = homeworkIds.current.get(result.commandId) ?? crypto.randomUUID();
      homeworkIds.current.set(result.commandId, homeworkId);
      try {
        const saved = await archiveHomework(attempt.attemptId, {
          homeworkId,
          commandId: result.commandId,
          lessonId: shadowLessonId,
          score: next.score,
          stars: next.stars,
          passed: next.passed,
          // 判分项明细随作业存到连接器，知识证据由它推出（P0-25）。
          terms: next.terms.map((term) => ({ id: term.id, hit: term.hit })),
        });
        attachHomeworkToEvidence(attempt.attemptId, result.commandId, homeworkId);
        setHomework(await listHomework(shadowLessonId));
        // 渲染中／预览／缺图各说各的：别把「稍后出现」说成「已可查看」。
        setHomeworkNote(savedNote(imageStateOf(saved)));
      } catch {
        // 出图或保存失败不影响分数显示，只说明这次作业的保存状态。
        setHomeworkNote("分数已算出，这次作业未存下。可更新课堂插件后再检查一次。");
      }
      // 把本次评分回填到连接器，v0.2 账本据此把用过的操作记为「掌握」。
      // 回填失败不抹掉分数，只提示——账本晚一次同步不影响这一次的判分显示。
      try {
        await submitOutcome(attempt.attemptId, {
          achieved: next.passed,
          ...(next.stars > 0 ? { score: next.stars } : {}),
        });
      } catch {
        setNotice("分数已算出，能力记录暂未同步。可重新检查一次再刷新页面。");
      }
    });
  }

  async function save() {
    if (!attempt || !grade?.passed || !explanation.trim()) return;
    await work(async () => {
      const result = await runClassroomCommand(attempt.attemptId, { explanation });
      if (!result?.submissionId) throw new Error("练习还未确认保存。请打开练习查看。");
      const finalGrade = gradeShadow(attempt.initialSnapshot, result.snapshot);
      setGrade(finalGrade);
      setAttempt({ ...attempt, state: "submitted" });
      setSubmissionId(result.submissionId);
      // 以保存时的最终评分再回填一次，确保账本记的是已确认的那一次。
      try {
        await submitOutcome(attempt.attemptId, {
          achieved: finalGrade.passed,
          ...(finalGrade.stars > 0 ? { score: finalGrade.stars } : {}),
        });
      } catch {
        // 保存本身已成功；账本同步失败只影响能力视图，不回滚保存。
      }
      onSaved(finalGrade.stars);
      setNotice(
        finalGrade.passed ? "练习和复盘已保存到这台电脑。" : "已保存，最终场景未达到过关条件。",
      );
    });
  }

  return (
    <>
      <nav className="game-breadcrumb" aria-label="当前位置">
        <a href="#map">光影</a> / 1 · {level.title}
      </nav>
      <div className="practice-unified-spread">
        <div className="practice-guide-column">
          <span className="practice-kicker">光影 · {level.title}</span>
          <header>
            <h1 className="slide-title">{level.title}</h1>
            <p>{level.goal}</p>
          </header>
          <div className="practice-progress-track" aria-hidden="true">
            <div
              className="practice-progress-fill"
              style={{
                width: `${score !== undefined ? Math.max(15, score) : connected ? 35 : 10}%`,
              }}
            />
          </div>
          <div className="shadow-page-flip" role="tablist" aria-label="左栏翻页">
            <button
              type="button"
              role="tab"
              aria-selected={panel === "guide"}
              onClick={() => setPanel("guide")}
            >
              操作指引
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={panel === "check"}
              onClick={() => setPanel("check")}
            >
              这次检查{score === undefined ? "" : ` · 命中度 ${score}%`}
            </button>
          </div>
          {panel === "guide" && (
            <div className="slide-shadow-instructions">
              <fieldset className="game-live-prediction">
                <legend>先预测：主光往画面深处移，立方体的影子会往哪边伸？</legend>
                <label>
                  <input
                    type="radio"
                    name="shadow-direction"
                    checked={prediction === "front"}
                    disabled={prediction !== undefined}
                    onChange={() => setPrediction(saveShadowPrediction("front"))}
                  />
                  往画面前方
                </label>
                <label>
                  <input
                    type="radio"
                    name="shadow-direction"
                    checked={prediction === "back"}
                    disabled={prediction !== undefined}
                    onChange={() => setPrediction(saveShadowPrediction("back"))}
                  />
                  往画面深处
                </label>
              </fieldset>
              {prediction && (grade?.passed || shadowTold) && (
                <p className="game-annotation" role="status">
                  {shadowPredictionSentence(prediction)}
                </p>
              )}
              <ol className="game-live-steps">
                <li>打开个人练习，定位主光。</li>
                <li>在 Blender 用「移动」工具沿绿色 Y 轴拖动主光，观察立方体的影子往哪边伸。</li>
                <li>确认移动后，回此页检查影子落点。</li>
              </ol>
              <p className="game-live-note">
                这一关要动的动作：
                <strong>G</strong> 移动 → <strong>Y</strong> 限定在前后方向 → <strong>Enter</strong>{" "}
                确认；改错了按 <strong>Esc</strong> 取消，或用 <strong>Ctrl + Z</strong> 撤销。
              </p>{" "}
              <div className="game-support tool-hint">
                <p className="tool-hint-title">怎么操作：沿 Y 轴移动主光</p>
                <div className="tool-hint-body">
                  <p>
                    左侧工具栏选「移动（Move）」，拖动绿色箭头。看不到箭头时按 N 打开侧栏，改「项目
                    → 变换 → 位置 Y」。熟悉后可按 G、Y，再按 Enter 确认。
                  </p>
                  <dl>
                    <div>
                      <dt>快捷键</dt>
                      <dd>G → Y → Enter（Esc 取消）</dd>
                    </div>
                    <div>
                      <dt>菜单路径</dt>
                      <dd>物体 → 变换 → 移动</dd>
                    </div>
                  </dl>
                </div>
              </div>
              <div className="game-actions">
                <button
                  type="button"
                  className="game-primary"
                  disabled={pending}
                  onClick={() => void open()}
                >
                  {submissionId ? "查看已保存练习" : connected ? "重新连接练习" : "打开练习"}
                </button>
                <button
                  type="button"
                  className="game-secondary"
                  disabled={pending || !connected || Boolean(submissionId)}
                  onClick={() => void act("select_key_light")}
                >
                  定位主光
                </button>
                <button
                  type="button"
                  className="game-secondary"
                  disabled={pending || !connected || Boolean(submissionId)}
                  onClick={() => void act("read_scene")}
                >
                  检查影子
                </button>
                <button
                  type="button"
                  className="game-text-button"
                  aria-expanded={hint}
                  onClick={() => setHint(!hint)}
                >
                  {hint ? "合上提示" : "翻看提示"}
                </button>
                <a href="#prepare">准备工具</a>
              </div>
              {submissionId && (
                <button
                  className="game-secondary"
                  disabled={pending}
                  onClick={() => void open(true)}
                >
                  再练一次
                </button>
              )}
              {(pending || notice) && (
                <p className="game-annotation" role="status">
                  {pending ? "正在与 Blender 通信…" : notice}
                </p>
              )}
              {error && (
                <p className="game-error" role="alert">
                  {error}
                </p>
              )}
              <aside
                className="game-hints game-annotation"
                aria-label="提示卡"
                aria-hidden={!hint}
                data-open={hint || undefined}
              >
                {level.hints.map(({ text }) => (
                  <p key={text}>{text}</p>
                ))}
              </aside>
            </div>
          )}
          {panel === "check" && (
            <div className="game-tracker" aria-labelledby="game-tracker-title">
              <h2 id="game-tracker-title">这次检查</h2>
              <div className="game-score" aria-live="polite">
                <span>命中度</span>
                <strong>{score === undefined ? "—" : `${score}%`}</strong>
              </div>
              {score !== undefined && (
                <div
                  className="game-hatch-meter"
                  role="progressbar"
                  aria-label="命中度"
                  aria-valuenow={score}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <span style={{ width: `${score}%` }} />
                </div>
              )}
              {coverage && tip && (
                <dl className="game-run-stats">
                  <div>
                    <dt>红格覆盖</dt>
                    <dd>{Math.round(coverage.value * 100)}%</dd>
                  </div>
                  <div>
                    <dt>立方体影尖</dt>
                    <dd>
                      {coverage.value < 0.05
                        ? "影子尚未进格"
                        : yellowLine !== undefined && tip.value < yellowLine
                          ? "已越过黄线"
                          : "在黄线内"}
                    </dd>
                  </div>
                </dl>
              )}
              {grade && <p>{feedbackFor(level, grade.score)}</p>}
              {grade?.passed && (
                <section className="game-reward game-sheet" aria-labelledby="game-reward-title">
                  <h3 id="game-reward-title">过关</h3>
                  <Stamp count={grade.stars} />
                  <figure>
                    <img src={`${assets}/${level.reveal.image}`} alt={level.reveal.work} />
                    <figcaption>{level.reveal.work}</figcaption>
                  </figure>
                  <p className="game-annotation">{level.reveal.caption}</p>
                  {!submissionId && (
                    <div className="visual-judge-box">
                      <p className="visual-judge-title">点选你的观察结论即可保存练习（无需打字）</p>
                      <div className="visual-chip-row">
                        {[
                          "主光往画面深处移，影子朝背离光源的前方伸出",
                          "投影落在红格里，影尖停在黄线前",
                          "物体不动，只移动主光就改变了投影方向和长短",
                        ].map((choice) => (
                          <button
                            key={choice}
                            type="button"
                            className="visual-chip"
                            data-selected={explanation === choice || undefined}
                            onClick={() => setExplanation(choice)}
                          >
                            {choice}
                          </button>
                        ))}
                      </div>
                      <details className="optional-note-details">
                        <summary>补充一句个人笔记（选填）</summary>
                        <input
                          id="light-reflection"
                          value={explanation}
                          maxLength={240}
                          placeholder="选填：写下你的观察"
                          onChange={(event) => setExplanation(event.currentTarget.value)}
                        />
                      </details>
                      <button
                        type="button"
                        className="game-primary"
                        disabled={pending}
                        onClick={() => {
                          if (!explanation.trim()) {
                            setExplanation("主光往画面深处移，影子朝背离光源的前方伸出");
                          }
                          void save();
                        }}
                      >
                        保存练习
                      </button>
                    </div>
                  )}
                </section>
              )}
              {homeworkNote && (
                <p className="game-annotation" role="status">
                  {homeworkNote}
                </p>
              )}
              <section className="game-homework" aria-labelledby="game-homework-title">
                <h3 id="game-homework-title">我的作业</h3>
                {homework.length === 0 ? (
                  <p className="game-annotation">
                    检查并得到分数后，这里会留下这一次的画面与成绩；刷新、断网、重开都能查。
                  </p>
                ) : (
                  <ol>
                    {homework.map((entry) => {
                      const state = imageStateOf(entry);
                      const src = imageUrlOf(entry);
                      return (
                        <li key={entry.homeworkId}>
                          {src ? (
                            <a
                              href={src}
                              target="_blank"
                              rel="noopener"
                              aria-label={`打开 ${new Date(entry.savedAt).toLocaleString("zh-CN")} 的作业大图`}
                            >
                              <LocalImage
                                src={src}
                                alt={`作业画面 · 命中度 ${Math.round(entry.score * 100)}%`}
                              />
                              {state === "preview" && (
                                <span className="game-homework-badge">预览图</span>
                              )}
                            </a>
                          ) : (
                            <div className="game-homework-missing">
                              <span>{imageLabel(state)}</span>
                              <p>{imageDetail(state)}</p>
                            </div>
                          )}
                          <p>
                            <strong>
                              {entry.passed ? "通过" : "未通过"} · {Math.round(entry.score * 100)}%
                            </strong>
                            {entry.stars > 0 && <span> · {entry.stars} 星</span>}
                          </p>
                          <time dateTime={entry.savedAt}>
                            {new Date(entry.savedAt).toLocaleString("zh-CN")}
                          </time>
                        </li>
                      );
                    })}
                  </ol>
                )}
              </section>
            </div>
          )}
        </div>
        <BlenderViewportStage
          lessonTitle={`光影 · ${level.title}`}
          connected={connected}
          mediaContent={
            <figure className="game-task-figure">
              <div className="game-task-image">
                <img src={imageFor(level, "start")} alt="立方体和球体放在地面上的起始场景" />
              </div>
              <figcaption>起始构图 · 移动主光让立方体投影落进红格并停在黄线前</figcaption>
            </figure>
          }
          onOpenExercise={() => void open()}
          openDisabled={pending}
          onQuickCheck={connected && !submissionId ? () => void act("read_scene") : undefined}
          quickCheckLabel="检查影子"
          quickCheckDisabled={pending}
          stepHint={level.goal}
        />
      </div>
    </>
  );
}

const CONNECTION_RETRY_DELAYS = [3_000, 8_000, 20_000];

export function BlenderClassroom() {
  const [view, setView] = useState(readView);
  const [savedStars, setSavedStars] = useState(0);
  const [status, setStatus] = useState<Connection>();
  const [needsManualCheck, setNeedsManualCheck] = useState(false);
  const [checkNonce, setCheckNonce] = useState(0);

  // 连接器不在时按 3、8、20 秒退避检测三次，之后停手，改为手动重新检测。
  useEffect(() => {
    let active = true;
    const timers: number[] = [];

    async function check() {
      try {
        const current = await classroomStatus();
        if (!active) return false;
        setStatus(current);
        setNeedsManualCheck(false);
        const stars = await bestSavedShadowStars();
        if (active) setSavedStars((previous) => Math.max(previous, stars));
        return true;
      } catch {
        return false;
      }
    }

    async function detect() {
      if (await check()) return;
      let waited = 0;
      for (const delay of CONNECTION_RETRY_DELAYS) {
        await new Promise<void>((resolve) => {
          timers.push(window.setTimeout(resolve, delay - waited));
        });
        waited = delay;
        if (!active) return;
        if (await check()) return;
      }
      if (active) setNeedsManualCheck(true);
    }

    void detect();
    return () => {
      active = false;
      timers.forEach((timer) => window.clearTimeout(timer));
    };
  }, [checkNonce]);

  useEffect(() => {
    document.title =
      view.page === "prepare"
        ? "准备工具 · 素描场景"
        : view.page === "map"
          ? "关卡地图 · 素描场景"
          : "光影 · 素描场景";
  }, [view.page]);

  useEffect(() => {
    function updateView() {
      setView(readView());
      window.scrollTo(0, 0);
    }
    window.addEventListener("hashchange", updateView);
    return () => window.removeEventListener("hashchange", updateView);
  }, []);
  const canEnter = view.page === "level" && view.index === 0;
  return (
    <main className="blender-game blender-course">
      {/* 全站同一顶栏：左画架回首页，右插头进准备页。旧文字导航与「声音」已删。 */}
      <CourseTopbarUnit />
      <div className="game-wrap game-main">
        {needsManualCheck && (
          <p className="game-annotation">
            还没连上本机课堂。确认连接器已启动后，
            <button
              type="button"
              className="game-text-button"
              onClick={() => setCheckNonce((value) => value + 1)}
            >
              重新检测连接
            </button>
            。
          </p>
        )}
        {view.page === "map" ? (
          <LevelMap status={status} savedStars={savedStars} />
        ) : view.page === "prepare" ? (
          <PrepareTools status={status} onStatus={setStatus} />
        ) : canEnter ? (
          <LiveShadowLevel
            onSaved={(stars) => setSavedStars((previous) => Math.max(previous, stars))}
          />
        ) : (
          <section className="game-page-heading">
            <h1>这个练习还没开放</h1>
            <p>先在 Blender 里完成当前的练习，再进入下一个。</p>
            <a className="game-primary" href="#map">
              返回练习列表
            </a>
          </section>
        )}
      </div>
    </main>
  );
}
