import { useEffect, useState } from "react";
import type { AttemptView } from "../../../services/local-connector/src/protocol";
import {
  bestSavedShadowStars,
  classroomStatus,
  createShadowAttempt,
  gradeShadow,
  loadShadowSubmission,
  runClassroomCommand,
  type ShadowGrade,
} from "./blender-classroom-live";
import catalog from "./light-unit.levels.json";
import "./sketch-paper.css";
import "./blender-classroom.css";

const assets = "/blender-lessons";
const api = "/local-blender/v1";
const { levels } = catalog;
// Captured start and reference scores are from P0-28. Intermediate frames only preview the display.
const previewFrames = [
  [0, 49, 90, 100],
  [24, 52, 74, 100],
  [0, 49, 81, 100],
];

type Level = (typeof levels)[number];
type View = { page: "map" | "prepare" } | { page: "level" | "preview"; index: number };
type Connection = {
  protocolVersion: string;
  blender: { state: string; version?: string | null };
  extension: { state: string };
};
type PairCode = { code: string; expiresAt: string };

function readView(): View {
  const hash = window.location.hash;
  if (hash === "#prepare") return { page: "prepare" };
  const match = /^#(level|preview)\/([1-3])$/.exec(hash);
  if (match)
    return { page: match[1] === "level" ? "level" : "preview", index: Number(match[2]) - 1 };
  return { page: "map" };
}

