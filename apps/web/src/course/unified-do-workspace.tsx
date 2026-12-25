import { bandForScore100, bandLabel, gradeSummaryOf, resolveEffectiveStepGrade, type EffectiveStepGrade } from "./grading";
import {
  sendHelpRequestToClassroom,
  SNAPSHOT_SCOPE_NOTICE,
  syncSubmissionToClassroom,
} from "./classroom-sync";
import { latestStepPassed } from "./portfolio-records";
import { previewFor, retryOriginal } from "./course-preview";
import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { layerNames } from "../exercises/scene-names";
import { createLiveBackend, criterionLabel } from "../exercises/backend";
import {
  isGraduationWork,
  listHomework,
  requestLocal,
  type HomeworkEntry,
  type ViewportFocus,
} from "../blender-classroom-live";
import { hasPendingExternalReset, readProgressResetMarker } from "../classroom/reset-progress";
import { useBlenderConnection } from "./topbar";
import { practiceWindow } from "../prepare-launch";
import type { ConnectionStatus } from "../connection-diagnosis";
import type { AttemptRef, CheckResult, ImageMark, StepCapture } from "../exercises/contracts";
import { imageStateOf, originalShotOf } from "../homework-image";
import { useRenderWatch } from "../render-watch";
import type { Unit } from "./course-data";
import { AlbumSpread, CreationSheet, creationSubmission, restoreDraft, type CreationDraft } from "./creation-sheet";
import { LocalImage } from "./local-image";
import { placeFromHash, practiceHash } from "./resume-page";
import { practiceStyleGroup, styleFromRecord, styledStep } from "./practice-styles";
import { unifiedDoSteps, type DoStep } from "./unified-do-steps";
import { PracticeGuide } from "./practice-guide";
import { guideForStep, publishActiveGuide } from "./active-guide";

/** 标注点之间最小间距（按画幅归一化坐标计），防止把全部标点叠在同一个小区域里蒙混过关。 */
const MIN_MARK_GAP = 0.03;

function marksSpreadValid(marks: readonly ImageMark[]): boolean {
  const centers = marks.map(({ kind, at: [x, y], size }) =>
    kind === "rect" && size ? [x + size[0] / 2, y + size[1] / 2] as const : [x, y] as const);
  return centers.every(([x, y], index) => centers.slice(index + 1)
    .every(([bx, by]) => !(Math.hypot(x - bx, y - by) < MIN_MARK_GAP)));
}

const currentKey = (unitId: string) => `sketch.do.current.${unitId}`;
const marksKey = (unitId: string, step: DoStep) =>
  `sketch.do.marks.${unitId}.${step.lessonId}.${step.stepId}`;
const stepKey = (step: DoStep) => `${step.lessonId}:${step.stepId}`;

type AnswerPhoto = {
  url?: string | undefined;
  capture?: StepCapture | undefined;
  annotation?: CheckResult["annotation"];
  finalRender?: boolean;
};

function readLocal<T>(key: string, decode: (raw: string) => T): T | undefined {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? decode(raw) : undefined;
  } catch {
    return undefined;
  }
}

function readCurrent(unitId: string, count: number): number {
  return readLocal(currentKey(unitId), raw => {
    const index = Number(raw);
    return Number.isInteger(index) && index >= 0 && index < count ? index : 0;
  }) ?? 0;
}

function writePracticeRecord(key: string, value: unknown) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // 本机存储不可用时，保留页面中的进度、标记和自评。
  }
}

const connectionHint = "请点击右上角的插头图标，连接 Blender。";

function readMarks(unitId: string, step: DoStep, frameId: string): ImageMark[] {
  if (!frameId) return [];
  const parsed = readLocal<{ frameId?: unknown; marks?: unknown }>(marksKey(unitId, step), JSON.parse);
  return parsed?.frameId === frameId && Array.isArray(parsed.marks) ? parsed.marks as ImageMark[] : [];
}

function belongsToStep(entry: HomeworkEntry, step: DoStep) {
  return entry.stepId === step.stepId || (!entry.stepId && Boolean(practiceStyleGroup(step.lessonId)));
}

const realPhoto = (entry: HomeworkEntry | undefined) => originalShotOf(entry).url;

type Evaluation = {
  ok: boolean;
  score100: number | null;
  bandText: string;
  source?: "teacher" | "auto" | "ungraded";
  teacherComment?: string;
  title: string;
  desc: string;
  advice?: string[];
};

function evalCopy(
  step: DoStep,
  index: number,
  entry: HomeworkEntry | undefined,
  result: CheckResult | undefined,
  effective?: EffectiveStepGrade,
): Evaluation {
  const row = result?.homework ?? entry;
  if (row?.pointShadowCommandId && row.pointShadowCommandId === row.commandId) {
    return {
      ok: false,
      score100: null,
      bandText: "步骤进行中",
      title: "点光已记录",
      desc: "保持灯位不动，切换到面光，尺寸设为 0.3 米，再检查这一步。",
    };
  }
  const prefix = `第 ${index + 1} 步`;
  if (!result?.score && !entry) {
    return { ok: false, score100: null, bandText: "未评价", title: `${prefix}待练习`, desc: "" };
  }

  const summary = gradeSummaryOf(row) ?? (result?.score ? {
    score100: Math.round(Math.max(0, Math.min(1, result.score.score)) * 100),
    band: bandForScore100(Math.round(Math.max(0, Math.min(1, result.score.score)) * 100)),
    label: bandLabel(bandForScore100(Math.round(Math.max(0, Math.min(1, result.score.score)) * 100))),
    source: "auto" as const,
  } : undefined);

  const failed = (result?.score?.terms ?? entry?.terms ?? []).filter(term => term.hit < 1);
  const advice = failed.map(term => {
    const tip = "advice" in term && typeof term.advice === "string" ? term.advice.trim() : "";
    const label = "label" in term && typeof term.label === "string" ? term.label.trim() : criterionLabel(step.lessonId, term.id) ?? "";
    if (tip && label && !tip.includes(label)) return `「${label}」可改进：${tip}`;
    return tip || (label ? `「${label}」可继续优化` : "");
  });
  const uniqueAdvice = [...new Set(advice.filter(Boolean))];
  const teacherComment = row?.teacherReview?.comment;

  if (!summary || summary.score100 === null) {
    if (effective && effective.latestUngraded && effective.score100 !== null) {
      const sourceTag = effective.source === "teacher" ? "（教师复核）" : "";
      return {
        ok: effective.score100 >= 60,
        score100: effective.score100,
        bandText: `${effective.label} · 最新待评`,
        source: effective.source,
        ...(teacherComment ? { teacherComment } : {}),
        title: `${prefix} · 历史有效成绩 ${effective.score100} 分（${effective.label}${sourceTag}）· 本次作品暂无法评价`,
        desc: `本次最新提交暂无法自动识别（不计低分），当前仍保留历史有效成绩 ${effective.score100} 分。你可以继续下一步，或请教师复核最新作品。`,
        advice: uniqueAdvice,
      };
    }
    return {
      ok: false,
      score100: null,
      bandText: "暂无法评价",
      source: "ungraded",
      ...(teacherComment ? { teacherComment } : {}),
      title: `${prefix} · 暂无法评价（不计低分）`,
      desc: summary?.ungradedReason ?? "系统暂时无法自动识别当前做法，不计低分。你可以继续下一步，或请教师复核。",
      advice: uniqueAdvice,
    };
  }

  const reached = summary.score100 >= 60;
  const sourceTag = summary.source === "teacher" ? "（教师复核）" : "";
  return {
    ok: reached,
    score100: summary.score100,
    bandText: summary.label,
    source: summary.source,
    ...(teacherComment ? { teacherComment } : {}),
    title: `${prefix} · ${summary.score100} 分 · ${summary.label}${sourceTag}`,
    desc: reached
      ? (uniqueAdvice.length ? "已达到有效范围，可继续优化细节或进入下一步。" : "已充分达成目标，可继续下一步。")
      : (result?.recognition?.message ?? "当前成果尚未进入有效范围，可按建议继续改进，也可自主进入下一步。"),
    advice: uniqueAdvice,
  };
}

