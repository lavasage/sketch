import { useEffect, useRef, useState, type ReactNode } from "react";
import { getCheckAnchor } from "./check-anchor";
import { recordAnswerEvidence } from "./knowledge";
import { KnowledgeSummary } from "./knowledge-summary";
import { pointsForUnit } from "./knowledge-tree";
import {
  isReferenceId,
  referenceCaption,
  referenceImage,
  type ReferenceGroup,
} from "./classroom-references";
import {
  findSkill,
  findUnit,
  imageForCourseImage,
  stageOrder,
  unitAvailability,
  units,
  type Unit,
} from "./course-data";
import { plannedDoLessons } from "./unit-sequence";
import { unifiedDoSteps } from "./unified-do-steps";
import { UnifiedDoWorkspace } from "./unified-do-workspace";
import { readPredict, recallLine, savePredictFirst, writeReflect, readReflect } from "./journal";
import { markShadowResultRevealed, shadowCompareLine } from "./shadow-prediction";
import { labelForIntent, readUnitIntent } from "./practice-score";
import { listHomework } from "../blender-classroom-live";
import { imageDetail, imageLabel, type HomeworkImageState } from "../homework-image";
import { useRenderWatch } from "../render-watch";
import { loadProgress, skillStatus, type FrameView, type Progress } from "./progress";
import { Observation } from "./observation";
import { lookPages, predictOf, readPages, recallOf, stepPages, type StepId } from "./unit-sequence";
import { clearReconnect, resumeHash, writeResume, type ResumeStep } from "./resume-page";
import { UnitProgressBar } from "./unit-progress-bar";
import { LocalImage } from "./local-image";
import { StillLife } from "./still-life";
import { CourseTopbarUnit } from "./topbar";
import type { LessonId } from "../i18n/blender-zh-CN";

const steps = [
  { id: "read", label: "读", name: "读课件" },
  { id: "look", label: "看", name: "看画例" },
  { id: "do", label: "做", name: "在 Blender 里练" },
  { id: "compare", label: "比", name: "把画摆在一起" },
  { id: "gain", label: "得", name: "这一课的收获" },
] as const;

/**
 * 课件版式只有两种：单图「对开」（左图版、右文页）与多图「横卷」（上图版、下文条）。
 * 图版与文页尺寸由舞台固定，内容换页不换框。
 */
function Slide({
  images,
  children,
  label,
  layout,
}: {
  images: ReadonlyArray<{ src: string; alt: string; caption?: string | undefined }>;
  children: ReactNode;
  label: string;
  /** 读页即使有多张参考图，也走对开：左图版、右文页。多图横卷只给「看」的画例。 */
  layout?: "spread" | "band";
}) {
  if (images.length === 0)
    return (
      <section className="slide-solo slide-sheet" aria-label={label}>
        {children}
      </section>
    );
  const band = (layout ?? (images.length > 1 ? "band" : "spread")) === "band";
  return (
    <section className={band ? "slide-band" : "slide-spread"} aria-label={label}>
      <div className="slide-plate">
        <div className="slide-well" data-count={images.length}>
          {images.map((image) => (
            <figure key={image.src}>
              <img src={image.src} alt={image.alt} />
              {image.caption && <figcaption>{image.caption}</figcaption>}
            </figure>
          ))}
        </div>
      </div>
      <div className="slide-sheet">{children}</div>
    </section>
  );
}

function ReferenceSlide({ group }: { group: ReferenceGroup }) {
  return (
    <Slide
      label={group.title}
      images={group.ids.map((id, index) => ({
        src: referenceImage(id),
        alt: group.ids.length === 1 ? group.title : `${group.title} · 图 ${index + 1}`,
        caption: referenceCaption(id),
      }))}
    >
      <h1 className="slide-title">{group.title}</h1>
      {group.note && <p className="slide-lead">{group.note}</p>}
    </Slide>
  );
}