function formatTime(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function imageFor(level: Level, state: "start" | "solved") {
  return `${assets}/levels/${level.id}-${state}.jpg`;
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
  const connected = status?.extension.state === "online";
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
  const blenderReady = status?.blender.state === "ready" || status?.blender.state === "running";
  const extensionReady = status?.extension.state === "online";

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
      if (data.extension.state === "online") setPair(undefined);
    } catch {
      onStatus(undefined);
      setPair(undefined);
      setNotice("当前地址没有连接器接口。请从本机连接器打开课堂，再检测一次。");
    } finally {
      setChecking(false);
    }
  }

  async function action(path: "/setup/blender-picker" | "/pairing-codes") {
    setChecking(true);
    setNotice("");
    try {
      const data = await localRequest(path, "POST");
      if (path === "/setup/blender-picker") {
        setNotice("已请求打开本机文件选择器。选好 Blender 后重新检测。");
      } else {
        const result = data as Partial<PairCode> | null;
        if (typeof result?.code !== "string" || typeof result.expiresAt !== "string")
          throw new Error("Invalid pairing code");
        setPair({ code: result.code, expiresAt: result.expiresAt });
      }
    } catch {
      setNotice("操作未完成，请重新检测连接。已有插件在线时，请继续使用原 Blender 窗口。");
    } finally {
      setChecking(false);
    }
  }

  return (
    <>
      <header className="game-page-heading">
        <h1>准备工具</h1>
        <p>装好 Blender 和课堂插件，完成一次配对。</p>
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
          <li data-complete={extensionReady}>
            <h2>连接配对 {extensionReady && <span className="game-mark">✓ 好</span>}</h2>
            <p>把网页生成的短码填进 Blender 扩展面板，再回来检测。</p>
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
              </dd>
            </div>
          </dl>
          {status?.blender.state === "incompatible" && (
            <p className="game-annotation game-error">
              请安装 Blender 4.5 LTS，并在下方重新选择路径。
            </p>
          )}
          {status?.extension.state === "incompatible" && (
            <p className="game-annotation game-error">请更新课程插件，然后重新配对。</p>
          )}
          <div className="game-actions">
            <button className="game-primary" disabled={checking} onClick={() => void check()}>
              {checking ? "处理中…" : "检测连接"}
            </button>
            {status && (
              <>
                <button
                  className="game-secondary"
                  disabled={checking}
                  onClick={() => void action("/setup/blender-picker")}
                >
                  选择 Blender 路径
                </button>
                <button
                  className="game-secondary"
                  disabled={checking || extensionReady}
                  onClick={() => void action("/pairing-codes")}
                >
                  生成配对码
                </button>
              </>
            )}
          </div>
          {notice && <p role="status">{notice}</p>}
          {pair && (
            <div className="game-pair-code" role="status">
              在 Blender 扩展面板输入 <strong>{pair.code}</strong>
              <span>有效至 {new Date(pair.expiresAt).toLocaleTimeString("zh-CN")}</span>
            </div>
          )}
        </section>
      </div>
      <details className="game-support">
        <summary>外部 AI 工具的 MCP 配置</summary>
        <p>
          先启用课堂插件并配对。MCP
          服务发布后，由连接器提供对应的配置。首次练习可在下方试玩关卡页面。
        </p>
      </details>
      <p className="game-support">
        <a href="#preview/1">在浏览器试玩界面</a> · 示例进度和实机进度分别记录。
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
      <section className="game-book" aria-label="光影关卡路径">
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
          {levels.map((level, index) => {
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
                    <p>{level.mode === "agent" ? "指挥 AI" : "亲手操作"}</p>
                  </div>
                </div>
                {state === "current" && (
                  <>
                    <p className="game-annotation">从这里开始</p>
                    <a
                      className="game-primary"
                      href={index === 0 ? "#level/1" : `#preview/${index + 1}`}
                    >
                      {index === 0 ? "进入实练" : "试玩下一关"}
                    </a>
                  </>
                )}
                {state === "locked" && <p className="game-annotation game-locked">未解锁</p>}
                {state === "done" && (
                  <div className="game-node-complete">
                    <Stamp count={stars} />
                    <a href={index === 0 ? "#level/1" : `#preview/${index + 1}`}>打开已保存练习</a>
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

function PromptCard({ card }: { card: NonNullable<Level["promptCard"]> }) {
  const [message, setMessage] = useState("");
  return (
    <div className="game-prompt game-sheet">
      <h3>{card.title}</h3>
      <p className="game-prompt-text">{card.text}</p>
      <ul>
        {card.constraints.map((constraint) => (
          <li key={constraint}>{constraint}</li>
        ))}
      </ul>
      <button
        className="game-secondary"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(card.text);
            setMessage("已复制提示词");
          } catch {
            setMessage("请选中文字后手动复制。");
          }
        }}
      >
        复制提示词
      </button>
      <span role="status"> {message}</span>
    </div>
  );
}

function LevelPage({
  index,
  preview,
  sound,
  onComplete,
}: {
  index: number;
  preview: boolean;
  sound: boolean;
  onComplete: (stars: number) => void;
}) {
  const level = levels[index]!;
  const frames = previewFrames[index]!;
  const [startedAt, setStartedAt] = useState(() => Date.now());
  const [elapsed, setElapsed] = useState(0);
  const [frame, setFrame] = useState(0);
  const [hint, setHint] = useState(false);
  const [skipped, setSkipped] = useState(false);
  const [showPrompt, setShowPrompt] = useState(level.mode === "agent");
  const revealed = preview && frame === frames.length - 1;
  const expired = elapsed >= level.durationSec && !revealed;
  const score = frames[frame]!;
  const grade = level.scoring.stars.filter(({ minScore }) => score / 100 >= minScore).at(-1);
  const feedback = level.feedback.find(({ minScore }) => score / 100 >= minScore);
  const nextHint = level.hints.find(({ afterSec }) => elapsed < afterSec);
  const max = level.limits.maxAgentTurns ?? level.limits.maxSteps;

  useEffect(() => {
    if (!preview || revealed || expired) return;
    const timer = window.setInterval(
      () => setElapsed(Math.floor((Date.now() - startedAt) / 1000)),
      250,
    );
    return () => window.clearInterval(timer);
  }, [preview, revealed, expired, startedAt]);

  function advance() {
    const next = frame + 1;
    setFrame(next);
    if (next === frames.length - 1) {
      const stars = level.scoring.stars.filter(
        ({ minScore }) => frames[next]! / 100 >= minScore,
      ).length;
      onComplete(stars);
      if (sound) soundEffect("stamp");
    } else if (sound) soundEffect("pencil");
  }

  function reset() {
    setStartedAt(Date.now());
    setElapsed(0);
    setFrame(0);
    setHint(false);
    setSkipped(false);
  }

  return (
    <>
      <nav className="game-breadcrumb" aria-label="当前位置">
        <a href="#map">光影</a>
        <span>
          {" "}
          / {level.index} · {level.title}
        </span>
        {preview && <span> / 界面试玩（示例）</span>}
      </nav>
      <div className="game-level-grid">
        <article className="game-task game-sheet">
          <header>
            <h1>{level.title}</h1>
            <p>{level.goal}</p>
          </header>
          <figure className="game-task-figure">
            <div className="game-task-image">
              <img
                src={imageFor(level, revealed || !preview ? "solved" : "start")}
                alt={`${level.title}：${revealed || !preview ? "目标构图" : "起始构图"}`}
              />
              {level.index === 1 && (
                <svg className="game-target-guide" viewBox="0 0 800 450" aria-hidden="true">
                  <path d="M179 325l26-40 83 5-24 37z" />
                </svg>
              )}
            </div>
            <figcaption>
              {revealed || !preview ? "目标构图" : "起始构图"} · Blender 灰度渲染
            </figcaption>
          </figure>
          <ul className="game-constraints">
            <li>{formatTime(level.durationSec)} 内</li>
            <li>
              {max} {level.mode === "agent" ? "轮指令" : "步"}内
            </li>
            <li>{level.mode === "agent" ? "动手改动记为人工" : "机位与物体固定"}</li>
          </ul>
          <div className="game-mode">
            <button
              aria-pressed={!showPrompt}
              disabled={level.mode === "agent"}
              onClick={() => setShowPrompt(false)}
            >
              亲手操作
            </button>
            <button
              aria-pressed={showPrompt}
              disabled={!level.promptCard}
              onClick={() => setShowPrompt(true)}
            >
              指挥 AI
            </button>
          </div>
          {showPrompt && level.promptCard && <PromptCard card={level.promptCard} />}
          <div className="game-actions">
            {preview ? (
              <button className="game-primary" disabled={revealed || expired} onClick={advance}>
                演示下一步
              </button>
            ) : (
              <a className="game-primary" href="#prepare">
                准备 Blender
              </a>
            )}
            {preview && (
              <button className="game-secondary" onClick={reset}>
                重置试玩
              </button>
            )}
            {preview && (
              <button
                className="game-text-button"
                aria-expanded={hint}
                onClick={() => {
                  if (sound && !hint) soundEffect("paper");
                  setHint(!hint);
                }}
              >
                {hint ? "合上提示" : "翻看提示"}
              </button>
            )}
          </div>
          {!preview && (
            <p className="game-annotation">正式关卡待实机联调。可到准备工具页试玩界面。</p>
          )}
          {hint && (
            <aside className="game-hints game-annotation" aria-label="提示卡">
              {level.hints
                .filter(({ afterSec }, index) => index === 0 || elapsed >= afterSec)
                .map(({ text }) => (
                  <p key={text}>{text}</p>
                ))}
              {nextHint && <small>后续提示在指定时间出现。</small>}
            </aside>
          )}
        </article>
        <aside className="game-tracker" aria-labelledby="game-tracker-title">
          <h2 id="game-tracker-title">关卡反馈</h2>
          <div className="game-score">
            <span>命中度</span>
            <strong>{preview ? `${score}%` : "—"}</strong>
          </div>
          <div
            className="game-hatch-meter"
            role="progressbar"
            aria-label={preview ? "示例命中度" : "命中度"}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={preview ? score : undefined}
          >
            {preview && <span style={{ width: `${score}%` }} />}
          </div>
          <dl className="game-run-stats">
            <div>
              <dt>剩余时间</dt>
              <dd>{preview ? formatTime(Math.max(0, level.durationSec - elapsed)) : "—"}</dd>
            </div>
            <div>
              <dt>{level.mode === "agent" ? "AI 轮次" : "操作次数"}</dt>
              <dd>{preview ? `${frame} / ${max}` : "—"}</dd>
            </div>
          </dl>
          {preview && <p className="game-annotation">{feedback?.text}</p>}
          {expired && <p role="status">试玩时间到。重置后可再试。</p>}
          {revealed && (
            <section
              className="game-reward game-sheet"
              data-skip={skipped}
              aria-labelledby="game-reward-title"
            >
              <h3 id="game-reward-title">{grade?.title}</h3>
              <Stamp count={grade?.stars ?? 0} />
              <figure>
                <img src={`${assets}/${level.reveal.image}`} alt={level.reveal.work} />
                <figcaption>
                  {level.reveal.work} · {level.reveal.slide}
                </figcaption>
              </figure>
              <p className="game-annotation">{level.reveal.caption}</p>
              <div className="game-actions">
                <a
                  className="game-secondary"
                  href={index < levels.length - 1 ? `#preview/${index + 2}` : "#map"}
                >
                  {index < levels.length - 1 ? "试玩下一关" : "返回地图"}
                </a>
                {!skipped && (
                  <button className="game-text-button" onClick={() => setSkipped(true)}>
                    跳过揭晓动效
                  </button>
                )}
              </div>
            </section>
          )}
        </aside>
      </div>
    </>
  );
}

function LiveShadowLevel({ sound, onSaved }: { sound: boolean; onSaved: (stars: number) => void }) {
  const level = levels[0]!;
  const [attempt, setAttempt] = useState<AttemptView>();
  const [grade, setGrade] = useState<ShadowGrade>();
  const [submissionId, setSubmissionId] = useState<string>();
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [hint, setHint] = useState(false);
  const [explanation, setExplanation] = useState("");
  const [prediction, setPrediction] = useState<"front" | "back">();
  const coverage = grade?.terms.find(({ id }) => id === "cover");
  const tip = grade?.terms.find(({ id }) => id === "tip-band");
  const yellowLine = level.scene.overlays?.find(({ id }) => id === "limit-line")?.from?.[1];
  const connected = attempt?.state === "connected";
  const score = grade ? Math.round(grade.score * 100) : undefined;

  async function work(action: () => Promise<void>) {
    setError("");
    setNotice("");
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
        setNotice("已恢复上次保存的课堂练习。");
        return;
      }
      setSubmissionId(undefined);
      setGrade(undefined);
      if (restart) {
        setExplanation("");
        setPrediction(undefined);
      }
      if (current.state === "connected") {
        setNotice("已恢复个人练习。切到 Blender 后继续操作。");
        return;
      }
      const result = await runClassroomCommand(current.attemptId, "open_exercise");
      if (!result?.snapshot) throw new Error("Blender 未返回练习状态。请重新打开练习。");
      setAttempt({
        ...current,
        initialSnapshot: current.initialSnapshot ?? result.snapshot,
        state: "connected",
      });
      setNotice("个人练习已打开。点击「定位主光」，再切到 Blender。");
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
      if (sound && next.passed) soundEffect("stamp");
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
      <div className="game-level-grid">
        <article className="game-task game-sheet">
          <header>
            <h1>{level.title}</h1>
            <p>移动主光，用立方体的影子盖住红格。影尖越过黄线会扣星。</p>
          </header>
          <figure className="game-task-figure">
            <div className="game-task-image">
              <img src={imageFor(level, "start")} alt="立方体和球体放在地面上的起始场景" />
            </div>
            <figcaption>起始构图 · 在 Blender 视口观察光影变化</figcaption>
          </figure>
          <fieldset className="game-live-prediction">
            <legend>先预测：主光往画面深处移，立方体的影子会往哪边伸？</legend>
            <label>
              <input
                type="radio"
                name="shadow-direction"
                checked={prediction === "front"}
                onChange={() => setPrediction("front")}
              />
              往画面前方
            </label>
            <label>
              <input
                type="radio"
                name="shadow-direction"
                checked={prediction === "back"}
                onChange={() => setPrediction("back")}
              />
              往画面深处
            </label>
          </fieldset>
          <ol className="game-live-steps">
            <li>打开个人练习，定位主光。</li>
            <li>在 Blender 用「移动」工具沿绿色 Y 轴拖动主光，观察立方体的影子往哪边伸。</li>
            <li>确认移动后，回此页检查影子落点。</li>
          </ol>
          <details className="game-support">
            <summary>在 Blender 里怎么沿 Y 轴移动？</summary>
            <p>在 3D 视口左侧工具栏选择「移动（Move）」，拖动绿色箭头。</p>
            <p>
              看不到箭头时，保持主光选中，把鼠标放进 3D 视口，按 N 打开侧栏。
              在「项目（Item）」的「变换（Transform）」中修改「位置 Y」。
            </p>
            <p>熟悉后可按 G、Y，移动后按 Enter 确认。</p>
          </details>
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
            <button className="game-secondary" disabled={pending} onClick={() => void open(true)}>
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
          {hint && (
            <aside className="game-hints game-annotation" aria-label="提示卡">
              {level.hints.slice(0, 2).map(({ text }) => (
                <p key={text}>{text}</p>
              ))}
              <p>先让立方体的投影盖住红格，再试着把影尖收回黄线内。</p>
            </aside>
          )}
        </article>
        <aside className="game-tracker" aria-labelledby="game-tracker-title">
          <h2 id="game-tracker-title">关卡反馈</h2>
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
          {grade && !grade.passed && <p>再试一次。观察主光在哪一侧，影子朝哪边伸。</p>}
          {grade?.passed && (
            <section className="game-reward game-sheet" aria-labelledby="game-reward-title">
              <h3 id="game-reward-title">过关</h3>
              <Stamp count={grade.stars} />
              {prediction && (
                <p className="game-annotation">
                  {prediction === "front"
                    ? "你的预测和实练结果一致：主光往后，影子伸向画面前方。"
                    : "回看刚才的变化：主光往后，影子却伸向画面前方。投影朝远离光源的方向延伸。"}
                </p>
              )}
              <figure>
                <img src={`${assets}/${level.reveal.image}`} alt={level.reveal.work} />
                <figcaption>
                  {level.reveal.work} · {level.reveal.slide}
                </figcaption>
              </figure>
              <p className="game-annotation">{level.reveal.caption}</p>
              {!submissionId && (
                <form
                  className="game-live-reflection"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void save();
                  }}
                >
                  <label htmlFor="light-reflection">移动主光后，影子朝哪个方向移动？</label>
                  <input
                    id="light-reflection"
                    value={explanation}
                    maxLength={240}
                    onChange={(event) => setExplanation(event.currentTarget.value)}
                  />
                  <button className="game-primary" disabled={pending || !explanation.trim()}>
                    保存练习
                  </button>
                </form>
              )}
            </section>
          )}
        </aside>
      </div>
    </>
  );
}