function EvaluationFeedback({ evaluation }: { evaluation: Evaluation }) {
  const [page, setPage] = useState(0);
  const advice = evaluation.advice ?? [];
  return (
    <>
      <p className="udo-eval-desc" aria-live="polite">{advice[page] ?? evaluation.desc}</p>
      {advice.length > 1 && (
        <button className="udo-advice-next" type="button" onClick={() => setPage((page + 1) % advice.length)}>
          下一条建议 · {page + 1}/{advice.length}
        </button>
      )}
    </>
  );
}

function StepThumbnail({ step, full }: { step: DoStep; full?: boolean }) {
  const file = step.thumbnail;
  const src = `${import.meta.env.BASE_URL}blender-lessons/levels/practice/${file}`;
  return <img src={src} srcSet={full ? undefined : previewFor(src)} alt={step.thumbTag}
    onError={event => retryOriginal(event.currentTarget)} />;
}

const workCopy = {
  practice: { action: "检查这一步", read: "重新读取画面", saved: "成绩已保存", busy: "正在检查这一步…" },
  submission: { action: "收入画册", read: "读取当前画面", saved: "创作记录已保存", busy: "正在渲染并保存作品，请稍候…" },
};

type ImageBox = { url: string; left: number; top: number; width: number; height: number };

function measureImage(url: string, image: HTMLImageElement): ImageBox | undefined {
  const photo = image.getBoundingClientRect();
  const box = image.parentElement?.getBoundingClientRect();
  if (!box?.width || !box.height) return;
  return { url, left: (photo.left - box.left) / box.width, top: (photo.top - box.top) / box.height,
    width: photo.width / box.width, height: photo.height / box.height };
}

function markStyle(box: ImageBox, { at: [x, y], size }: ImageMark) {
  return { left: `${(box.left + x * box.width) * 100}%`, top: `${(box.top + y * box.height) * 100}%`,
    ...(size && { width: `${size[0] * box.width * 100}%`, height: `${size[1] * box.height * 100}%` }) };
}

type StepOperation = "open" | "retake" | "check";
type SceneState =
  | { ready: true; layerNames?: string[] | undefined; error?: never }
  | { ready: false; error: string; layerNames?: never };

const errorText = (cause: unknown, fallback: string) =>
  cause instanceof Error ? cause.message : fallback;
const attemptStep = (attempt: AttemptRef, step: DoStep) => ({
  attemptId: attempt.attemptId,
  lessonId: step.lessonId,
  stepId: step.stepId,
});