function ReadStep({ unit, page }: { unit: Unit; page: number }) {
  const item = unit.steps?.read?.[page];
  if (!item || readPages(unit).length === 0)
    return (
      <Slide label="课件阅读" images={[]}>
        <p className="slide-lead">这一单元的课件页尚未接入。</p>
      </Slide>
    );
  const references = (readPages(unit)[page]?.references ?? []).flatMap((id) => {
    if (!isReferenceId(id)) return [];
    return [
      {
        src: referenceImage(id),
        alt: item.title,
        caption: referenceCaption(id),
      },
    ];
  });
  const pageImage = references.length === 0 ? imageForCourseImage(item.image) : undefined;
  const images = references.length
    ? references
    : pageImage
      ? [{ src: pageImage, alt: item.title }]
      : [];
  return (
    <Slide label="课件阅读" layout="spread" images={images}>
      <h1 className="slide-title">{item.title}</h1>
      <ul className="slide-points">
        {item.points.map((point) => (
          <li key={point}>{point}</li>
        ))}
      </ul>
    </Slide>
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

function PredictStep({ unit }: { unit: Unit }) {
  const predict = predictOf(unit);
  const [saved, setSaved] = useState(() => readPredict(unit.id));
  if (!predict)
    return (
      <Slide label="预测" images={[]}>
        <p className="slide-lead">这一单元还没有预测。</p>
      </Slide>
    );
  const src = imageForCourseImage(predict.image);
  return (
    <Slide
      label={predict.title || "预测"}
      layout="spread"
      images={src ? [{ src, alt: predict.title }] : []}
    >
      {predict.title && <p className="slide-kicker">{predict.title}</p>}
      <h1 className="slide-title slide-question-title">{predict.prompt}</h1>
      {predict.lead && <p className="slide-lead">{predict.lead}</p>}
      <fieldset className="unit-choices">
        <legend>你的猜测</legend>
        {predict.options.map((option, index) => (
          <label key={option} data-selected={saved?.choice === index || undefined}>
            <input
              type="radio"
              name={`predict-${unit.id}`}
              checked={saved?.choice === index}
              disabled={saved !== undefined}
              onChange={() => {
                if (saved) return;
                setSaved(savePredictFirst(unit.id, index, option));
              }}
            />
            {option}
          </label>
        ))}
      </fieldset>
      <div className="slide-answer">
        <p className="unit-feedback" role="status" data-empty={!saved || undefined}>
          {saved ? `${predict.saved}${predict.transition ? ` ${predict.transition}` : ""}` : ""}
        </p>
      </div>
    </Slide>
  );
}

function LookStep({ unit, page }: { unit: Unit; page: number }) {
  const current = lookPages(unit)[page];
  const look = unit.steps?.look;
  const [saved, setSaved] = useState<LookAnswer | undefined>(() => readLookAnswer(unit.id));
  const choice = saved?.choice;
  const checked = saved?.checked ?? false;
  const update = (answer: LookAnswer) => {
    setSaved(answer);
    writeLookAnswer(unit.id, answer);
  };
  if (!current || (current.kind === "question" && !look))
    return (
      <Slide label="观察与预测" images={[]}>
        <p className="slide-lead">这一单元的观察问题尚未接入。</p>
      </Slide>
    );
  if (current.kind === "reference") {
    const group: ReferenceGroup = { title: current.title, ids: current.ids.filter(isReferenceId) };
    return <ReferenceSlide group={group} />;
  }
  if (current.kind === "observation") return <Observation lessonId={current.id as LessonId} />;
  if (current.kind === "predict") return <PredictStep unit={unit} />;
  if (!look) return null;
  const images = "images" in look ? (look.images ?? []) : look.image ? [look.image] : [];
  return (
    <Slide
      label="观察与预测"
      images={images.flatMap((image) => {
        const src = imageForCourseImage(image);
        return src ? [{ src, alt: `观察用图 · ${image}` }] : [];
      })}
    >
      <h1 className="slide-title slide-question-title">{look.prompt}</h1>
      <fieldset className="unit-choices">
        <legend>你的判断</legend>
        {look.options.map((option, index) => (
          <label
            key={option}
            data-selected={choice === index || undefined}
            data-answer={checked && index === look.answer ? true : undefined}
          >
            <input
              type="radio"
              name={`look-${unit.id}`}
              checked={choice === index}
              disabled={checked}
              onChange={() => {
                // 揭晓后锁定选项：刷新后仍锁定，证据只记首答。
                if (!checked) update({ choice: index, checked: false });
              }}
            />
            {option}
          </label>
        ))}
      </fieldset>
      <div className="slide-answer">
        <button
          type="button"
          className="course-primary"
          disabled={choice === undefined || checked}
          onClick={() => {
            if (choice === undefined || checked) return;
            update({ choice, checked: true });
            // 作答即取证：先写连接器（正式来源），本地只做缓存；揭晓后不再重答。
            void recordAnswerEvidence({ unitId: unit.id, choice, answer: look.answer });
          }}
        >
          {choice === undefined ? "先选一个答案" : checked ? "已揭晓" : "看解释"}
        </button>
        <p
          className={`unit-feedback${checked && choice === look.answer ? " is-right" : ""}`}
          role="status"
          data-empty={!checked || undefined}
        >
          {checked ? `${choice === look.answer ? "看对了。" : "再看一眼："}${look.explain}` : ""}
        </p>
      </div>
    </Slide>
  );
}

const comparisonTitles: Record<string, string> = {
  "image24.webp": "静物构图示范",
  "image27.webp": "伦勃朗《戴软帽的自画像》",
  "image28.webp": "丢勒《枕头习作》",
  "structure-lamp-contact-close.svg": "台灯底座与灯杆接合",
  "structure-jar-rim-close.svg": "陶罐口沿与瓶身",
  "structure-book-detail-close.svg": "书脊与倒角细节",
  "structure-line-and-value.svg": "结构线与明暗关系",
  "structure-simplification.svg": "基本体概括示范",
  "structure-transfer.svg": "结构迁移对照",
};

/**
 * 检查图的状态：老连接器与 11-20 之前的检查图没有 `imageState`，有地址就当正式图；
 * 渲染中的条目地址还不能取，页面先占位，等轮询到正式图或预览图再换。
 */
function frameImageState(frame: FrameView): HomeworkImageState {
  return frame.imageState ?? "ready";
}

function CompareStep({ unit, progress }: { unit: Unit; progress: Progress }) {
  const compare = unit.steps?.compare;
  const unitLessonIds = [
    ...new Set([
      ...(unit.steps?.do ?? []).map((entry) => entry.level),
      ...plannedDoLessons(unit),
    ]),
  ];
  const unitLessonSet = new Set(unitLessonIds);
  // 严格按本单元关卡过滤回传画面：即使连接器返回其它关卡槽位或共用副本的旧图，也绝不串进本单元。
  const frames = progress.frames.filter((frame) => {
    const owner = frame.lessonId ?? progress.attemptLessonId;
    return !owner || unitLessonSet.has(owner);
  });
  const lastCheck = getCheckAnchor();
  const anchor =
    lastCheck?.attemptId === progress.attemptId &&
    (!lastCheck?.lessonId || unitLessonSet.has(lastCheck.lessonId))
      ? lastCheck
      : undefined;
  // 有本次检查锚点时，默认定位到 commandId 匹配的画面，而不是列表首张。
  const anchorIndex = anchor
    ? frames.findIndex((frame) => frame.commandId === anchor.commandId)
    : -1;
  const [active, setActive] = useState<number>();
  const [refIndex, setRefIndex] = useState(0);
  const [zoomed, setZoomed] = useState(false);
  /** 作业归档里的实机画面：练习关掉后（没有当前 attempt）比页就靠它显示学员原图。 */
  const [archived, setArchived] = useState<FrameView[]>([]);
  const [reloadTick, setReloadTick] = useState(0);
  const [zoomedSrc, setZoomedSrc] = useState<string>();
  const [broken, setBroken] = useState<Record<string, boolean>>({});
  const anchoredOnce = useRef(false);
  /** 灯箱：记住是谁打开的，关掉后把焦点还回去（Esc／收起／点遮罩都一样）。 */
  const lightboxRef = useRef<HTMLDivElement>(null);
  const lightboxOpener = useRef<HTMLElement | null>(null);
  const lightboxCloseRef = useRef<HTMLButtonElement>(null);

  // frames 是异步刷新的：锚点对应图出现时定位过去一次，之后尊重手动切换。
  useEffect(() => {
    if (anchorIndex >= 0 && !anchoredOnce.current) {
      anchoredOnce.current = true;
      setActive(anchorIndex);
    }
  }, [anchorIndex]);

  const lightboxOpen = zoomed || Boolean(zoomedSrc);

  /** 打开灯箱：记下触发按钮，焦点随后落到「收起」。 */
  function openLightbox(trigger: HTMLElement | null) {
    lightboxOpener.current = trigger ?? (document.activeElement as HTMLElement | null);
  }

  function closeLightbox() {
    setZoomed(false);
    setZoomedSrc(undefined);
  }

  // 灯箱：打开时焦点移入，Tab／Shift+Tab 封闭在框内，关闭后焦点回到触发它的按钮。
  useEffect(() => {
    const dialog = lightboxRef.current;
    if (!lightboxOpen || !dialog) return;
    const opener = lightboxOpener.current ?? (document.activeElement as HTMLElement | null);
    lightboxCloseRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeLightbox();
        return;
      }
      if (event.key !== "Tab") return;
      const focusables = [
        ...dialog.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])',
        ),
      ];
      if (focusables.length === 0) return;
      const first = focusables[0]!;
      const last = focusables[focusables.length - 1]!;
      const inside = dialog.contains(document.activeElement);
      if (event.shiftKey && (!inside || document.activeElement === first)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (!inside || document.activeElement === last)) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      lightboxOpener.current = null;
      // 卸载这一帧里回焦：触发按钮还在文档里才聚焦，避免把焦点丢给 BODY。
      if (opener && document.contains(opener)) opener.focus();
    };
  }, [lightboxOpen]);

  if (!compare)
    return (
      <Slide label="对照" images={[]}>
        <p className="slide-lead">这一单元的对照素材尚未接入。</p>
      </Slide>
    );

  const threeViews = compare.mine === "three-views";
  // 当前练习没有画面时退回作业归档：两者都是学员自己的实机原图。
  const mineFrames = frames.length > 0 ? frames : archived;
  const usingArchive = frames.length === 0 && archived.length > 0;
  // 画室按三次拍摄的固定顺序入位：第 1/2/3 张各占一个图位，缺位不补、不移动。
  const threeViewFrames = threeViews ? mineFrames.slice(-3) : [];
  // 示范图由 P0-33 出图，清单里给了才显示；没有示范的单元仍走名作占位。
  const demonstrations: ReadonlyArray<{ image: string; title: string }> =
    "demonstrations" in compare && Array.isArray(compare.demonstrations)
      ? (compare.demonstrations as ReadonlyArray<{ image: string; title: string }>)
      : [];
  const hasDemonstrations = demonstrations.length > 0;
  const mineLabel = threeViews ? "我的三张观察位置" : "我的取景画面";
  const emptyHint =
    unit.id === "light" &&
    (anchor || (progress.passedLessons ?? []).includes("light-01-shadow-tile"))
      ? "已有评分，这次没有收到 Blender 画面。请在准备工具页确认已安装最新版课堂插件，下一次检查会重新取图。"
      : threeViews
        ? "在真实 Blender 中绕静物拍下三个观察位置后，画面会回传到这里。"
        : "在真实 Blender 中完成一次「检查」后，画面会回传到这里。";
  const currentIndex = mineFrames.length
    ? Math.min(active ?? mineFrames.length - 1, mineFrames.length - 1)
    : 0;
  const current = mineFrames[currentIndex];
  const isThisCheck = (commandId: string) => Boolean(anchor && commandId === anchor.commandId);
  // 锚点存在但列表里没有那张图（已被轮转掉）：明确报状态，不拿别的图冒充本次。
  const anchoredMissing = Boolean(anchor && mineFrames.length > 0 && anchorIndex < 0);
  /** 画面上屏一律用实机原图地址（`frameUrl`），缺图时退回旧地址。 */
  const frameSrc = (frame: FrameView) => frame.frameUrl ?? frame.url;
  const frameStateOf = (frame: FrameView): HomeworkImageState => {
    if (frame.available === false) return "missing";
    return frame.frameUrl ? "ready" : frameImageState(frame);
  };
  const frameUnavailable = (url: string) => Boolean(broken[url]);

  // 画室：上下两排各三个等宽图位，同列对齐。学生位按拍摄顺序固定第 1/2/3 位，
  // 0/3 时也保留三个空位，不因缺图减少或挪位。
  const studentSlots = [0, 1, 2].map((position) => ({
    position,
    frame: threeViewFrames[position],
    index: mineFrames.length - threeViewFrames.length + position,
  }));

  const remembered = recallLine(recallOf(unit), readPredict(unit.id));
  const localIntent = readUnitIntent(unit.id)?.label;
  const [archivedIntent, setArchivedIntent] = useState<string>();
  const [lightPassed, setLightPassed] = useState(false);
  useEffect(() => {
    let active = true;
    const lessonIds = [
      ...new Set([
        ...(unit.steps?.do ?? []).map((entry) => entry.level),
        ...plannedDoLessons(unit),
      ]),
    ];
    void Promise.all(lessonIds.map((lessonId) => listHomework(lessonId).catch(() => []))).then(
      (lists) => {
        if (!active) return;
        const entries = lists.flat();
        // 归档里的图就是实机原图：没有当前练习时按作业列表补位，不再空着。
        setArchived(
          entries
            .filter((entry) => entry.image?.url || entry.frameUrl || entry.available === false)
            .sort((left, right) => Date.parse(left.savedAt) - Date.parse(right.savedAt))
            .map((entry) => ({
              frameId: entry.homeworkId,
              lessonId: entry.lessonId,
              commandId: entry.commandId,
              url: entry.image?.url ?? "",
              width: entry.image?.width ?? 0,
              height: entry.image?.height ?? 0,
              bytes: entry.image?.bytes ?? 0,
              captureMs: 0,
              capturedAt: entry.savedAt,
              imageState: (entry.imageState ?? "ready") as HomeworkImageState,
              ...(entry.frameUrl ? { frameUrl: entry.frameUrl } : {}),
              ...(entry.available === undefined ? {} : { available: entry.available }),
            })),
        );
        const passed = entries.some((entry) => entry.passed);
        if (unit.id === "light" && passed) markShadowResultRevealed();
        setLightPassed(unit.id === "light" && passed);
        const newest = entries
          .filter((entry) => entry.intentId !== undefined)
          .sort((left, right) => Date.parse(right.savedAt) - Date.parse(left.savedAt))[0];
        setArchivedIntent(newest ? labelForIntent(newest.intentId) : undefined);
      },
    );
    return () => {
      active = false;
    };
  }, [unit.id, unit.steps, reloadTick]);
  const shadowRecall = unit.id === "light" ? shadowCompareLine(lightPassed) : undefined;

  return (
    <section
      className={`slide-band slide-compare${remembered ? " slide-compare-recall" : ""}`}
      aria-labelledby="unit-compare-title"
    >
      <div className="slide-plate">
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
                      frameStateOf(frame) === "rendering" ? (
                        <div className="unit-frame-window unit-frame-empty">
                          <span>{imageLabel("rendering")}</span>
                          <p>{imageDetail("rendering")}</p>
                        </div>
                      ) : frameUnavailable(frameSrc(frame)) || frameStateOf(frame) === "missing" ? (
                        <div className="unit-frame-window unit-frame-empty">
                          <span>{imageLabel("missing")}</span>
                          <p>{imageDetail("missing")}</p>
                        </div>
                      ) : (
                        <button
                          type="button"
                          className="unit-frame-window unit-frame-image"
                          onClick={(event) => {
                            openLightbox(event.currentTarget);
                            setActive(index);
                            setZoomed(true);
                          }}
                          aria-label={`放大第 ${position + 1} 个观察位置`}
                        >
                          <LocalImage
                            src={frameSrc(frame)}
                            alt={`第 ${position + 1} 个观察位置`}
                            onFailed={() =>
                              setBroken((previous) => ({ ...previous, [frameSrc(frame)]: true }))
                            }
                          />
                          <span className="unit-frame-zoomhint">点图放大</span>
                          {frameStateOf(frame) === "preview" && (
                            <span className="unit-frame-badge">预览图</span>
                          )}
                        </button>
                      )
                    ) : (
                      <div className="unit-frame-window unit-frame-empty">
                        <span>待拍摄</span>
                      </div>
                    )}
                    <figcaption>
                      第 {position + 1} 位
                      {frame && isThisCheck(frame.commandId) ? " · 本次拍摄" : ""}
                    </figcaption>
                  </figure>
                ))}
              </div>
            </div>
            {hasDemonstrations && (
              <div className="unit-six-row">
                <h3 className="unit-six-row-label">Blender 示范 · 三个观察位置</h3>
                <div className="unit-six-cells">
                  {demonstrations.map((demonstration) => {
                    const src = imageForCourseImage(demonstration.image);
                    return (
                      <figure className="unit-frame course-sheet" key={demonstration.image}>
                        <button
                          type="button"
                          className="unit-frame-window unit-frame-image"
                          onClick={(event) => {
                            if (!src) return;
                            openLightbox(event.currentTarget);
                            setZoomedSrc(src);
                          }}
                          aria-label={`放大${demonstration.title}`}
                        >
                          <img src={src} alt={`Blender 示范 · ${demonstration.title}`} />
                          <span className="unit-frame-zoomhint">点图放大</span>
                        </button>
                        <figcaption>{demonstration.title}</figcaption>
                      </figure>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        ) : (
          <div
            className={
              compare.references.length > 1 ? "unit-compare-dual" : "unit-compare-grid"
            }
          >
            <figure className="unit-frame course-sheet">
              {current ? (
                <>
                  {frameStateOf(current) === "rendering" ? (
                    <div className="unit-frame-empty">
                      <span>{imageLabel("rendering")}</span>
                      <p>{imageDetail("rendering")}</p>
                    </div>
                  ) : frameUnavailable(frameSrc(current)) || frameStateOf(current) === "missing" ? (
                    <div className="unit-frame-empty">
                      <span>{imageLabel("missing")}</span>
                      <p>
                        {current.available === false
                          ? "这次没取到实机画面：截图没成功，或 Blender 窗口当时不在前台。回练习里换好视角再检查一次即可重拍。"
                          : imageDetail("missing")}
                      </p>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="unit-frame-image"
                      onClick={(event) => {
                        openLightbox(event.currentTarget);
                        setZoomed(true);
                      }}
                      aria-label={`放大第 ${currentIndex + 1} 次检查的画面`}
                    >
                      <LocalImage
                        src={frameSrc(current)}
                        alt={mineLabel}
                        onFailed={() =>
                          setBroken((previous) => ({ ...previous, [frameSrc(current)]: true }))
                        }
                      />
                      <span className="unit-frame-zoomhint">点图放大</span>
                      {frameStateOf(current) === "preview" && (
                        <span className="unit-frame-badge">预览图</span>
                      )}
                    </button>
                  )}
                  {mineFrames.length > 1 && (
                    <div
                      className="unit-frame-strip"
                      role="group"
                      aria-label={`${mineLabel} · 前后切换`}
                    >
                      {mineFrames.map((frame, index) => (
                        <button
                          type="button"
                          key={frame.commandId}
                          className="unit-frame-thumb"
                          aria-pressed={index === currentIndex}
                          aria-label={`第 ${index + 1} 次检查的画面${isThisCheck(frame.commandId) ? "（本次检查）" : "（历史对照）"}`}
                          onClick={() => setActive(index)}
                        >
                          {frameStateOf(frame) === "rendering" ? (
                            <span className="unit-frame-thumb-missing" aria-hidden="true">
                              …
                            </span>
                          ) : frameUnavailable(frameSrc(frame)) ||
                            frameStateOf(frame) === "missing" ? (
                            <span className="unit-frame-thumb-missing" aria-hidden="true">
                              ×
                            </span>
                          ) : (
                            <LocalImage
                              src={frameSrc(frame)}
                              alt=""
                              onFailed={() =>
                                setBroken((previous) => ({ ...previous, [frameSrc(frame)]: true }))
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
                    {currentIndex + 1} 张{frameImageState(current) === "preview" && " · 预览图"}
                    {usingArchive && " · 来自作业归档"}
                  </figcaption>
                </>
              ) : (
                <>
                  <div className="unit-frame-empty">
                    <span>尚无检查画面</span>
                    <p>{emptyHint}</p>
                    <button
                      type="button"
                      className="course-secondary"
                      onClick={() => setReloadTick((tick) => tick + 1)}
                    >
                      重新读回画面
                    </button>
                  </div>
                  <figcaption>{mineLabel}</figcaption>
                </>
              )}
            </figure>
            {compare.references.length > 1 ? (
              (() => {
                const safeIdx = Math.min(refIndex, compare.references.length - 1);
                const activeRef = compare.references[safeIdx]!;
                const title = comparisonTitles[activeRef.image] ?? `对照范例 ${safeIdx + 1}`;
                const src = imageForCourseImage(activeRef.image);
                return (
                  <figure className="unit-frame course-sheet unit-compare-ref-card">
                    <button
                      type="button"
                      className="unit-frame-window unit-frame-image"
                      onClick={(event) => {
                        if (!src) return;
                        openLightbox(event.currentTarget);
                        setZoomedSrc(src);
                      }}
                      aria-label={`放大对照范例：${title}`}
                    >
                      <img src={src} alt={title} />
                      <span className="unit-frame-zoomhint">点图放大</span>
                    </button>
                    <div className="unit-ref-tabs" role="tablist" aria-label="切换对照范例">
                      {compare.references.map((item, idx) => {
                        const tabTitle = comparisonTitles[item.image] ?? `范例 ${idx + 1}`;
                        return (
                          <button
                            key={item.image}
                            type="button"
                            role="tab"
                            className="unit-ref-tab"
                            aria-selected={idx === safeIdx}
                            onClick={() => setRefIndex(idx)}
                          >
                            {tabTitle}
                          </button>
                        );
                      })}
                    </div>
                    <figcaption>对照范例 · {title}</figcaption>
                  </figure>
                );
              })()
            ) : (
              compare.references.map(({ image }) => {
                const title = comparisonTitles[image] ?? "对照范例";
                const src = imageForCourseImage(image);
                return (
                  <figure className="unit-frame course-sheet" key={image}>
                    <button
                      type="button"
                      className="unit-frame-window unit-frame-image"
                      onClick={(event) => {
                        if (!src) return;
                        openLightbox(event.currentTarget);
                        setZoomedSrc(src);
                      }}
                      aria-label={`放大${title}`}
                    >
                      <img src={src} alt={title} />
                      <span className="unit-frame-zoomhint">点图放大</span>
                    </button>
                    <figcaption>{title}</figcaption>
                  </figure>
                );
              })
            )}
          </div>
        )}
      </div>
      <div className="slide-sheet">
        <h1 id="unit-compare-title" className="slide-title">
          把画摆在一起
        </h1>
        <p className="slide-lead">
          {(archivedIntent ?? (frames.length > 0 ? localIntent : undefined)) && (
            <>你选的是：{archivedIntent ?? localIntent}。 </>
          )}
          {compare.prompt}
          {remembered && (
            <>
              <br />
              <span className="slide-recall">{remembered}</span>
            </>
          )}
          {shadowRecall && (
            <>
              <br />
              <span className="slide-recall">{shadowRecall}</span>
            </>
          )}
        </p>
        {anchoredMissing && (
          <p className="unit-feedback" role="status">
            这次检查的画面已不在本机（只保留最近 12 张）。分数仍然有效，上面显示的是其它检查的画面。
          </p>
        )}
        <CompareQuickJudge unit={unit} />
      </div>
      {zoomedSrc && (
        <div
          className="frame-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label="放大的对照图"
          ref={lightboxRef}
          onClick={closeLightbox}
        >
          <div
            className="frame-lightbox-paper course-sheet"
            onClick={(event) => event.stopPropagation()}
          >
            <header>
              <p>对照近图</p>
              <button
                type="button"
                className="course-secondary"
                ref={lightboxCloseRef}
                onClick={closeLightbox}
              >
                收起
              </button>
            </header>
            <img src={zoomedSrc} alt="放大的对照图" />
          </div>
        </div>
      )}
      {zoomed && current && !frameUnavailable(current.url) && (
        <div
          className="frame-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={`放大的${mineLabel}`}
          ref={lightboxRef}
          onClick={closeLightbox}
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
              <button
                type="button"
                className="course-secondary"
                ref={lightboxCloseRef}
                onClick={closeLightbox}
              >
                收起
              </button>
            </header>
            <LocalImage src={frameSrc(current)} alt={`放大的${mineLabel}`} />
            {mineFrames.length > 1 && (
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
                  disabled={currentIndex === mineFrames.length - 1}
                  onClick={() => setActive(Math.min(mineFrames.length - 1, currentIndex + 1))}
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

const COMPARE_CHOICES: Record<string, string[]> = {
  studio: [
    "前面形体的完整轮廓挡住了后面的边线",
    "换到斜侧面后前后关系最容易看清",
    "不同角度下被遮住的轮廓位置会变",
  ],
  composition: ["主体大小与四周留白符合我选的意图", "调整视角后整组静物都稳稳留在画框里"],
  perspective: ["退深边线在透视里收拢、在正交里平行", "转角和俯仰改变了消失点的数量"],
  structure: ["复杂静物可以拆成基本几何体与中轴关系", "平滑着色和倒角让转折与明暗更自然"],
  light: ["投影总是伸向背离主光的一侧", "主光方向与辅光强弱决定了三大面与暗部层次"],
  material: ["光滑与粗糙改变了高光大小和边缘软硬", "金属反射环境、玻璃透出背景线"],
  space: ["遮挡和近实远虚共同交代了前中后三层"],
};

function CompareQuickJudge({ unit }: { unit: Unit }) {
  const [draft, setDraft] = useState(() => readReflect(unit.id));
  const choices = COMPARE_CHOICES[unit.id] ?? ["我从画面里看出了本单元的变化依据"];
  const picked = draft?.selfCheck ?? [];
  const text = draft?.text ?? "";
  function toggle(index: number) {
    const next = picked.includes(index) ? picked.filter((v) => v !== index) : [...picked, index];
    setDraft(writeReflect(unit.id, { text, selfCheck: next }));
  }
  return (
    <div className="visual-judge-box">
      <p className="visual-judge-title">对照上方画面，点选你看到的依据（无需手抄）</p>
      <div className="visual-chip-row">
        {choices.map((item, index) => (
          <button
            key={item}
            type="button"
            className="visual-chip"
            data-selected={picked.includes(index) || undefined}
            onClick={() => toggle(index)}
          >
            {item}
          </button>
        ))}
      </div>
      <details className="optional-note-details">
        <summary>补充一句观察笔记（选填，不填也可继续）</summary>
        <textarea
          maxLength={200}
          value={text}
          placeholder="想补充记录可写在这里……"
          onChange={(event) =>
            setDraft(writeReflect(unit.id, { text: event.currentTarget.value, selfCheck: picked }))
          }
        />
      </details>
    </div>
  );
}

function ReflectStep({ unit }: { unit: Unit }) {
  return (
    <section className="slide-solo slide-sheet slide-reflect" aria-label="观察判断">
      <h1 className="slide-title">对照画面做判断</h1>
      <CompareQuickJudge unit={unit} />
    </section>
  );
}

/** 「得」有知识点时分两页：先工具，再知识点与证据；进下一单元的按钮放在最后一页。 */
function gainPageCount(unitId: string) {
  return pointsForUnit(unitId).length > 0 ? 2 : 1;
}

function GainNext({ unit }: { unit: Unit }) {
  // 按单元顺接进入下一个可访问单元（含开放与建设中），不再跨单元跳关。
  const following = units.find(
    (item) => item.index > unit.index && unitAvailability(item) !== "locked",
  );
  return (
    <div className="unit-gain-next slide-sheet-foot">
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
  );
}

function GainStep({ unit, progress, page }: { unit: Unit; progress: Progress; page: number }) {
  if (page > 0)
    return (
      <section className="slide-solo slide-sheet slide-knowledge" aria-label="知识点与证据">
        <KnowledgeSummary unitId={unit.id} />
        <GainNext unit={unit} />
      </section>
    );
  const gain = unit.steps?.gain;
  const ids = [...(gain?.skills ?? []), ...(gain?.optionalSkills ?? [])];
  const learned = ids.flatMap((id) => {
    const skill = findSkill(id);
    return skill ? [skill] : [];
  });
  const stage = unit.advancesTo;
  const stageIndex = stageOrder(stage);
  return (
    <section className="slide-spread slide-gain" aria-labelledby="unit-gain-title">
      <div className="slide-plate">
        <div className="slide-well">
          <StillLife stageIndex={Math.max(progress.stageIndex, stageIndex)} />
        </div>
      </div>
      <div className="slide-sheet">
        <h1 id="unit-gain-title" className="slide-title">
          这一课用过的工具
        </h1>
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
        {gainPageCount(unit.id) === 1 && <GainNext unit={unit} />}
      </div>
    </section>
  );
}

export function UnitPage({
  unitId,
  initialStep = "read",
  initialPage = 0,
}: {
  unitId: string;
  initialStep?: StepId;
  initialPage?: number;
}) {
  const unit = findUnit(unitId);
  const [step, setStep] = useState<StepId>(initialStep);
  const [page, setPage] = useState(initialPage);
  const [progress, setProgress] = useState<Progress | undefined>();
  const unifiedSteps = unit ? unifiedDoSteps(unit.id) : [];
  const unifiedDone = unifiedSteps.length > 0;
  // 走进画室的画面来自三次「拍一张」，其余单元来自各关卡槽位自己的「检查」回图。
  const frameSource = unit?.id === "studio" ? "views" : "checks";
  const defaultLessonId = unit
    ? (unifiedSteps[0]?.lessonId ?? unit.steps?.do?.[0]?.level ?? plannedDoLessons(unit)[0])
    : undefined;
  const [activeLessonId, setActiveLessonId] = useState<string | undefined>(defaultLessonId);
  // REQ-012：七个开放单元的「做」已收敛为一张统一分步页，步骤内自行同步当前关卡；
  // 只有尚未接入统一工作区的单元（赏析与创作）才沿用逐页计划练习。
  const currentPlannedLessonId =
    unit && step === "do" && !unifiedDone ? plannedDoLessons(unit)[page] : undefined;

  // 切换单元或切到通用练习页里的不同关卡时，同步本单元当前关卡 ID，绝不沿用上一单元的槽位。
  useEffect(() => {
    setActiveLessonId(currentPlannedLessonId ?? defaultLessonId);
  }, [unitId, currentPlannedLessonId, defaultLessonId]);

  const effectiveLessonId = currentPlannedLessonId ?? activeLessonId ?? defaultLessonId;

  // 进入单元与每次切到「比」时重新取本关卡自己的画面，严禁省略 lessonId 读全局默认槽。
  useEffect(() => {
    let active = true;
    void loadProgress(effectiveLessonId, frameSource).then((value) => {
      if (active) setProgress(value);
    });
    return () => {
      active = false;
    };
  }, [step === "compare", effectiveLessonId, frameSource]);

  // P0-51：检查图异步渲染。分数已在「做」步给出，这里等到正式图或预览图再换，不让学生手动刷。
  const renderPending = progress?.frames.some((frame) => frame.imageState === "rendering") ?? false;
  useRenderWatch(renderPending, () => {
    void loadProgress(effectiveLessonId, frameSource).then(setProgress);
  });

  useEffect(() => {
    document.title = unit ? `${unit.title} · 素描场景` : "素描场景";
  }, [unit]);

  useEffect(() => {
    if (!unit) return;
    const place = { unitId: unit.id, step: step as ResumeStep, page };
    writeResume(place);
    clearReconnect();
    const hash = resumeHash(place);
    if (window.location.hash !== hash) {
      const url = new URL(window.location.href);
      url.hash = hash;
      window.history.replaceState(null, "", url);
    }
  }, [unit, step, page]);

  useEffect(() => {
    const sync = () => {
      const match = /^#\/unit\/([a-z-]+)(?:\/([a-z]+))?(?:\/(\d+))?$/.exec(window.location.hash);
      if (!match || match[1] !== unitId) return;
      const nextStep = steps.find((item) => item.id === match[2])?.id;
      if (nextStep) setStep(nextStep);
      setPage(Number(match[3] ?? 0) || 0);
    };
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, [unitId]);

  if (!unit) {
    return (
      <main className="blender-course unit-page unit-slides">
        <p>没有找到这个单元。</p>
        <a href="#/">返回主页</a>
      </main>
    );
  }

  const visibleSteps = steps.filter((item) => stepPages(unit, item.id).length > 0);
  const effectiveStep: StepId = visibleSteps.some((item) => item.id === step)
    ? step
    : (visibleSteps[0]?.id ?? "read");
  const pageCount = (section: StepId) => Math.max(1, stepPages(unit, section).length);
  const comparePage = stepPages(unit, "compare")[page];
  const compareKind = comparePage?.step === "compare" ? comparePage.kind : "images";
  const stepIndex = visibleSteps.findIndex(({ id }) => id === effectiveStep);
  const count = pageCount(effectiveStep);
  const slideNumber =
    visibleSteps.slice(0, stepIndex).reduce((total, item) => total + pageCount(item.id), 0) +
    page +
    1;
  const totalSlides = visibleSteps.reduce((total, item) => total + pageCount(item.id), 0);
  function goTo(nextStep: StepId, nextPage = 0) {
    setStep(nextStep);
    setPage(nextPage);
  }
  const previous = page > 0 ? effectiveStep : visibleSteps[stepIndex - 1]?.id;
  const next = page + 1 < count ? effectiveStep : visibleSteps[stepIndex + 1]?.id;

  // P1-5：非输入／非选择／非灯箱状态下，← / → 方向键等同上一页／下一页。
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
        return;
      }
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.closest("input, textarea, select, [contenteditable='true']") ||
          target.closest("fieldset.unit-choices, fieldset.game-live-prediction, [role='radiogroup']"))
      ) {
        return;
      }
      if (document.querySelector(".frame-lightbox, [role='dialog']")) {
        return;
      }
      if (event.key === "ArrowLeft" && previous) {
        event.preventDefault();
        goTo(previous, page > 0 ? page - 1 : pageCount(previous) - 1);
      } else if (event.key === "ArrowRight" && next) {
        event.preventDefault();
        goTo(next, page + 1 < count ? page + 1 : 0);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [previous, next, page, count, unit]);

  const hasLevels = Boolean(unit.steps?.do?.length);

  return (
    <main className="blender-course unit-page unit-slides">
      <CourseTopbarUnit
        center={
          <UnitProgressBar
            unit={unit}
            completedUnits={progress?.completedUnits ?? []}
            passedLessons={progress?.passedLessons ?? []}
          />
        }
      />

      <div className="unit-body" key={`${effectiveStep}-${page}`} data-slide-step={effectiveStep}>
        <p className="slide-eyebrow">
          <span>{unit.title}</span>
          <span>
            {visibleSteps[stepIndex]?.label} · {visibleSteps[stepIndex]?.name}
          </span>
        </p>
        <div className="slide-content">
          {effectiveStep === "read" && <ReadStep unit={unit} page={page} />}
          {effectiveStep === "look" && <LookStep unit={unit} page={page} />}
          {effectiveStep === "do" && (
            <section className="slide-do" aria-label="Blender 实练">
              {unifiedDone ? (
                <UnifiedDoWorkspace
                  key={unit.id}
                  unit={unit}
                  onLessonChange={setActiveLessonId}
                />
              ) : (
                <Slide label="Blender 实练" images={[]}>
                  <p className="slide-lead">
                    {hasLevels
                      ? "实练正在接入，请先用准备工具页完成连接。"
                      : "这一单元的实练尚未接入，可先读课件、看名作。"}
                  </p>
                </Slide>
              )}
            </section>
          )}
          {effectiveStep === "compare" &&
            (compareKind === "reflect" ? (
              <ReflectStep unit={unit} />
            ) : (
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
            ))}
          {effectiveStep === "gain" && (
            <GainStep
              unit={unit}
              page={page}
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
      </div>
      <nav className="unit-slide-footer" aria-label="课件翻页">
        <button
          type="button"
          className="course-secondary"
          disabled={!previous}
          onClick={() => previous && goTo(previous, page > 0 ? page - 1 : pageCount(previous) - 1)}
        >
          上一页
        </button>
        <span className="slide-progress" aria-live="polite">
          <span className="slide-ticks" aria-hidden="true">
            {visibleSteps.map((item, itemIndex) => (
              <span key={item.id} className="slide-tick-group" data-step={item.label}>
                {Array.from({ length: pageCount(item.id) }, (_, tickIndex) => {
                  const before =
                    itemIndex < stepIndex || (itemIndex === stepIndex && tickIndex < page);
                  const now = itemIndex === stepIndex && tickIndex === page;
                  return (
                    <i
                      key={tickIndex}
                      data-state={now ? "current" : before ? "done" : "upcoming"}
                    />
                  );
                })}
              </span>
            ))}
          </span>
          <span className="slide-count">
            {visibleSteps[stepIndex]?.label} · {slideNumber} / {totalSlides}
          </span>
        </span>
        {next ? (
          <button
            type="button"
            className={effectiveStep === "do" ? "course-secondary" : "course-primary"}
            onClick={() => goTo(next, page + 1 < count ? page + 1 : 0)}
          >
            下一页
          </button>
        ) : (
          <span />
        )}
      </nav>
    </main>
  );
}