export function BlenderClassroom() {
  const [view, setView] = useState(readView);
  const [awards, setAwards] = useState<number[]>([]);
  const [savedStars, setSavedStars] = useState(0);
  const [status, setStatus] = useState<Connection>();

  useEffect(() => {
    let active = true;
    void classroomStatus()
      .then(async (current) => {
        if (active) setStatus(current);
        const savedStars = await bestSavedShadowStars();
        if (active) setSavedStars((previous) => Math.max(previous, savedStars));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);
  const [sound, setSound] = useState(false);
  const scene = new URLSearchParams(window.location.search).get("scene");
  const library = `/blender?view=library${scene ? `&scene=${encodeURIComponent(scene)}` : ""}`;

  useEffect(() => {
    document.title = "光影 · 素描场景";
    function updateView() {
      setView(readView());
      window.scrollTo(0, 0);
    }
    window.addEventListener("hashchange", updateView);
    return () => window.removeEventListener("hashchange", updateView);
  }, []);
  const canEnter =
    "index" in view &&
    (view.index === 0 ||
      (view.page === "preview" &&
        (Boolean(awards[view.index - 1]) || (view.index === 1 && savedStars > 0))));
  return (
    <main className="blender-game">
      <header className="game-header">
        <div className="game-wrap game-header-inner">
          <a className="game-brand" href="#map">
            素描场景
          </a>
          <nav aria-label="课堂导航">
            <a href="#map" aria-current={view.page !== "prepare" ? "page" : undefined}>
              关卡地图
            </a>
            <a href={library}>资料库</a>
            <a href="#prepare" aria-current={view.page === "prepare" ? "page" : undefined}>
              准备工具
            </a>
          </nav>
          <button
            className="game-text-button game-sound"
            aria-pressed={sound}
            onClick={() => setSound(!sound)}
          >
            声音 {sound ? "开" : "关"}
          </button>
        </div>
      </header>
      <div className="game-wrap game-main">
        {view.page === "map" ? (
          <LevelMap status={status} savedStars={savedStars} />
        ) : view.page === "prepare" ? (
          <PrepareTools status={status} onStatus={setStatus} />
        ) : view.page === "level" && view.index === 0 ? (
          <LiveShadowLevel
            sound={sound}
            onSaved={(stars) => setSavedStars((previous) => Math.max(previous, stars))}
          />
        ) : "index" in view && canEnter ? (
          <LevelPage
            key={`${view.page}-${view.index}`}
            preview={view.page === "preview"}
            index={view.index}
            sound={sound}
            onComplete={(stars) => {
              setAwards((previous) => {
                const next = [...previous];
                next[view.index] = Math.max(next[view.index] ?? 0, stars);
                return next;
              });
            }}
          />
        ) : (
          <section className="game-page-heading">
            <h1>这关尚未解锁</h1>
            <p>
              {view.page === "preview" ? "先完成上一关的界面试玩。" : "正式关卡解锁待实机联调。"}
            </p>
            <a className="game-primary" href="#map">
              返回关卡地图
            </a>
          </section>
        )}
      </div>
    </main>
  );
}
