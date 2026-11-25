import { useState } from "react";
import { localConnectorBase, type HomeworkEntry } from "../blender-classroom-live";
import { imageDetail, imageLabel, originalShotOf, shotSourceLabel } from "../homework-image";
import { imageForCourseImage } from "./course-data";
import { LocalImage } from "./local-image";
import { ToolHintList } from "./tool-tray";
import type {
  Capture,
  LevelConfig,
  LevelReveal,
  StepReceipt,
} from "./studio-level-helpers";

const FRONT_CHOICES = ["立方体在前", "球体在前", "圆柱在前", "并排无遮挡"];
const CUE_CHOICES = [
  "前面形体的完整轮廓截断了后面的边线",
  "换了视角后被挡住的轮廓露出来了",
  "阴影和底面位置分出了前后",
];

export function StudioMediaPanel({
  unitId,
  level,
  walkAround,
  attemptId,
  captures,
  homework,
  hasToolSkill,
  reward,
  mediaPanel,
  onMediaPanelChange,
  onBackToLive,
  receipt,
  pickedPhoto,
  onPickPhoto,
  pickedFront,
  onPickFront,
  pickedCue,
  onPickCue,
}: {
  unitId: string;
  level: LevelConfig;
  walkAround: boolean;
  attemptId: string | undefined;
  captures: Capture[];
  homework: HomeworkEntry[] | undefined;
  hasToolSkill: boolean;
  reward: LevelReveal | undefined;
  mediaPanel: "demo" | "mine";
  onMediaPanelChange: (panel: "demo" | "mine") => void;
  onBackToLive: () => void;
  receipt: StepReceipt | undefined;
  pickedPhoto: number | undefined;
  onPickPhoto: (idx: number) => void;
  pickedFront: string | undefined;
  onPickFront: (front: string) => void;
  pickedCue: string | undefined;
  onPickCue: (cue: string) => void;
}) {
  const [shotRetry, setShotRetry] = useState<Record<string, number>>({});

  const demoImageSrc = imageForCourseImage(
    unitId === "structure"
      ? "still-life-structure.jpg"
      : walkAround
        ? "studio-view-oblique.jpg"
        : "composition-fit.jpg",
  );

  const shots = (homework ?? []).slice(0, 3);
  /** 本步回执：优先用作业里带回来的实机原图地址（`frameUrl`），没归档到才回退到帧接口。 */
  const receiptEntry = receipt
    ? (homework ?? []).find((entry) => entry.commandId === receipt.commandId)
    : undefined;
  const receiptFallbackUrl =
    receipt && attemptId
      ? `${localConnectorBase()}/attempts/${encodeURIComponent(attemptId)}/frames/${encodeURIComponent(receipt.commandId)}.png`
      : undefined;
  const receiptShot = receipt
    ? receiptEntry
      ? originalShotOf(receiptEntry)
      : receiptFallbackUrl
        ? { state: "ready" as const, url: receiptFallbackUrl }
        : { state: "missing" as const, reason: "还没打开练习，取不到实机画面。" }
    : undefined;
  const receiptStepTitle =
    (level.steps as Array<{ id: string; title: string }> | undefined)?.find(
      (item) => item.id === receipt?.stepId,
    )?.title ?? "这一步";

  return (
    <div className="studio-media-panel">
      <div className="studio-media-tabs" role="tablist" aria-label="右栏内容">
        <button
          type="button"
          role="tab"
          className="studio-media-tab"
          aria-selected={mediaPanel === "demo"}
          onClick={() => onMediaPanelChange("demo")}
        >
          对照示范
        </button>
        <button
          type="button"
          role="tab"
          className="studio-media-tab"
          aria-selected={mediaPanel === "mine"}
          onClick={() => onMediaPanelChange("mine")}
        >
          我的画面{homework?.length ? `（${homework.length}）` : ""}
        </button>
        <span className="studio-media-count">课程图只作对照，评分只看你的实机画面</span>
      </div>

      {mediaPanel === "demo" ? (
        <div className="studio-media-body">
          {walkAround && captures.length > 0 ? (
            <div className="studio-media-figure">
              <div className="studio-photo-strip">
                {captures.map((cap, idx) => (
                  <button
                    key={cap.commandId}
                    type="button"
                    className="studio-photo-card"
                    data-selected={pickedPhoto === idx || undefined}
                    onClick={() => onPickPhoto(idx)}
                  >
                    {attemptId ? (
                      <LocalImage
                        src={`${localConnectorBase()}/attempts/${encodeURIComponent(attemptId)}/frames/${encodeURIComponent(cap.commandId)}.png`}
                        alt={`第 ${idx + 1} 张观察画面`}
                      />
                    ) : (
                      <span>画面地址还没到</span>
                    )}
                    <span>
                      第 {idx + 1} 张{pickedPhoto === idx ? " · 我选最清楚" : ""}
                    </span>
                  </button>
                ))}
              </div>
              <figcaption>实机原图 · 你刚拍的 {captures.length} 个观察位置</figcaption>
            </div>
          ) : (
            <figure className="studio-media-figure">
              <img
                src={demoImageSrc}
                alt={
                  unitId === "structure"
                    ? "体块结构与中轴示意"
                    : walkAround
                      ? "从斜侧面观察静物台"
                      : "Blender 静物取景示范"
                }
              />
              <figcaption>
                {unitId === "structure"
                  ? "对照范例 · 体块结构与中轴示范"
                  : walkAround
                    ? "对照范例 · 从斜侧面观察静物台"
                    : "对照范例 · 静物取景示范"}
              </figcaption>
            </figure>
          )}
          {walkAround && captures.length > 0 && (
            <>
              <div className="visual-chip-row" role="group" aria-label="哪个形体在前面">
                {FRONT_CHOICES.map((item) => (
                  <button
                    key={item}
                    type="button"
                    className="visual-chip"
                    data-selected={pickedFront === item || undefined}
                    onClick={() => onPickFront(item)}
                  >
                    {item}
                  </button>
                ))}
              </div>
              <div className="visual-chip-row" role="group" aria-label="观察依据">
                {CUE_CHOICES.map((cue) => (
                  <button
                    key={cue}
                    type="button"
                    className="visual-chip"
                    data-selected={pickedCue === cue || undefined}
                    onClick={() => onPickCue(cue)}
                  >
                    {cue}
                  </button>
                ))}
              </div>
              {pickedPhoto !== undefined && pickedFront && pickedCue && (
                <p className="studio-media-notes" role="status">
                  已记下你的观察判断：第 {pickedPhoto + 1} 张最清楚 · {pickedFront} · {pickedCue}。
                </p>
              )}
            </>
          )}
          {hasToolSkill && <ToolHintList skills={level.skills ?? []} compact />}
          {(level.hints ?? []).length > 0 && (
            <ul className="studio-media-notes">
              {(level.hints ?? []).map((hint) => (
                <li key={hint.text}>{hint.text}</li>
              ))}
            </ul>
          )}
          {reward && (
            <section className="studio-reward" aria-label="过关名画">
              <h3>过关 · {reward.work}</h3>
              <img src={`/blender-lessons/${reward.image}`} alt={reward.work} />
              {reward.caption && <p>{reward.caption}</p>}
            </section>
          )}
        </div>
      ) : (
        <div className="studio-media-body">
          {receipt ? (
            <div className="studio-receipt">
              <figure className="studio-receipt-figure">
                {receiptShot?.url ? (
                  <LocalImage
                    key={`${receipt.commandId}:${shotRetry[receipt.commandId] ?? 0}`}
                    src={receiptShot.url}
                    alt={`${receiptStepTitle} 的实机原图`}
                  />
                ) : (
                  <div className="studio-receipt-empty">
                    {receiptShot?.reason ?? "这次没有留下画面。"}
                  </div>
                )}
                <figcaption>实机原图 · 按下检查那一刻的 Blender 画面</figcaption>
              </figure>
              <div className="studio-receipt-body">
                <p className="studio-receipt-verdict" data-passed={receipt.passed}>
                  {receipt.passed
                    ? receipt.levelPassed
                      ? "这一步到位，整关也过了。"
                      : "这一步到位了。"
                    : `还差 ${receipt.gaps.length} 处`}
                </p>
                {receipt.gaps.length > 0 && (
                  <ul className="studio-receipt-list">
                    {receipt.gaps.slice(0, 4).map((gap) => (
                      <li key={gap}>{gap}</li>
                    ))}
                    {receipt.gaps.length > 4 && (
                      <li>另有 {receipt.gaps.length - 4} 处，先按上面这几条调。</li>
                    )}
                  </ul>
                )}
                {receipt.pending.length > 0 && (
                  <ul className="studio-receipt-list">
                    {receipt.pending.slice(0, 2).map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                )}
                <div className="studio-receipt-actions">
                  <button
                    type="button"
                    className="course-secondary"
                    onClick={() =>
                      setShotRetry((prev) => ({
                        ...prev,
                        [receipt.commandId]: (prev[receipt.commandId] ?? 0) + 1,
                      }))
                    }
                  >
                    重新取这张图
                  </button>
                  <button type="button" className="course-secondary" onClick={onBackToLive}>
                    回到实时视窗
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <p className="studio-media-notes">
              还没有检查记录。做完一步点「检查这一步」，这里会显示那一刻的实机原图与偏差。
            </p>
          )}
          <div className="studio-shot-strip" data-empty={shots.length === 0 ? "true" : undefined}>
            {shots.length === 0 ? (
              <div className="studio-shot">
                <div className="studio-shot-empty">检查后这里出现你的实机画面</div>
                <p className="studio-shot-meta">成绩与画面都存在本机，刷新、重开都能查。</p>
              </div>
            ) : (
              shots.map((item) => {
                const shot = originalShotOf(item);
                const state_ = shot.state;
                const src = shot.url;
                return (
                  <div className="studio-shot" key={item.homeworkId}>
                    {src ? (
                      <LocalImage
                        key={`${item.homeworkId}:${shotRetry[item.homeworkId] ?? 0}`}
                        src={src}
                        alt={`作业实机画面 · 命中度 ${Math.round(item.score * 100)}%`}
                      />
                    ) : (
                      <div className="studio-shot-empty">
                        {imageLabel(state_) ?? "没有画面"}
                        <br />
                        {shot.reason ?? imageDetail(state_)}
                      </div>
                    )}
                    <p className="studio-shot-meta">
                      <strong>
                        {item.passed ? "过关" : "未过关"} · {Math.round(item.score * 100)}%
                      </strong>
                      {state_ === "preview" ? " · 预览图" : ""}
                      {shotSourceLabel(item.source) ? ` · ${shotSourceLabel(item.source)}` : ""}
                      {item.stepId ? " · 单步" : " · 整关"}
                    </p>
                    {!src && (
                      <button
                        type="button"
                        className="studio-shot-retry"
                        onClick={() =>
                          setShotRetry((prev) => ({
                            ...prev,
                            [item.homeworkId]: (prev[item.homeworkId] ?? 0) + 1,
                          }))
                        }
                      >
                        重新取图
                      </button>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
