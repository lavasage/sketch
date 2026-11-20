import { useEffect, useRef, useState } from "react";
import { LiveShadowLevel } from "../blender-classroom";
import { getCheckAnchor } from "./check-anchor";
import { ClassroomReferences, classroomReferenceGroups } from "./classroom-references";
import { recordAnswerEvidence } from "./knowledge";
import { KnowledgeSummary } from "./knowledge-summary";
import {
  findSkill,
  findUnit,
  imageForCourseImage,
  imageForSlide,
  stageOrder,
  drawingStages,
  units,
  type Unit,
} from "./course-data";
import { loadProgress, skillStatus, type Progress } from "./progress";
import { Observation } from "./observation";
import { StudioLevel } from "./studio-level";
import { StillLife } from "./still-life";
import { CourseTopbarUnit } from "./topbar";
import type { LessonId } from "../i18n/blender-zh-CN";

const steps = [
  { id: "read", label: "读" },
  { id: "look", label: "看" },
  { id: "do", label: "做" },
  { id: "compare", label: "比" },
  { id: "gain", label: "得" },
] as const;

type StepId = (typeof steps)[number]["id"];

/**
 * 观察模块的归属：体积进画室，透视进透视，材质作明暗的拓展。
 * 光影模块不再挂在明暗「看」：它的伦勃朗图与主观察题重复，又带一套并列小题，拼在一起像两节课。
 */
const observationMap: Partial<Record<string, Array<{ id: LessonId; expandable?: boolean }>>> = {
  studio: [{ id: "volume" }],
  perspective: [{ id: "perspective" }],
  light: [{ id: "material", expandable: true }],
};

function observationsForUnit(unitId: string) {
  return observationMap[unitId] ?? [];
}

/**
 * 不放原图的课件页：走进画室第 4 页原图是一张翻译网页截图，第 5 页是黑底文字幻灯片。
 * 这两页只把要点排成文字，不把不该给学生看的原图挂在课堂上。
 */
const textOnlySlides = new Set(["studio:4", "studio:5"]);

