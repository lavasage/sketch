import {
  saveShadowPrediction,
  shadowPredictionSentence,
} from "../course/shadow-prediction";
import type { Level } from "./classroom-helpers";

export function ShadowGuidePanel({
  level,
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
  return (
    <div className="slide-shadow-instructions">
      <fieldset className="game-live-prediction">
        <legend>先预测：主光往画面深处移，立方体的影子会往哪边伸？</legend>
        <label>
          <input
            type="radio"
            name="shadow-direction"
            checked={prediction === "front"}
            disabled={prediction !== undefined}
            onChange={() => onPredict(saveShadowPrediction("front"))}
          />
          往画面前方
        </label>
        <label>
          <input
            type="radio"
            name="shadow-direction"
            checked={prediction === "back"}
            disabled={prediction !== undefined}
            onChange={() => onPredict(saveShadowPrediction("back"))}
          />
          往画面深处
        </label>
      </fieldset>
      {prediction && shadowRevealed && (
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
          onClick={() => onOpen()}
        >
          {submissionId ? "查看已保存练习" : connected ? "重新连接练习" : "打开练习"}
        </button>
        <button
          type="button"
          className="game-secondary"
          disabled={pending || !connected || Boolean(submissionId)}
          onClick={() => onAct("select_key_light")}
        >
          定位主光
        </button>
        <button
          type="button"
          className="game-secondary"
          disabled={pending || !connected || Boolean(submissionId)}
          onClick={() => onAct("read_scene")}
        >
          检查影子
        </button>
        <button
          type="button"
          className="game-text-button"
          aria-expanded={hint}
          onClick={onToggleHint}
        >
          {hint ? "合上提示" : "翻看提示"}
        </button>
        <a href="#prepare">准备工具</a>
      </div>
      {submissionId && (
        <button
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
