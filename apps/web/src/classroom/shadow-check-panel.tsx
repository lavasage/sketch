import type { HomeworkEntry, ShadowGrade } from "../blender-classroom-live";
import { LocalImage } from "../course/local-image";
import { imageDetail, imageLabel, imageStateOf, imageUrlOf } from "../homework-image";
import { ASSETS, feedbackFor, type Level } from "./classroom-helpers";
import { Stamp } from "./level-map";

const REFLECTION_CHOICES = [
  "主光往画面深处移，影子朝背离光源的前方伸出",
  "投影落在红格里，影尖停在黄线前",
  "物体不动，只移动主光就改变了投影方向和长短",
];

export function ShadowCheckPanel({
  level,
  score,
  grade,
  coverage,
  tip,
  yellowLine,
  submissionId,
  explanation,
  onExplanationChange,
  pending,
  onSave,
  homeworkNote,
  homework,
}: {
  level: Level;
  score: number | undefined;
  grade: ShadowGrade | undefined;
  coverage: ShadowGrade["terms"][number] | undefined;
  tip: ShadowGrade["terms"][number] | undefined;
  yellowLine: number | undefined;
  submissionId: string | undefined;
  explanation: string;
  onExplanationChange: (value: string) => void;
  pending: boolean;
  onSave: () => void;
  homeworkNote: string;
  homework: HomeworkEntry[];
}) {
  return (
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
            <img src={`${ASSETS}/${level.reveal.image}`} alt={level.reveal.work} />
            <figcaption>{level.reveal.work}</figcaption>
          </figure>
          <p className="game-annotation">{level.reveal.caption}</p>
          {!submissionId && (
            <div className="visual-judge-box">
              <p className="visual-judge-title">点选你的观察结论即可保存练习（无需打字）</p>
              <div className="visual-chip-row">
                {REFLECTION_CHOICES.map((choice) => (
                  <button
                    key={choice}
                    type="button"
                    className="visual-chip"
                    data-selected={explanation === choice || undefined}
                    onClick={() => onExplanationChange(choice)}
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
                  onChange={(event) => onExplanationChange(event.currentTarget.value)}
                />
              </details>
              <button
                type="button"
                className="game-primary"
                disabled={pending}
                onClick={() => {
                  if (!explanation.trim()) {
                    onExplanationChange(REFLECTION_CHOICES[0]!);
                  }
                  onSave();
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
  );
}