function ReadStep({ unit }: { unit: Unit }) {
  const reading = unit.steps?.read ?? [];
  return (
    <section className="unit-step-panel" aria-labelledby="unit-read-title">
      <h2 id="unit-read-title">读 · 回到课件原页</h2>
      <ClassroomReferences groups={classroomReferenceGroups(unit.id, "read")} />
      {reading.length === 0 ? (
        <p className="course-note">这一单元的课件页尚未接入。</p>
      ) : (
        <ol className="unit-reading-list">
          {reading.map((item) => {
            const textOnly = textOnlySlides.has(`${unit.id}:${item.slide}`);
            const pageImage = textOnly ? undefined : imageForSlide(item.image);
            return (
              <li
                key={`${item.slide}-${item.title}`}
                className={`unit-reading course-sheet${textOnly ? " unit-reading-text" : ""}`}
              >
                {!textOnly && (
                  <div className="unit-reading-image">
                    {pageImage ? (
                      <img src={pageImage} alt={`课件第 ${item.slide} 页 · ${item.title}`} />
                    ) : (
                      <p>第 {item.slide} 页为纯文字，见右侧原文。</p>
                    )}
                    <span>课件第 {item.slide} 页</span>
                  </div>
                )}
                <div>
                  <h3>{item.title}</h3>
                  <ul>
                    {item.points.map((point) => (
                      <li key={point}>{point}</li>
                    ))}
                  </ul>
                  {"review" in item && typeof item.review === "string" && (
                    <p className="course-note">{item.review}</p>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

/** 课件主观察题的作答留存：题目标识用 unit.id，切步骤／回首页／刷新后一致（P0-32 验收）。 */
type LookAnswer = { choice: number; checked: boolean };
const lookStorageKey = (unitId: string) => `sketch.look.${unitId}`;
function readLookAnswer(unitId: string): LookAnswer | undefined {
  try {
    const raw = window.localStorage.getItem(lookStorageKey(unitId));
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as Partial<LookAnswer>;
    if (typeof parsed.choice !== "number" || typeof parsed.checked !== "boolean") return undefined;
    return { choice: parsed.choice, checked: parsed.checked };
  } catch {
    return undefined;
  }
}
function writeLookAnswer(unitId: string, answer: LookAnswer) {
  try {
    window.localStorage.setItem(lookStorageKey(unitId), JSON.stringify(answer));
  } catch {
    // 隐私模式或存储被禁用时只丢持久化，不影响当次作答。
  }
}

function LookStep({ unit }: { unit: Unit }) {
  const look = unit.steps?.look;
  const references = classroomReferenceGroups(unit.id, "look");
  // 原资料库的观察模块按裁决并入课堂：体积→画室，透视→透视，光影与材质→明暗。
  const observations = observationsForUnit(unit.id);
  const [saved, setSaved] = useState<LookAnswer | undefined>(() => readLookAnswer(unit.id));
  const choice = saved?.choice;
  const checked = saved?.checked ?? false;
  const update = (answer: LookAnswer) => {
    setSaved(answer);
    writeLookAnswer(unit.id, answer);
  };
  if (!look && observations.length === 0 && references.length === 0)
    return <p className="course-note">这一单元的观察问题尚未接入。</p>;

  const images = look
    ? "images" in look
      ? (look.images ?? [])
      : look.image
        ? [look.image]
        : []
    : [];
  return (
    <section className="unit-step-panel" aria-labelledby="unit-look-title">
      <h2 id="unit-look-title">看 · 先预测，再验证</h2>
      {look && (
        <>
          <p className="unit-prompt">{look.prompt}</p>
          {images.length > 0 && (
            <div className="unit-look-images">
              {images.map((image) => (
                <img key={image} src={imageForCourseImage(image)} alt={`观察用图 · ${image}`} />
              ))}
            </div>
          )}
          <fieldset className="unit-choices">
            <legend>你的判断</legend>
            {look.options.map((option, index) => (
              <label key={option}>
                <input
                  type="radio"
                  name={`look-${unit.id}`}
                  checked={choice === index}
                  onChange={() => update({ choice: index, checked: false })}
                />
                {option}
              </label>
            ))}
          </fieldset>
          <button
            type="button"
            className="course-secondary"
            disabled={choice === undefined}
            title={choice === undefined ? "先选一个答案，再看解释" : undefined}
            onClick={() => {
              if (choice === undefined) return;
              update({ choice, checked: true });
              // 作答即取证：题目 ID 固定为「单元:look」，重答只更新同一条证据。
              recordAnswerEvidence({ unitId: unit.id, choice, answer: look.answer });
            }}
          >
            看解释
          </button>
          {choice === undefined && <p className="course-note">先选一个答案，再看解释。</p>}
          {checked && (
            <p
              className={`unit-feedback${choice === look.answer ? " is-right" : ""}`}
              role="status"
            >
              {choice === look.answer ? "看对了。" : "再看一眼："} {look.explain}
            </p>
          )}
        </>
      )}
      <ClassroomReferences groups={references} />
      {observations.map((entry) => (
        <Observation key={entry.id} lessonId={entry.id} expandable={entry.expandable} />
      ))}
    </section>
  );
}

function CompareStep({ unit, progress }: { unit: Unit; progress: Progress }) {
  const compare = unit.steps?.compare;
  const frames = progress.frames;
  const lastCheck = getCheckAnchor();
  const anchor = lastCheck?.attemptId === progress.attemptId ? lastCheck : undefined;
  // 有本次检查锚点时，默认定位到 commandId 匹配的画面，而不是列表首张。
  const anchorIndex = anchor
    ? frames.findIndex((frame) => frame.commandId === anchor.commandId)
    : -1;
  const [active, setActive] = useState<number>();
  const [zoomed, setZoomed] = useState(false);
  const [broken, setBroken] = useState<Record<string, boolean>>({});
  const anchoredOnce = useRef(false);

  // frames 是异步刷新的：锚点对应图出现时定位过去一次，之后尊重手动切换。
  useEffect(() => {
    if (anchorIndex >= 0 && !anchoredOnce.current) {
      anchoredOnce.current = true;
      setActive(anchorIndex);
    }
  }, [anchorIndex]);

  useEffect(() => {
    if (!zoomed) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setZoomed(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [zoomed]);

  if (!compare) return <p className="course-note">这一单元的对照素材尚未接入。</p>;

  const threeViews = compare.mine === "three-views";
  // 画室按三次拍摄的固定顺序入位：第 1/2/3 张各占一个图位，缺位不补、不移动。
  const threeViewFrames = threeViews ? frames.slice(-3) : [];
  // 示范图由 P0-33 出图，清单里给了才显示；没有示范的单元仍走名作占位。
  const demonstrations = "demonstrations" in compare ? (compare.demonstrations ?? []) : [];
  const hasDemonstrations = demonstrations.length > 0;
  const mineLabel = threeViews ? "我的三张观察位置" : "我的取景画面";
  const emptyHint =
    unit.id === "light" &&
    (anchor || (progress.passedLessons ?? []).includes("light-01-shadow-tile"))
      ? "已有评分，这次没有收到 Blender 画面。请在准备工具页确认已安装最新版课堂插件，下一次检查会重新取图。"
      : threeViews
        ? "在真实 Blender 中绕静物拍下三个观察位置后，画面会回传到这里。"
        : "在真实 Blender 中完成一次「检查」后，画面会回传到这里。";
  const currentIndex = frames.length ? Math.min(active ?? frames.length - 1, frames.length - 1) : 0;
  const current = frames[currentIndex];
  const isThisCheck = (commandId: string) => Boolean(anchor && commandId === anchor.commandId);
  // 锚点存在但列表里没有那张图（已被轮转掉）：明确报状态，不拿别的图冒充本次。
  const anchoredMissing = Boolean(anchor && frames.length > 0 && anchorIndex < 0);
  const frameUnavailable = (url: string) => Boolean(broken[url]);

  // 画室：上下两排各三个等宽图位，同列对齐。学生位按拍摄顺序固定第 1/2/3 位，
  // 0/3 时也保留三个空位，不因缺图减少或挪位。
  const studentSlots = [0, 1, 2].map((position) => ({
    position,
    frame: threeViewFrames[position],
    index: frames.length - threeViewFrames.length + position,
  }));

  return (
    <section className="unit-step-panel" aria-labelledby="unit-compare-title">
      <h2 id="unit-compare-title">比 · 把画摆在一起</h2>
      <p className="unit-prompt">{compare.prompt}</p>
      {anchoredMissing && (
        <p className="unit-feedback" role="status">
          这次检查的画面已不在本机（只保留最近 12 张）。分数仍然有效，下面显示的是其它检查的画面。
        </p>
      )}
      {threeViews ? (
        <div className="unit-six-grid">
          <div className="unit-six-row">
            <h3 className="unit-six-row-label">
              我的三张观察位置 · 按拍摄顺序（{threeViewFrames.length}/3）
            </h3>
            <div className="unit-six-cells">
              {studentSlots.map(({ position, frame, index }) => (
                <figure
                  className="unit-frame course-sheet"
                  key={frame?.commandId ?? `mine-slot-${position}`}
                >
                  {frame ? (
                    frameUnavailable(frame.url) ? (
                      <div className="unit-frame-empty">
                        <span>画面缺失</span>
                        <p>这张画面已不在本机。分数仍然有效。</p>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="unit-frame-image"
                        onClick={() => {
                          setActive(index);
                          setZoomed(true);
                        }}
                        aria-label={`放大第 ${position + 1} 个观察位置`}
                      >
                        <img
                          src={frame.url}
                          alt={`第 ${position + 1} 个观察位置`}
                          onError={() =>
                            setBroken((previous) => ({ ...previous, [frame.url]: true }))
                          }
                        />
                        <span className="unit-frame-zoomhint">点图放大</span>
                      </button>
                    )
                  ) : (
                    <div className="unit-frame-empty">
                      <span>第 {position + 1} 位</span>
                      <p>等你在 Blender 里拍下这个位置</p>
                    </div>
                  )}
                  <figcaption>
                    第 {position + 1} 位
                    {frame ? (isThisCheck(frame.commandId) ? " · 本次拍摄" : "") : " · 待拍摄"}
                  </figcaption>
                </figure>
              ))}
            </div>
          </div>
          {hasDemonstrations && (
            <div className="unit-six-row">
              <h3 className="unit-six-row-label">Blender 示范 · 三个观察位置</h3>
              <div className="unit-six-cells">
                {demonstrations.map((demonstration) => (
                  <figure className="unit-frame course-sheet" key={demonstration.image}>
                    <img
                      src={imageForCourseImage(demonstration.image)}
                      alt={`Blender 示范 · ${demonstration.title}`}
                    />
                    <figcaption>{demonstration.title}</figcaption>
                  </figure>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="unit-compare-grid">
          <figure className="unit-frame course-sheet">
            {current ? (
              <>
                {frameUnavailable(current.url) ? (
                  <div className="unit-frame-empty">
                    <span>画面缺失</span>
                    <p>这张画面已不在本机。分数仍然有效。</p>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="unit-frame-image"
                    onClick={() => setZoomed(true)}
                    aria-label={`放大第 ${currentIndex + 1} 次检查的画面`}
                  >
                    <img
                      src={current.url}
                      alt={mineLabel}
                      onError={() =>
                        setBroken((previous) => ({ ...previous, [current.url]: true }))
                      }
                    />
                    <span className="unit-frame-zoomhint">点图放大</span>
                  </button>
                )}
                {frames.length > 1 && (
                  <div
                    className="unit-frame-strip"
                    role="group"
                    aria-label={`${mineLabel} · 前后切换`}
                  >
                    {frames.map((frame, index) => (
                      <button
                        type="button"
                        key={frame.commandId}
                        className="unit-frame-thumb"
                        aria-pressed={index === currentIndex}
                        aria-label={`第 ${index + 1} 次检查的画面${isThisCheck(frame.commandId) ? "（本次检查）" : "（历史对照）"}`}
                        onClick={() => setActive(index)}
                      >
                        {frameUnavailable(frame.url) ? (
                          <span className="unit-frame-thumb-missing" aria-hidden="true">
                            ×
                          </span>
                        ) : (
                          <img
                            src={frame.url}
                            alt=""
                            onError={() =>
                              setBroken((previous) => ({ ...previous, [frame.url]: true }))
                            }
                          />
                        )}
                        <span>{index + 1}</span>
                      </button>
                    ))}
                  </div>
                )}
                <figcaption>
                  {mineLabel} · {isThisCheck(current.commandId) ? "本次检查" : "历史对照"} · 第{" "}
                  {currentIndex + 1} 张
                </figcaption>
              </>
            ) : (
              <>
                <div className="unit-frame-empty">
                  <span>{mineLabel}</span>
                  <p>{emptyHint}</p>
                </div>
                <figcaption>{mineLabel}</figcaption>
              </>
            )}
          </figure>
          {compare.references.map((reference) => (
            <figure className="unit-frame course-sheet" key={reference.image}>
              <img
                src={imageForSlide(reference.image)}
                alt={`名作 · 课件第 ${reference.slide} 页`}
              />
              <figcaption>名作 · 课件第 {reference.slide} 页</figcaption>
            </figure>
          ))}
          {compare.references.length === 0 && (
            <figure className="unit-frame course-sheet">
              <div className="unit-frame-empty">
                <span>名作</span>
                <p>本单元的名作对照将随课件页接入。</p>
              </div>
              <figcaption>名作</figcaption>
            </figure>
          )}
        </div>
      )}
      {zoomed && current && !frameUnavailable(current.url) && (
        <div
          className="frame-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={`放大的${mineLabel}`}
          onClick={() => setZoomed(false)}
        >
          <div
            className="frame-lightbox-paper course-sheet"
            onClick={(event) => event.stopPropagation()}
          >
            <header>
              <p>
                {mineLabel} · {isThisCheck(current.commandId) ? "本次检查" : "历史对照"} · 第{" "}
                {currentIndex + 1} 张
              </p>
              <button type="button" className="course-secondary" onClick={() => setZoomed(false)}>
                收起
              </button>
            </header>
            <img src={current.url} alt={`放大的${mineLabel}`} />
            {frames.length > 1 && (
              <div className="frame-lightbox-nav" role="group" aria-label="前后画面切换">
                <button
                  type="button"
                  className="course-secondary"
                  disabled={currentIndex === 0}
                  onClick={() => setActive(Math.max(0, currentIndex - 1))}
                >
                  前一张
                </button>
                <button
                  type="button"
                  className="course-secondary"
                  disabled={currentIndex === frames.length - 1}
                  onClick={() => setActive(Math.min(frames.length - 1, currentIndex + 1))}
                >
                  后一张
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

function GainStep({ unit, progress }: { unit: Unit; progress: Progress }) {
  const gain = unit.steps?.gain;
  const ids = [...(gain?.skills ?? []), ...(gain?.optionalSkills ?? [])];
  const learned = ids.flatMap((id) => {
    const skill = findSkill(id);
    return skill ? [skill] : [];
  });
  const stage = unit.advancesTo;
  const stageIndex = stageOrder(stage);
  // 首页不再放目录：读完这一单元从「得」进下一已开放的 A 期单元。
  const following = units.find((item) => item.phase === "A" && item.index > unit.index);
  return (
    <section className="unit-step-panel" aria-labelledby="unit-gain-title">
      <h2 id="unit-gain-title">得 · 画纸往前一步</h2>
      <div className="unit-gain-grid">
        <div>
          <p className="unit-gain-caption">这一单元你学会了：</p>
          <ul className="unit-gain-skills">
            {learned.map((skill) => {
              // 能力复盘按 P0-34 的实际账本显示，不把「本单元会用到」当成「已经学会」。
              const status = skillStatus(progress.ledger, skill.id);
              const label =
                status === "proficient"
                  ? "练得熟练"
                  : status === "mastered"
                    ? "已达成"
                    : status === "seen"
                      ? "用过，还未达成"
                      : "还没用过";
              return (
                <li key={skill.id}>
                  <strong>{skill.name}</strong>
                  <span>{skill.keys}</span>
                  <small className="unit-gain-status" data-status={status}>
                    {label}
                  </small>
                </li>
              );
            })}
          </ul>
          {learned.length === 0 && <p className="course-note">本单元的 Blender 能力尚未接入。</p>}
        </div>
        <StillLife stageIndex={Math.max(progress.stageIndex, stageIndex)} compact />
      </div>
      <KnowledgeSummary unitId={unit.id} />
      {stage && (
        <p className="unit-gain-advance">
          画纸从上一阶段推进到「{drawingStages[stageIndex]?.title}」。
        </p>
      )}
      <div className="unit-gain-next">
        {following ? (
          <a className="course-primary" href={`#/unit/${following.id}`}>
            进入下一单元
            <span className="course-primary-name">{following.title}</span>
          </a>
        ) : (
          <a className="course-primary" href="#/">
            回到画纸
          </a>
        )}
      </div>
    </section>
  );
}

export function UnitPage({
  unitId,
  initialStep = "read",
}: {
  unitId: string;
  initialStep?: StepId;
}) {
  const unit = findUnit(unitId);
  const [step, setStep] = useState<StepId>(initialStep);
  const [progress, setProgress] = useState<Progress | undefined>();
  // 走进画室的画面来自三次「拍一张」，构图来自「检查取景」的相机出图。
  const frameSource = unit?.id === "studio" ? "views" : "checks";
  const usesLessonSlot = unit?.id === "studio" || unit?.id === "composition";
  const [activeLessonId, setActiveLessonId] = useState<string | undefined>(
    unit?.steps?.do?.[0]?.level,
  );

  // 进入单元与每次切到「比」时重新取画面：检查发生在「做」步，
  // 若不刷新，「比」页会停在进入单元时的旧 frames，无法与本次检查对齐。
  useEffect(() => {
    let active = true;
    void loadProgress(usesLessonSlot ? activeLessonId : undefined, frameSource).then((value) => {
      if (active) setProgress(value);
    });
    return () => {
      active = false;
    };
  }, [step === "compare", activeLessonId, usesLessonSlot, frameSource]);

  useEffect(() => {
    document.title = unit ? `${unit.title} · 素描场景` : "素描场景";
  }, [unit]);

  if (!unit) {
    return (
      <main className="blender-course unit-page">
        <p>没有找到这个单元。</p>
        <a href="#/">返回主页</a>
      </main>
    );
  }

  const hasLevels = Boolean(unit.steps?.do?.length);
  const liveLevel = unit.id === "light";
  const studioLevel = unit.id === "studio" || unit.id === "composition";

  return (
    <main className="blender-course unit-page">
      <CourseTopbarUnit />

      {/* 目录式页签只展示进度：按作画顺序列单元，标当前与已完成；实际操作仍由五步承担。 */}
      <nav className="unit-directory-tabs" aria-label="课程单元进度">
        <ol>
          {units
            .filter((item) => item.phase === "A")
            .map((item) => {
              const done = (progress?.completedUnits ?? []).includes(item.id);
              const current = item.id === unit.id;
              return (
                <li
                  key={item.id}
                  data-state={done ? "done" : current ? "current" : "upcoming"}
                  aria-current={current ? "step" : undefined}
                >
                  <span className="unit-tab-index">{String(item.index + 1).padStart(2, "0")}</span>
                  <span className="unit-tab-name">{item.title}</span>
                  <span className="unit-tab-status">
                    {done ? "已学" : current ? "正在学" : "未开放"}
                  </span>
                </li>
              );
            })}
        </ol>
      </nav>

      <nav className="unit-steps" aria-label="单元五步">
        {steps.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-current={step === item.id ? "step" : undefined}
            onClick={() => setStep(item.id)}
          >
            <span>{item.label}</span>
          </button>
        ))}
      </nav>

      <div className="unit-body">
        <header className="unit-body-head">
          <h1>{unit.title}</h1>
          <p className="unit-question">{unit.question}</p>
        </header>
        {step === "read" && <ReadStep unit={unit} />}
        {step === "look" && <LookStep unit={unit} />}
        {step === "do" && (
          <section className="unit-step-panel" aria-labelledby="unit-do-title">
            <h2 id="unit-do-title">做 · 在 Blender 里回答画面问题</h2>
            {liveLevel ? (
              <LiveShadowLevel sound={false} onSaved={() => undefined} />
            ) : studioLevel ? (
              <StudioLevel unit={unit} onLessonChange={setActiveLessonId} />
            ) : hasLevels ? (
              <p className="course-note">实练正在接入，请先用准备工具页完成连接。</p>
            ) : (
              <p className="course-note">这一单元的实练尚未接入，可先读课件、看名作。</p>
            )}
          </section>
        )}
        {step === "compare" && (
          <CompareStep
            unit={unit}
            progress={
              progress ?? {
                completedUnits: [],
                ledger: [],
                stageIndex: -1,
                stageId: null,
                frames: [],
                passedLessons: [],
              }
            }
          />
        )}
        {step === "gain" && (
          <GainStep
            unit={unit}
            progress={
              progress ?? {
                completedUnits: [],
                ledger: [],
                stageIndex: -1,
                stageId: null,
                frames: [],
                passedLessons: [],
              }
            }
          />
        )}
      </div>
    </main>
  );
}