export function UnifiedDoWorkspace({ unit, practiceStep, onArchived, limit }: { limit: number; unit: Unit; practiceStep?: number | undefined; onArchived: () => void }) {
  const steps = useMemo(() => unifiedDoSteps(unit.id), [unit.id]);
  const lessons = useMemo(() => [...new Set(steps.map((step) => step.lessonId))], [steps]);
  const [backend] = useState(createLiveBackend);
  const attempts = useRef(new Map<string, AttemptRef>());
  const activeBlenderLesson = useRef<{ lessonId: string; windowId: string | null }>(undefined);
  const openingPromises = useRef(new Map<string, Promise<AttemptRef>>());
  const opening = useRef<Promise<unknown>>(Promise.resolve());
  const mounted = useRef(true);
  const resetMarker = useRef(readProgressResetMarker());
  const operationLesson = useRef<string>(undefined);
  const connection = useBlenderConnection();
  const nativeChanged = useRef(false);
  const [scene, setScene] = useState<SceneState & { step: string; windowId: string }>();
  const [helpOpen, setHelpOpen] = useState(false);
  const [helpKind, setHelpKind] = useState<"help" | "review">("help");
  const [helpMessage, setHelpMessage] = useState("");
  const [helpStatus, setHelpStatus] = useState<string>("");
  const [helpSending, setHelpSending] = useState(false);
  const [homework, setHomework] = useState<Record<string, HomeworkEntry[]>>({});
  const requested = practiceStep ?? readCurrent(unit.id, steps.length);
  const stepIndex = Math.min(requested, limit);
  useEffect(() => {
    if (requested > limit) window.location.replace(practiceHash(unit.id, limit));
  }, [requested, limit, unit.id]);
  const [creationAttempt, setCreationAttempt] = useState("");
  const [creationDraft, setCreationDraft] = useState<{ attemptId: string; value: CreationDraft }>();
  const [results, setResults] = useState<Record<string, CheckResult>>({});
  const [captures, setCaptures] = useState<Record<string, StepCapture>>({});
  const [draft, setDraft] = useState<{ frameId: string; marks: ImageMark[] }>();
  const [styleChoices, setStyleChoices] = useState<Record<string, string>>({});
  const [activeMarkSlot, setActiveMarkSlot] = useState<number | null>(null);
  const [busy, setBusy] = useState<StepOperation>();
  const [feedback, setFeedback] = useState<{ step: string; message: string; error?: boolean }>();
  const [failedImages, setFailedImages] = useState<Set<string>>(() => new Set());
  const [imageBox, setImageBox] = useState<ImageBox>();
  const [reloadTick, setReloadTick] = useState(0);
  const [zoom, setZoom] = useState<{ title: string; step?: DoStep; image?: string }>();
  const lightboxRef = useRef<HTMLDivElement>(null);
  const lightboxCloseRef = useRef<HTMLButtonElement>(null);
  const lightboxOpenerRef = useRef<HTMLElement | null>(null);

  function openZoom(next: { title: string; step?: DoStep; image?: string }, trigger: HTMLElement) {
    lightboxOpenerRef.current = trigger;
    setZoom(next);
  }

  const closeZoom = () => setZoom(undefined);
  const zoomStep = (step: DoStep, index: number, trigger: HTMLElement) =>
    openZoom({ title: `第 ${index + 1} 步 · ${step.title}`, step }, trigger);

  useEffect(() => {
    if (!zoom || !lightboxRef.current) return;
    const opener = lightboxOpenerRef.current;
    lightboxCloseRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeZoom();
        return;
      }
      if (event.key === "Tab" && lightboxCloseRef.current) {
        event.preventDefault();
        lightboxCloseRef.current.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      lightboxOpenerRef.current = null;
      if (opener && document.contains(opener)) opener.focus();
    };
  }, [zoom]);

  // readCurrent validates the saved index. Every published unit has practice cards.
  const baseStep = steps[stepIndex]!;
  const group = practiceStyleGroup(baseStep.lessonId);
  const latestEntry = homework[baseStep.lessonId]?.find(row => belongsToStep(row, baseStep));
  const selectedStyle = group?.options.find(option => option.id === styleChoices[baseStep.lessonId])
    ?? styleFromRecord(baseStep.lessonId, latestEntry?.intentId) ?? group?.options[0];
  const current = useMemo(() => styledStep(baseStep, selectedStyle), [baseStep, selectedStyle]);
  const currentStepKey = stepKey(current);
  const windowId = connection.windowId;
  const setStepScene = (state: SceneState) => {
    if (windowId) setScene({ step: currentStepKey, windowId, ...state });
  };
  const captureInput = (attempt: AttemptRef) => ({
    ...attemptStep(attempt, current),
    annotate: Boolean(current.annotate),
  });
  const rememberCapture = (capture: StepCapture) =>
    setCaptures((previous) => ({ ...previous, [currentStepKey]: capture }));
  const latest = useRef(current);
  latest.current = current;

  function isCurrentSession() {
    const place = placeFromHash(window.location.hash);
    return mounted.current && !hasPendingExternalReset() &&
      resetMarker.current === readProgressResetMarker() &&
      place?.unitId === unit.id && place.step === "practice";
  }

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (!isCurrentSession()) return;
    writePracticeRecord(currentKey(unit.id), stepIndex);
  }, [unit.id, stepIndex]);

  function bindAttempt(attempt: AttemptRef, windowId: string | null) {
    const { lessonId, attemptId } = attempt;
    activeBlenderLesson.current = { lessonId, windowId };
    if (lessonId === "creation-01" && isCurrentSession()) {
      if (attempts.current.get(lessonId)?.attemptId !== attemptId) {
        setCaptures({});
        setResults({});
        const pending = restoreDraft("");
        if (pending.theme || pending.notes) {
          writePracticeRecord("sketch.do.creation." + attemptId, pending);
          writePracticeRecord("sketch.do.creation.", null);
          setCreationDraft({ attemptId, value: pending });
        }
      }
      setCreationAttempt(attemptId);
    }
    attempts.current.set(lessonId, attempt);
    return attempt;
  }

  function ensureOpened(lessonId: string, manual = false): Promise<AttemptRef> {
    const inflight = openingPromises.current.get(lessonId);
    if (inflight) return inflight;
    const task = opening.current.catch(() => undefined).then(async () => {
        const status = await requestLocal<ConnectionStatus>(`/status?lessonId=${encodeURIComponent(lessonId)}`);
        if (!isCurrentSession() || (latest.current.lessonId !== lessonId && operationLesson.current !== lessonId)) {
          throw new Error("已切换步骤。");
        }
        if (!practiceWindow(status)) throw new Error(connectionHint);
        const extension = status.extension;
        const windowId = extension?.selection?.sessionId ?? extension?.target?.sessionId ?? null;
        const active = activeBlenderLesson.current;
        const switchInSharedScene = /^(composition|space)-/.test(lessonId) && active?.lessonId !== lessonId;
        if (status.attempt?.state === "connected" && !switchInSharedScene) {
          const attempt = attempts.current.get(lessonId) ?? {
            attemptId: status.attempt.attemptId,
            lessonId,
            layerNames: layerNames(status.attempt.initialSnapshot),
          };
          if (attempt.attemptId === status.attempt.attemptId) return bindAttempt(attempt, windowId);
        }
        if (!manual && active?.lessonId === lessonId && active.windowId === windowId) {
          if (extension?.target?.online === false || extension?.state === "offline") {
            throw new Error("选定的 Blender 窗口暂时离线。请回到该窗口，连接后再试。");
          }
          throw new Error("本步场景已关闭。");
        }
        return bindAttempt(await backend.open(lessonId), windowId);
      })
      .finally(() => openingPromises.current.delete(lessonId));
    openingPromises.current.set(lessonId, task);
    opening.current = task;
    return task;
  }

  useEffect(() => {
    setScene(undefined);
    nativeChanged.current = false;
    if (!windowId) return;
    let live = true;
    void ensureOpened(current.lessonId).then(
      async (attempt) => {
        if (!live || !isCurrentSession()) return;
        setStepScene({ ready: true, layerNames: attempt.layerNames });
        const capture = await backend.restoreCapture(captureInput(attempt)).catch(() => undefined);
        if (live && isCurrentSession() && capture) rememberCapture(capture);
      },
      (cause: unknown) => {
        if (live && isCurrentSession()) {
          setStepScene({
            ready: false,
            error: errorText(cause, "请回到 Blender 查看当前工程后再试。"),
          });
        }
      },
    );
    return () => { live = false; };
  }, [backend, currentStepKey, connection.windowId]);

  useEffect(() => {
    let active = true;
    void Promise.allSettled(
      lessons.map(async (lessonId) => [lessonId, await listHomework(lessonId, { strict: true })] as const),
    ).then((pairs) => {
      if (!active || !isCurrentSession()) return;
      setHomework((previous) => {
        const next = { ...previous };
        for (const pair of pairs) if (pair.status === "fulfilled") next[pair.value[0]] = pair.value[1];
        return next;
      });
    });
    return () => {
      active = false;
    };
  }, [lessons, reloadTick]);

  const reloadHomework = () => setReloadTick((tick) => tick + 1);
  const native = connection.status?.extension.nativeStep;
  const lastNative = useRef(native?.revision);
  useEffect(() => {
    if (!native || !windowId || native.revision === lastNative.current || busy) return;
    lastNative.current = native.revision;
    if (!scene || scene.windowId !== windowId || scene.step !== currentStepKey) return;
    const sameCard = native.lessonId === current.lessonId && native.stepId === current.stepId;
    if (native.choiceId && sameCard) {
      setStyleChoices({ ...styleChoices, [current.lessonId]: native.choiceId });
    } else if (lessons.includes(native.lessonId)) {
      reloadHomework();
      onArchived();
    }
    nativeChanged.current = !sameCard;
    if (!sameCard) {
      if (native.unit && native.index !== undefined) {
        activeBlenderLesson.current = { lessonId: native.lessonId, windowId };
        window.location.hash = practiceHash(native.unit, native.index);
      } else {
        setStepScene({ ready: false, error: "Blender 已换到其他步骤。要继续当前练习，请点「恢复本步」。" });
      }
      return;
    }
    setFeedback(undefined);
    setResults(previous => { const next = { ...previous }; delete next[currentStepKey]; return next; });
    setCaptures(previous => { const next = { ...previous }; delete next[currentStepKey]; return next; });
    if (!scene.ready) setStepScene({ ready: true });
  }, [native?.revision, windowId, busy]);
  useRenderWatch(
    Object.values(homework).flat().some((entry) => imageStateOf(entry) === "rendering"),
    reloadHomework,
  );

  const currentMarkSpecs = current.annotateLabels ?? [];
  const creating = unit.id === "creation";
  const practiceEntries = creating
    ? homework["creation-01"]?.filter((item) => item.attemptId === creationAttempt)
    : homework[current.lessonId];
  function matchesStyle(row: HomeworkEntry) {
    if (!selectedStyle) return true;
    const style = row.intentId === undefined ? group?.options[0] : styleFromRecord(row.lessonId, row.intentId);
    return style?.id === selectedStyle.id;
  }
  const entry = practiceEntries?.find(row => belongsToStep(row, current) && matchesStyle(row));
  const guideStyle = selectedStyle?.label;
  const guide = useMemo(() => guideForStep(unit, current, stepIndex, steps.length, guideStyle),
    [unit, current, stepIndex, steps.length, guideStyle]);
  const latestGuide = useRef(guide);
  latestGuide.current = guide;
  useEffect(() => {
    if (!connection.windowId || nativeChanged.current) return;
    let live = true;
    void publishActiveGuide(guide, () => live && isCurrentSession()).catch(() => undefined);
    return () => { live = false; };
  }, [guide, connection.windowId]);
  const [album, setAlbum] = useState<"sign" | "saved">();
  const lastWork = practiceEntries?.find(item => item.creation)?.creation;
  const sheet = useMemo(() => creationDraft?.attemptId === creationAttempt ? creationDraft.value
    : restoreDraft(creationAttempt, lastWork?.theme, lastWork?.title, lastWork?.reflection), [creationDraft, creationAttempt, lastWork]);

  function editSheet(value: CreationDraft) {
    setCreationDraft({ attemptId: creationAttempt, value });
    writePracticeRecord(`sketch.do.creation.${creationAttempt}`, value);
  }

  function stepPassed(step: DoStep) {
    return latestStepPassed(homework[step.lessonId] ?? [], step.lessonId, step.stepId);
  }
  const exactEntries = practiceEntries?.filter(item => belongsToStep(item, current)) ?? [];
  const recentCheck = results[currentStepKey];
  const lastCheckResult = recentCheck && matchesStyle(recentCheck.homework) ? recentCheck : undefined;
  const checkedHomework = lastCheckResult?.homework ?? entry;
  const capture = captures[currentStepKey];
  const liveCapture = capture?.image.url && capture.commandId !== lastCheckResult?.homeworkId &&
    !exactEntries.some((item) => item.commandId === capture.commandId) ? capture : undefined;
  const latestGradeAt = lastCheckResult?.checkedAt ?? entry?.savedAt;
  const checkedPhotos: AnswerPhoto[] = [
    { url: entry && isGraduationWork(entry) ? entry.creation?.renderUrl : undefined, finalRender: true },
    { url: lastCheckResult?.image.url, annotation: lastCheckResult?.annotation },
    ...exactEntries.filter(matchesStyle).map(item => ({ url: realPhoto(item), annotation: item.annotation })),
  ];
  const freshPhoto = { url: liveCapture?.image.url, capture: liveCapture };
  if (!liveCapture?.capturedAt || !latestGradeAt || liveCapture.capturedAt > latestGradeAt) checkedPhotos.unshift(freshPhoto);
  else checkedPhotos.push(freshPhoto);
  const currentPhoto = checkedPhotos.find(photo => photo.url && !failedImages.has(photo.url));
  const shotUrl = currentPhoto?.url;
  const displayedBox = shotUrl && imageBox?.url === shotUrl ? imageBox : undefined;
  const frameForMarks = current.annotate && currentPhoto?.capture?.annotationMissing?.length === 0
    ? currentPhoto.capture.frameId
    : undefined;
  const renderedMarks = currentPhoto?.annotation?.marks ?? [];
  const marks = frameForMarks && draft?.frameId === frameForMarks ? draft.marks : [];

  useEffect(() => {
    setDraft(frameForMarks ? { frameId: frameForMarks, marks: readMarks(unit.id, current, frameForMarks) } : undefined);
    if (frameForMarks) setActiveMarkSlot(null);
  }, [unit.id, currentStepKey, frameForMarks]);

  const completed = steps.filter(stepPassed).length;
  const stepEffective = useMemo(
    () => resolveEffectiveStepGrade(exactEntries.filter(matchesStyle)),
    [exactEntries, selectedStyle],
  );
  const evaluation: Evaluation = creating
    ? { ok: true, score100: null, bandText: "", title: "", desc: "" }
    : evalCopy(current, stepIndex, entry, lastCheckResult, stepEffective);
  const showFeedback = Boolean(group && latestEntry) || evaluation.score100 !== null || evaluation.source === "ungraded" || Boolean(evaluation.desc || evaluation.advice?.length);
  const placedLabels = new Set(marks.map((item) => item.label));
  const nextUnplacedIndex = currentMarkSpecs.findIndex(spec => !placedLabels.has(spec.label));
  const targetMarkIndex = activeMarkSlot !== null && currentMarkSpecs[activeMarkSlot] ? activeMarkSlot : nextUnplacedIndex;
  const targetMarkSpec = currentMarkSpecs[targetMarkIndex];
  const marksDistinct = marksSpreadValid(marks);
  const canMark = Boolean(!busy && frameForMarks && displayedBox);
  const annotateReady = !current.annotate || (canMark && nextUnplacedIndex < 0 && marksDistinct);

  async function focusBlender() {
    try {
      const viewport = await requestLocal<ViewportFocus>("/viewport", { mode: "detached", focus: true });
      if (viewport.desktopReady && viewport.desktop?.foreground) return;
    } catch {
      // Focusing a window can fail even when the exercise is ready.
    }
    if (isCurrentSession() && stepKey(latest.current) === currentStepKey)
      setFeedback({ step: currentStepKey, message: "请从任务栏切到 Blender 窗口。" });
  }

  async function runStepOperation(mode: StepOperation, signing = false) {
    if (!windowId || operationLesson.current !== undefined || !isCurrentSession()) return;
    const sameStep = () => isCurrentSession() && stepKey(latest.current) === currentStepKey;
    const setStatus = (message: string, error = false) => {
      if (sameStep()) setFeedback({ step: currentStepKey, message, error });
    };
    operationLesson.current = current.lessonId;
    setBusy(mode);
    setFeedback(undefined);
    if (mode === "open") setScene(undefined);
    try {
      const attempt = await ensureOpened(current.lessonId, mode === "open");
      if (!isCurrentSession()) return;
      if (mode === "open") {
        nativeChanged.current = false;
        setStepScene({ ready: true, layerNames: attempt.layerNames });
        await publishActiveGuide(guide, () => isCurrentSession() && latestGuide.current === guide)
          .catch(() => undefined);
        if (!isCurrentSession()) return;
        await focusBlender();
        return;
      }
      if (mode === "retake") {
        const next = await backend.retake(captureInput(attempt));
        if (!isCurrentSession()) return;
        if (!next?.image.url) {
          setStatus("这次没取到画面。请打开选定的 Blender 窗口，确保三维视图可见后再试。", true);
          return;
        }
        rememberCapture(next);
        if (signing) setAlbum("sign");
        return;
      }
      if (current.annotate && (!annotateReady || !frameForMarks || liveCapture?.attemptId !== attempt.attemptId)) {
        setStatus("请重新读取本步画面，并在新图上重新标记。", true);
        return;
      }
      let creation;
      if (creating) {
        if (creationAttempt !== attempt.attemptId) {
          setStatus("已连接作品，请核对题目后再入册。");
          return;
        }
        creation = creationSubmission(sheet);
      }
      const intentId = selectedStyle?.intent;
      const next = await backend.check({
        ...attemptStep(attempt, current),
        ...(creation ? { creation } : {}),
        ...(intentId ? { intentId } : {}),
        ...(frameForMarks && liveCapture
          ? { annotation: { commandId: liveCapture.commandId, frameId: frameForMarks, marks } }
          : {}),
      });
      if (!isCurrentSession()) return;
      if (creating) setAlbum("saved");
      setResults((previous) => ({ ...previous, [currentStepKey]: next }));
      // Preserve the exact receipt even if the background list request is delayed or offline.
      setHomework(previous => ({
        ...previous,
        [current.lessonId]: [next.homework, ...(previous[current.lessonId] ?? []).filter(
          item => item.homeworkId !== next.homeworkId,
        )],
      }));
      onArchived();
      reloadHomework();
      const summary = gradeSummaryOf(next.homework);
      const terms = next.homework.terms?.map((term) => {
        const label = criterionLabel(current.lessonId, term.id);
        return {
          id: term.id,
          ...(label ? { label } : {}),
          hit: term.hit,
          ...(term.advice ? { advice: term.advice } : {}),
        };
      });
      void syncSubmissionToClassroom({
        homeworkId: next.homeworkId,
        unitId: unit.id,
        unitTitle: unit.title,
        lessonId: current.lessonId,
        stepId: current.stepId,
        stepTitle: current.title,
        score100: summary?.score100 ?? null,
        gradeStatus: !summary || summary.score100 === null ? "ungraded" : "graded",
        ungradedReason: summary?.ungradedReason ?? null,
        ...(terms ? { terms } : {}),
      });
    } catch (cause) {
      const message = errorText(cause, "请确认 Blender 已连接，再试一次。");
      if (mode === "open" && sameStep()) setStepScene({ ready: false, error: message });
      setStatus(message, true);
    } finally {
      operationLesson.current = undefined;
      if (isCurrentSession()) setBusy(undefined);
    }
  }

  function placeMark(event: MouseEvent<HTMLButtonElement>) {
    if (!canMark || busy || !targetMarkSpec || !frameForMarks || !isCurrentSession()) return;
    const box = event.currentTarget.querySelector("img")?.getBoundingClientRect();
    if (!box || event.clientX < box.left || event.clientX > box.right ||
        event.clientY < box.top || event.clientY > box.bottom) return;
    const at: [number, number] = [
      (event.clientX - box.left) / box.width,
      (event.clientY - box.top) / box.height,
    ];
    const { label, kind } = targetMarkSpec;
    const placed: ImageMark = kind === "rect" ? {
      label, kind, at: [Math.max(0, Math.min(0.84, at[0] - 0.08)), Math.max(0, Math.min(0.9, at[1] - 0.05))],
      size: [0.16, 0.1],
    } : { label, kind, at };
    updateMarks([...marks.filter((item) => item.label !== targetMarkSpec.label), placed]);
  }

  function updateMarks(next: ImageMark[]) {
    if (!frameForMarks || !isCurrentSession()) return;
    setDraft({ frameId: frameForMarks, marks: next });
    setActiveMarkSlot(null);
    writePracticeRecord(marksKey(unit.id, current), { frameId: frameForMarks, marks: next });
    setFeedback(undefined);
  }

  const status = feedback?.step === currentStepKey ? feedback : undefined;
  const hasGrade = Boolean(lastCheckResult?.score || entry);
  const savedMarks = current.annotate && evaluation.ok && !currentPhoto?.capture && hasGrade;
  const comparingLights = current.lessonId === "light-04-kinds";
  const hardShadow = comparingLights && checkedHomework?.passed && checkedHomework.pointShadowCommandId &&
    !currentPhoto?.capture && shotUrl === realPhoto(checkedHomework)
      ? realPhoto(exactEntries.find(row => row.attemptId === checkedHomework.attemptId &&
          row.commandId === checkedHomework.pointShadowCommandId)) : undefined;
  const previousPhoto = !comparingLights && (unit.id === "light" || unit.id === "space" || unit.id === "material") &&
    !current.annotate && checkedHomework && !currentPhoto?.capture && shotUrl === realPhoto(checkedHomework)
      ? exactEntries.find(row => row.attemptId === checkedHomework.attemptId &&
          row.homeworkId !== checkedHomework.homeworkId && row.savedAt <= checkedHomework.savedAt &&
          matchesStyle(row) && realPhoto(row) && realPhoto(row) !== shotUrl)
      : undefined;
  const [reviewId, setReviewId] = useState<string>();
  useEffect(() => setReviewId(undefined), [currentStepKey, shotUrl]);
  const reviewing = previousPhoto && !!reviewId && reviewId === checkedHomework?.homeworkId;
  const previewUrl = reviewing && previousPhoto ? realPhoto(previousPhoto) : undefined;
  const savedImage = lastCheckResult?.image.url ?? realPhoto(entry);
  const photoFailed = Boolean(capture?.image.url && failedImages.has(capture.image.url)) ||
    Boolean(savedImage && failedImages.has(savedImage));
  const selectedScene = scene?.step === currentStepKey && scene.windowId === windowId ? scene : undefined;
  const liveAttempt = attempts.current.get(current.lessonId);
  const roster = selectedScene?.ready && lastCheckResult && lastCheckResult.homework.attemptId === liveAttempt?.attemptId
    ? lastCheckResult.layerNames ?? selectedScene.layerNames
    : selectedScene?.layerNames;
  const preparing = Boolean(windowId && !selectedScene);
  const disabled = Boolean(busy);
  const sceneMessage = connection.state === "checking" ? "正在连接…"
    : !connection.windowId ? "等待连接"
    : preparing || (busy === "open" && !selectedScene?.ready) ? "正在准备本步场景…"
    : selectedScene?.ready ? "场景已就绪" : "场景暂未打开";
  const copy = workCopy[creating ? "submission" : "practice"];
  const recordPoint = comparingLights && (!checkedHomework?.pointShadowCommandId ||
    (liveAttempt && liveAttempt.attemptId !== checkedHomework.attemptId));
  const actionLabel = recordPoint ? "记录点光" : copy.action;
  const readLabel = copy.read;
  const savedLabel = checkedHomework?.pointShadowCommandId && checkedHomework.pointShadowCommandId === checkedHomework.commandId
    ? "点光已记录" : copy.saved;
  const savedPrefix = hasGrade ? savedLabel + "。" : "";
  const canSubmit = !disabled && selectedScene?.ready;
  function pictureStatus() {
    if (hardShadow && !failedImages.has(hardShadow) && !photoFailed) return "比较两张图中投影远端的边缘。点击图片可放大。";
    if (photoFailed && (!liveCapture?.image.url || shotUrl !== liveCapture.image.url)) {
      return `${savedPrefix}本次画面打不开，请点「${readLabel}」。`;
    }
    if (creating && entry && !isGraduationWork(entry)) return "作品文件不完整，请重新入册。";
    if (currentPhoto?.finalRender) return "结业成图和创作文件已保存，可到我的画册下载。";
    if (liveCapture && shotUrl === liveCapture.image.url) {
      if (!displayedBox) return "正在打开刚拍的画面…";
      return current.annotate ? "" : "已读取当前画面。";
    }
    if (reviewing) return "上次检查的画面";
    if (hasGrade) {
      if (savedImage && displayedBox && shotUrl === savedImage) return savedLabel + "。";
      return savedLabel + (savedImage && shotUrl === savedImage ? "，正在打开画面…" : "。这次没取到画面，可以重新拍。");
    }
    if (selectedStyle && latestEntry && !matchesStyle(latestEntry)) {
      return `已换为「${selectedStyle.label}」。跟随 Blender 小窗调整后再检查。`;
    }
    if (!windowId) return connection.state === "checking" ? "" : connectionHint;
    if (creating) return "";
    if (selectedScene?.ready && connection.status?.extension.nativePractice)
      return current.annotate ? "也可在 Blender 顶栏点「开始标注」。" : "可直接在 Blender 顶栏检查和换步。";
    return selectedScene?.ready ? `在 Blender 完成操作后，点「${actionLabel}」。` : "";
  }
  const busyMessage = { open: undefined, retake: "正在读取 Blender 画面…", check: recordPoint ? "正在记录点光…" : copy.busy };
  const statusMessage = busy === "open" && preparing ? "" :
    selectedScene?.error ?? (busy && busyMessage[busy]) ?? status?.message ?? pictureStatus();
  function markPrompt() {
    if (busy) return "";
    if (!canMark) {
      if (liveCapture?.annotationMissing?.length && displayedBox && shotUrl === liveCapture.image.url) {
        return `这张图里看不清「${liveCapture.annotationMissing.join("、")}」。请调好三维视角后重拍。`;
      }
      return shotUrl && displayedBox ? "重新读取画面后可再次标记。" : "";
    }
    if (!marksDistinct) return "有标点叠在同一个位置了：请点击下方标签，分别点在画面中对应的不同区域";
    return targetMarkSpec
      ? "在图中点出「" + targetMarkSpec.label + "」"
      : "标记完成，点标签可修改。";
  }

  if (creating && album) return <AlbumSpread draft={sheet} disabled={disabled} onEdit={editSheet}
    saved={album === "saved"} image={album === "saved" ? lastCheckResult?.homework.creation?.renderUrl : capture?.image.url}
    message={busy ? copy.busy : status?.message ?? ""} onBack={() => setAlbum(undefined)} onSave={() => void runStepOperation("check")} />;

  const sceneControl = windowId && <div className="udo-scene">
    <span role="status">{sceneMessage}</span>
    {selectedScene?.ready ? (
      <button type="button" className="udo-link" disabled={disabled}
        onClick={() => void focusBlender()}>切到 Blender</button>
    ) : selectedScene?.error && (
      <button type="button" className="udo-link" disabled={disabled}
        onClick={() => void runStepOperation("open")}>
        {nativeChanged.current ? "恢复本步" : "重试打开"}
      </button>
    )}
  </div>;

  return (
    <section className="udo-root" data-unit={unit.id} data-count={steps.length} data-marks={steps.some(s => s.annotate) || undefined} aria-label={creating ? "自由创作台" : unit.title + " 分步实练"}>
      {creating ? <CreationSheet draft={sheet} disabled={disabled} onEdit={editSheet} /> : <aside className="udo-left">
        <header className="udo-task-head">
          <p className="udo-eyebrow">第 {stepIndex + 1} 步</p>
          <h1 className="udo-title">{current.title}</h1>
          <p className="udo-goal">{current.brief}</p>
        </header>

        <section className="udo-steps" aria-label="分步操作与参考示范小图">
          {steps.map((base, index) => {
            const active = index === stepIndex;
            const step = active ? current : base;
            const doneHere = stepPassed(step);
            return (
              <div
                key={stepKey(step)}
                className={`udo-step-card${active ? " is-active" : ""}${doneHere ? " is-done" : ""}`}>
                <button type="button" className="udo-step-copy"
                  aria-current={active ? "step" : undefined}
                  disabled={disabled || index > limit}
                  onClick={() => { window.location.hash = practiceHash(unit.id, index); }}>
                  <span className="udo-step-meta">
                    <span className="udo-step-num">{doneHere ? "✓" : index + 1}</span>
                    <span className="udo-step-name">第 {index + 1} 步 · {step.title}</span>
                  </span>
                </button>
                <button type="button" className="udo-step-thumb"
                  title={step.thumbTag}
                  aria-label={`放大第 ${index + 1} 步参考示范图`}
                  onClick={(event) => zoomStep(step, index, event.currentTarget)}>
                  <StepThumbnail step={step} />
                </button>
              </div>
            );
          })}
        </section>

        <section className="udo-progress" aria-label="进度与评价">
          <div className="udo-progress-row" aria-live="polite">
            <strong>已完成 {completed} / {steps.length} 步</strong>
          </div>
          {showFeedback && (
            <div className="udo-eval">
              <p className="udo-eval-title">{evaluation.title}</p>
              {evaluation.teacherComment && (
                <p className="udo-eval-desc" style={{ color: "#276749", fontWeight: 600 }}>
                  教师指导：{evaluation.teacherComment}
                </p>
              )}
              <EvaluationFeedback
                key={`${current.lessonId}/${current.stepId}/${lastCheckResult?.homeworkId ?? entry?.homeworkId ?? ""}`}
                evaluation={evaluation} />
            </div>
          )}
          <div style={{ marginTop: 8, display: "flex", gap: 6, flexWrap: "wrap" }}>
            <button
              type="button"
              className="udo-link"
              onClick={() => {
                setHelpKind(evaluation.score100 === null ? "review" : "help");
                setHelpStatus("");
                setHelpOpen((v) => !v);
              }}
            >
              {helpOpen ? "收起求助" : "求助 / 请教师复核"}
            </button>
          </div>
          {helpOpen && (
            <div style={{ marginTop: 8, padding: 10, borderRadius: 6, background: "#f8f5ef", border: "1px solid rgba(34,31,28,0.12)", fontSize: 12 }}>
              <div style={{ display: "flex", gap: 8, marginBottom: 6 }}>
                <label><input type="radio" name="help-kind" checked={helpKind === "help"} onChange={() => setHelpKind("help")} /> 遇到困难求助</label>
                <label><input type="radio" name="help-kind" checked={helpKind === "review"} onChange={() => setHelpKind("review")} /> 请教师复核做法</label>
              </div>
              <textarea
                aria-label="求助或复核说明"
                placeholder="简述你遇到的问题，或说明你采用的替代操作方法…"
                value={helpMessage}
                onChange={(e) => setHelpMessage(e.target.value)}
                style={{ width: "100%", minHeight: 56, padding: 6, fontSize: 12, borderRadius: 4, border: "1px solid rgba(34,31,28,0.18)" }}
              />
              <p style={{ margin: "4px 0 6px", fontSize: 11, color: "#6c655c" }}>{SNAPSHOT_SCOPE_NOTICE}</p>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <button
                  type="button"
                  className="udo-secondary"
                  disabled={helpSending || !helpMessage.trim()}
                  onClick={async () => {
                    setHelpSending(true);
                    const res = await sendHelpRequestToClassroom({
                      unitId: unit.id,
                      unitTitle: `${String(unit.index + 1).padStart(2, "0")} ${unit.title}`,
                      lessonId: current.lessonId,
                      stepId: current.stepId,
                      stepTitle: current.title,
                      homeworkId: lastCheckResult?.homeworkId ?? entry?.homeworkId ?? null,
                      kind: helpKind,
                      message: helpMessage.trim(),
                      systemScore100: evaluation.score100,
                      gradeStatus: evaluation.score100 === null ? "ungraded" : "graded",
                      ungradedReason: evaluation.source === "ungraded" ? evaluation.desc : null,
                      snapshotDataUrl: null,
                    });
                    setHelpSending(false);
                    if (res.ok) {
                      setHelpMessage("");
                      setHelpStatus("已发给老师，你可以继续下一步；老师回复后顶部「教师反馈」会提醒。");
                    } else {
                      setHelpStatus(res.error ?? "发送失败");
                    }
                  }}
                >
                  {helpSending ? "发送中…" : "发送给老师"}
                </button>
                {helpStatus && <span role="status" style={{ color: "#2c5282" }}>{helpStatus}</span>}
              </div>
            </div>
          )}
        </section>
      </aside>}

      <section className="udo-right">
        {!creating && <div className="udo-guide">
          <div className="udo-guide-heading">
            <p className="udo-guide-eyebrow">{current.annotate ? "画面标注" : "Blender 指令"}</p>
            {(current.annotate || group) && current.demoCaption && (
              <p className="udo-demo-caption">
                <span>{current.demoCaption}</span>
              </p>
            )}
            {sceneControl}
          </div>
          <PracticeGuide step={current} />
        </div>}

        <figure className="udo-answer">
          <div className="udo-answer-head">
            <strong>{currentPhoto?.finalRender ? "我的结业成图" :
              reviewing ? "上次画面" : "我的画面"}</strong>
            {creating && sceneControl}
            {previousPhoto && (
              <button type="button" className="udo-demo-zoom-btn" aria-pressed={Boolean(reviewing)}
                onClick={() => setReviewId(reviewing ? undefined : checkedHomework?.homeworkId)}>
                {reviewing ? "回到本次" : "对比上次"}
              </button>
            )}
            {unit.id === "space" && roster?.length ? (
              <span className="udo-layer-names" title={roster.join(" · ")}>大纲：{roster.join(" · ")}</span>
            ) : null}
            {group && selectedStyle && (
              <label className="udo-style-choice">{group.prompt}
                <select value={selectedStyle.id} disabled={disabled} onChange={event => {
                  setStyleChoices({ ...styleChoices, [current.lessonId]: event.target.value });
                  setFeedback(undefined);
                  setCaptures(previous => {
                    const next = { ...previous };
                    delete next[currentStepKey];
                    return next;
                  });
                }}>
                  {group.options.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
                </select>
              </label>
            )}
          </div>
          <div className={`udo-answer-slot${shotUrl ? " is-filled" : ""}`}>
            {shotUrl && hardShadow && !failedImages.has(hardShadow) ? (
              <div className="udo-shadow-pair">
                {([["点光 · 硬影", hardShadow], ["面光 · 软影", shotUrl]] as const).map(([title, image]) => (
                  <button type="button" key={title} onClick={event => openZoom({ title, image }, event.currentTarget)}>
                    <LocalImage src={image} alt={title} onFailed={() => setFailedImages(previous => new Set([...previous, image]))} />
                    <span>{title}</span>
                  </button>
                ))}
              </div>
            ) : shotUrl ? (
              <button
                type="button"
                className={`udo-answer-image${canMark ? " is-annotating" : ""}`}
                onClick={(event) => {
                  if (canMark) return placeMark(event);
                  if (previewUrl) return openZoom({ title: "上次画面", image: previewUrl }, event.currentTarget);
                  if (displayedBox) openZoom({ title: currentPhoto?.finalRender ? "放大结业成图" : "放大练习画面", image: shotUrl }, event.currentTarget);
                }}
                aria-label={canMark ? "在画面上点出标记" : "放大练习画面"}>
                <LocalImage
                  src={previewUrl ?? shotUrl}
                  alt={reviewing ? "上次画面" : `第 ${stepIndex + 1} 步练习画面`}
                  onFailed={() => {
                    if (previewUrl) { setReviewId(undefined); setFeedback({step: currentStepKey, message: "上次画面暂时打不开。", error: true}); }
                    else setFailedImages((previous) => new Set([...previous, shotUrl]));
                  }}
                  onLoaded={image => {
                    const box = measureImage(previewUrl ?? shotUrl, image);
                    if (box) setImageBox(box);
                  }} />
                {displayedBox && (canMark ? marks : renderedMarks).map((mark, index) => (
                  <span key={`${mark.label}-${index}`} className="udo-mark" data-kind={mark.kind}
                    style={markStyle(displayedBox, mark)}>{index + 1} {mark.label}</span>
                ))}
                {!canMark && (displayedBox || reviewing) && <span className="udo-answer-zoom">点图放大</span>}
              </button>
            ) : busy === "retake" ? <span role="status">正在读取画面</span> : null}
          </div>
          {current.annotate && !savedMarks && shotUrl && !busy && displayedBox && (
            <div className="udo-marks-bar">
              <span className="udo-marks-prompt">{markPrompt()}</span>
              <div className="udo-marks">
                {currentMarkSpecs.map((spec, idx) => {
                  const placed = placedLabels.has(spec.label);
                  const active = idx === targetMarkIndex && canMark;
                  return (
                    <button type="button" key={spec.label}
                      className={`udo-mark-chip${active ? " is-active" : ""}`}
                      data-placed={placed || undefined}
                      disabled={!canMark || disabled}
                      onClick={() => setActiveMarkSlot(idx)}
                      title={`点击后可在画面上重新标出「${spec.label}」`}>
                      {placed ? `✓ ${spec.label}` : `${idx + 1}. ${spec.label}`}
                    </button>
                  );
                })}
              </div>
              {([["撤销上一点", marks.slice(0, -1)], ["清空重标", []]] as const).map(([label, next]) => (
                <button key={label} type="button" className="udo-link"
                  onClick={() => updateMarks([...next])} disabled={!marks.length || disabled}>
                  {label}
                </button>
              ))}
            </div>
          )}
        </figure>

        {creating && <PracticeGuide step={current} />}
        <div className="udo-actions">
          <div className="udo-status" role="status" data-error={Boolean(selectedScene?.error || status?.error || photoFailed) || undefined}>
            {statusMessage}
          </div>
          <div className="udo-action-buttons">
            {savedMarks ? <>
              <button className="udo-secondary" type="button" disabled={!canSubmit}
                onClick={() => void runStepOperation("retake")}>重新标记</button>
              {steps[stepIndex + 1] && <button className="udo-primary" type="button" disabled={disabled}
                onClick={() => { window.location.hash = practiceHash(unit.id, stepIndex + 1); }}>进入下一步</button>}
            </> : <>
              {([
                { mode: "retake", className: "udo-secondary", label: readLabel, enabled: true },
                { mode: "check", className: "udo-primary", label: actionLabel, enabled: annotateReady },
              ] as const).map(({ mode, className, label, enabled }) => (
                <button key={mode} type="button" className={className}
                  disabled={!canSubmit || !enabled}
                  onClick={() => {
                    if (!creating || mode !== "check") return void runStepOperation(mode);
                    if (!sheet.theme.trim()) return document.getElementById("work-theme")?.focus();
                    void runStepOperation("retake", true);
                  }}>
                  {label}
                </button>
              ))}
              {steps[stepIndex + 1] && (
                <button className="udo-secondary" type="button" disabled={disabled}
                  onClick={() => { window.location.hash = practiceHash(unit.id, stepIndex + 1); }}>
                  进入下一步
                </button>
              )}
            </>}
          </div>
        </div>
      </section>

      {zoom && (
        <div className="udo-lightbox" role="dialog"
          aria-modal="true"
          aria-label={zoom.title}
          ref={lightboxRef}
          onClick={closeZoom}>
          <div className="udo-lightbox-card" onClick={(event) => event.stopPropagation()}>
            <div className="udo-lightbox-head">
              <strong>{zoom.title}{zoom.step?.demoCaption && ` · ${zoom.step.demoCaption}`}</strong>
              <button type="button" className="udo-secondary"
                ref={lightboxCloseRef}
                onClick={closeZoom}>
                收起
              </button>
            </div>
            {(zoom.image || zoom.step) && (
              <div className={zoom.image ? "udo-lightbox-image" : "udo-lightbox-diagram"}>
                {zoom.image ? <LocalImage src={zoom.image} alt={zoom.title} />
                  : zoom.step && <StepThumbnail full step={zoom.step} />}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
