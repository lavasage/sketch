import type { StageTab } from "../course/blender-viewport";
import {
  saveShadowPrediction,
  shadowPredictionSentence,
} from "../course/shadow-prediction";
import type { Level } from "./classroom-helpers";

export function ShadowGuidePanel({
  level,
  stageTab = "media",
  prediction,
  onPredict,
  shadowRevealed,
  pending,
  connected,
  submissionId,
  hint,
  onToggleHint,
  notice,
  error,
  onOpen,
  onAct,
}: {
  level: Level;
  stageTab?: StageTab;
  prediction: "front" | "back" | undefined;
  onPredict: (direction: "front" | "back") => void;
  shadowRevealed: boolean;
  pending: boolean;
  connected: boolean;
  submissionId: string | undefined;
  hint: boolean;
  onToggleHint: () => void;
  notice: string;
  error: string;
  onOpen: (restart?: boolean) => void;
  onAct: (command: "select_key_light" | "read_scene") => void;
}) {
  const canCheck = connected && !submissionId;
  const disabledReason = !connected
    ? "先把 Blender 连上，再定位主光和检查影子。"
    : submissionId
      ? "这份练习已保存，点「再练一次」可重新开始。"
      : undefined;
  return (
    <div className="slide-shadow-instructions">
      <fieldset className="game-live-prediction">
        <legend>先预测：主光往画面深处移，立方体的影子会往哪边伸？</legend>
        <div className="choice-card-grid">
          <label data-selected={prediction === "front" || undefined}>
            <input
              type="radio"
              name="shadow-direction"
              checked={prediction === "front"}
              disabled={prediction !== undefined}
              onChange={() => onPredict(saveShadowPrediction("front"))}
            />
            <span>往画面前方</span>
          </label>
          <label data-selected={prediction === "back" || undefined}>
            <input
              type="radio"
              name="shadow-direction"
              checked={prediction === "back"}
              disabled={prediction !== undefined}
              onChange={() => onPredict(saveShadowPrediction("back"))}
            />
            <span>往画面深处</span>
          </label>
        </div>
      </fieldset>
      {prediction && shadowRevealed && (
        <p className="game-annotation" role="status">
          {shadowPredictionSentence(prediction)}
        </p>
      )}
      <ol className="game-live-steps">
        <li>启动并连接 Blender，定位主光。</li>
        <li>在 Blender 独立窗口沿绿色 Y 轴拖动主光，观察立方体影子往哪边伸。</li>
        <li>确认移动后，回到这里点「检查影子」。</li>
      </ol>
      <div className="game-support tool-hint">
        <p className="tool-hint-title">怎么操作：沿 Y 轴移动主光</p>
        <div className="tool-hint-body">
          <p>
            左侧工具栏选「移动（Move）」，拖动绿色箭头；也可按 G 再按 Y 拖动，Enter 确认（Esc
            取消，Ctrl + Z 撤销）。
          </p>
          <dl>
            <div>
              <dt>快捷键</dt>
              <dd>G · Y · Enter（Esc 取消）</dd>
            </div>
            <div>
              <dt>菜单路径</dt>
              <dd>物体 / 变换 / 移动</dd>
            </div>
          </dl>
        </div>
      </div>
      <div className="game-actions">
        {!connected ? (
          <button
            type="button"
            className={stageTab === "live" ? "game-secondary" : "game-primary"}
            disabled={pending}
            onClick={() => onOpen()}
          >
            启动并连接 Blender
          </button>
        ) : (
          <button
            type="button"
            className={canCheck ? "game-primary" : "game-secondary"}
            disabled={pending || !canCheck}
            aria-describedby={disabledReason ? "shadow-action-reason" : undefined}
            onClick={() => onAct("read_scene")}
          >
            检查影子
          </button>
        )}
        <button
          type="button"
          className="game-secondary"
          disabled={pending || !canCheck}
          aria-describedby={disabledReason ? "shadow-action-reason" : undefined}
          onClick={() => onAct("select_key_light")}
        >
          定位主光
        </button>
        <button
          type="button"
          className="game-secondary"
          aria-expanded={hint}
          onClick={onToggleHint}
        >
          {hint ? "合上提示" : "翻看提示"}
        </button>
      </div>
      {disabledReason && (
        <p id="shadow-action-reason" className="game-disabled-reason">
          {disabledReason}{" "}
          {!connected && (
            <a className="game-prepare-link" href="#prepare">
              打开准备工具
            </a>
          )}
        </p>
      )}
      {submissionId && (
        <button
          type="button"
          className="game-secondary"
          disabled={pending}
          onClick={() => onOpen(true)}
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
  );
}
