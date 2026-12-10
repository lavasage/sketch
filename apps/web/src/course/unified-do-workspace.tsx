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
import { CreationSheet, creationSubmission, restoreDraft, type CreationDraft } from "./creation-sheet";
import { LocalImage } from "./local-image";
import { evidenceFromHomework, previousCheck } from "./knowledge";
import { findKnowledgePoint } from "./knowledge-tree";
import { KnowledgeReceipt } from "./knowledge-receipt";
import { placeFromHash, practiceHash, rememberReconnect } from "./resume-page";
import { practiceStyleGroup, styleFromRecord, styledStep } from "./practice-styles";
import { unifiedDoSteps, type DoStep } from "./unified-do-steps";
import { guideForStep, publishActiveGuide } from "./active-guide";

const DEFAULT_MARKS: ReadonlyArray<Pick<ImageMark, "label" | "kind">> = [
  { label: "亮面", kind: "point" },
  { label: "灰面", kind: "point" },
  { label: "暗面", kind: "point" },
  { label: "投影", kind: "rect" },
];

/** 标注点之间最小间距（按画幅归一化坐标计），防止把全部标点叠在同一个小区域里蒙混过关。 */
const MIN_MARK_GAP = 0.03;

function marksSpreadValid(marks: readonly ImageMark[]): boolean {
  const centers = marks.map(({ kind, at: [x, y], size }) =>
    kind === "rect" && size ? [x + size[0] / 2, y + size[1] / 2] as const : [x, y] as const);
  return centers.every(([x, y], index) => centers.slice(index + 1)
    .every(([bx, by]) => !(Math.hypot(x - bx, y - by) < MIN_MARK_GAP)));
}

const currentKey = (unitId: string) => `sketch.do.current.${unitId}`;
const doneKey = (unitId: string) => `sketch.do.done.${unitId}`;
const marksKey = (unitId: string, step: DoStep) =>
  `sketch.do.marks.${unitId}.${step.lessonId}.${step.stepId}`;
const stepKey = (step: DoStep) => `${step.lessonId}:${step.stepId}`;

type AnswerPhoto = {
  url?: string | undefined;
  capture?: StepCapture | undefined;
  annotation?: CheckResult["annotation"];
  legacy?: boolean;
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

function readDone(unitId: string): Set<string> {
  const parsed = readLocal<unknown>(doneKey(unitId), JSON.parse);
  return new Set(Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : []);
}

function readMarks(unitId: string, step: DoStep, frameId: string): ImageMark[] {
  if (!frameId) return [];
  const parsed = readLocal<{ frameId?: unknown; marks?: unknown }>(marksKey(unitId, step), JSON.parse);
  return parsed?.frameId === frameId && Array.isArray(parsed.marks) ? parsed.marks as ImageMark[] : [];
}

function belongsToStep(entry: HomeworkEntry, step: DoStep) {
  return entry.stepId === step.stepId || (!entry.stepId && Boolean(practiceStyleGroup(step.lessonId)));
}

const realPhoto = (entry: HomeworkEntry | undefined) => originalShotOf(entry).url;

type Evaluation = { ok: boolean; title: string; desc: string; advice?: string[] };

function evalCopy(step: DoStep, index: number, entry: HomeworkEntry | undefined, result: CheckResult | undefined): Evaluation {
  const submitting = step.lessonId === "creation-01" && step.stepId === "submit";
  if (submitting && entry?.passed && (!result || result.homeworkId === entry.homeworkId) && !isGraduationWork(entry)) {
    return { ok: false, title: "作品文件待补交", desc: "成绩仍在，成图或创作文件已找不到。请从这份静物重新渲染并提交。" };
  }
  const prefix = `第 ${index + 1} 步`;
  if (result?.score?.passed ?? entry?.passed) {
    return { ok: true, title: `${prefix}已到位 · ${step.title}`,
      desc: submitting ? "成图和创作文件已收入我的画册。" : "可以接着做下一步。" };
  }
  if (!result?.score && !entry) return { ok: false, title: `${prefix}待完成 · ${step.title}`, desc: step.brief };
  const failed = (result?.score?.terms ?? entry?.terms ?? []).filter(term => term.hit < 1);
  const advice = failed.map(term => {
    const tip = "advice" in term && typeof term.advice === "string" ? term.advice.trim() : "";
    const label = "label" in term && typeof term.label === "string" ? term.label.trim() : criterionLabel(step.lessonId, term.id) ?? "";
    if (tip && label && !tip.includes(label)) return `「${label}」还有待调整。${tip}`;
    return tip || (label ? `「${label}」还没达标` : "");
  });
  return { ok: false, title: `${prefix} · ${failed.length ? `${failed.length} 项待调整` : "请再核对本步"}`,
    desc: result?.recognition?.message ?? "请按上方指引核对本步，再检查一次。", advice: [...new Set(advice.filter(Boolean))] };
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

type OverlapIntent = "apart" | "overlap";
function StepThumbnail({ step, overlapIntent }: { step: DoStep; overlapIntent: OverlapIntent }) {
  const file = overlapIntent === "apart" && step.apartThumbnail ? step.apartThumbnail : step.thumbnail;
  return <img src={`${import.meta.env.BASE_URL}blender-lessons/levels/practice/${file}`} alt={step.thumbTag} />;
}

const workCopy = {
  practice: { action: "检查这一步", read: "重新读取画面", saved: "成绩已保存", busy: "正在检查这一步…",
    empty: "在 Blender 操作后，点「检查这一步」提交，或点「重新读取画面」先查看。" },
  creation: { action: "完成这一步（打勾）", read: "读取当前画面", saved: "创作记录已保存", busy: "正在记录这一步…",
    empty: "点「读取当前画面」拍下创作过程。满意后点击打勾。" },
  submission: { action: "提交结业作品", read: "读取当前画面", saved: "创作记录已保存", busy: "正在渲染并保存作品，请稍候…",
    empty: "勾选自评并写一句创作说明，再点「提交结业作品」。成图会出现在这里。" },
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

export function UnifiedDoWorkspace({ unit, practiceStep, onArchived }: { unit: Unit; practiceStep?: number | undefined; onArchived: () => void }) {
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
  const stepIndex = practiceStep ?? readCurrent(unit.id, steps.length);
  const connection = useBlenderConnection();
  const [scene, setScene] = useState<SceneState & { step: string; windowId: string }>();
  const [done, setDone] = useState<Set<string>>(() => readDone(unit.id));
  const [homework, setHomework] = useState<Record<string, HomeworkEntry[]>>({});
  const [creationAttempt, setCreationAttempt] = useState("");
  const [creationDraft, setCreationDraft] = useState<{ attemptId: string; value: CreationDraft }>();
  const [results, setResults] = useState<Record<string, CheckResult>>({});
  const [captures, setCaptures] = useState<Record<string, StepCapture>>({});
  const [draft, setDraft] = useState<{ frameId: string; marks: ImageMark[] }>();
  const [styleChoices, setStyleChoices] = useState<Record<string, string>>({});
  const [chosenOverlap, setChosenOverlap] = useState<OverlapIntent>();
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
        setCreationDraft((previous) => previous?.attemptId === ""
          ? { attemptId, value: previous.value }
          : previous);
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
        if (!practiceWindow(status)) throw new Error("请先连接本地 Blender，再继续练习。");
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
          throw new Error("请切回该步的课堂练习，或点「在 Blender 中练习」。");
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
  useRenderWatch(
    Object.values(homework).flat().some((entry) => imageStateOf(entry) === "rendering"),
    reloadHomework,
  );

  const currentMarkSpecs = current.annotateLabels?.length ? current.annotateLabels : DEFAULT_MARKS;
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
  const overlapIntent = chosenOverlap ?? (entry?.intentId === "overlap" ? "overlap" : "apart");
  const guideStyle = current.lessonId === "space-02-overlap"
    ? (overlapIntent === "apart" ? "分开" : "轻挡中景")
    : selectedStyle?.label;
  const guide = useMemo(() => guideForStep(unit, current, stepIndex, steps.length, guideStyle),
    [unit, current, stepIndex, steps.length, guideStyle]);
  const latestGuide = useRef(guide);
  latestGuide.current = guide;
  useEffect(() => {
    if (!connection.windowId) return;
    let live = true;
    void publishActiveGuide(guide, () => live && isCurrentSession()).catch(() => undefined);
    return () => { live = false; };
  }, [guide, connection.windowId]);
  const savedTheme = practiceEntries?.find(item => item.stepId === "theme" && item.passed)?.creation?.theme ?? "";
  const creationField = <Field extends "reflection" | "selfAssessment",>(field: Field) =>
    practiceEntries?.find(item => item.creation?.[field])?.creation?.[field];
  const savedReflection = creationField("reflection") ?? "";
  const savedAssessment = creationField("selfAssessment");
  const sheet = useMemo(
    () => creationDraft?.attemptId === creationAttempt
      ? creationDraft.value : restoreDraft(creationAttempt, savedTheme, savedReflection, savedAssessment),
    [creationDraft, creationAttempt, savedTheme, savedReflection, savedAssessment],
  );

  function editSheet(value: CreationDraft) {
    setCreationDraft({ attemptId: creationAttempt, value });
    if (creationAttempt) writePracticeRecord(`sketch.do.creation.${creationAttempt}`, value);
  }

  function stepPassed(step: DoStep) {
    if (creating) {
      const result = results[stepKey(step)];
      const saved = practiceEntries?.some((item) => item.stepId === step.stepId &&
        (step.stepId === "submit" ? isGraduationWork(item) : item.passed));
      return Boolean(saved || (result?.score?.passed &&
        !practiceEntries?.some((item) => item.homeworkId === result.homeworkId)));
    }
    return done.has(stepKey(step)) || Boolean(homework[step.lessonId]?.some(row => row.passed && belongsToStep(row, step)));
  }
  const exactEntries = practiceEntries?.filter(item => belongsToStep(item, current)) ?? [];
  const legacyEntry = practiceEntries?.find(item => !item.stepId && matchesStyle(item) && realPhoto(item));
  const recentCheck = results[currentStepKey];
  const lastCheckResult = recentCheck && matchesStyle(recentCheck.homework) ? recentCheck : undefined;
  const checkedHomework = lastCheckResult?.homework ?? entry;
  const earned = checkedHomework ? evidenceFromHomework([checkedHomework]).filter(item => item.passed) : [];
  const earlier = earned.length ? evidenceFromHomework(exactEntries) : [];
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
  checkedPhotos.push({ url: realPhoto(legacyEntry), legacy: Boolean(legacyEntry) });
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
  const progress = Math.round(completed / steps.length * 100);
  const evaluation = evalCopy(current, stepIndex, entry, lastCheckResult);
  const placedLabels = new Set(marks.map((item) => item.label));
  const nextUnplacedIndex = currentMarkSpecs.findIndex(spec => !placedLabels.has(spec.label));
  const targetMarkIndex = activeMarkSlot !== null && currentMarkSpecs[activeMarkSlot] ? activeMarkSlot : nextUnplacedIndex;
  const targetMarkSpec = currentMarkSpecs[targetMarkIndex];
  const marksDistinct = marksSpreadValid(marks);
  const canMark = Boolean(frameForMarks && displayedBox);
  const annotateReady = !current.annotate || (canMark && nextUnplacedIndex < 0 && marksDistinct);

  function markDone(step: DoStep) {
    if (!isCurrentSession()) return;
    setDone((previous) => {
      const key = stepKey(step);
      if (previous.has(key)) return previous;
      const next = new Set(previous).add(key);
      writePracticeRecord(doneKey(unit.id), [...next]);
      return next;
    });
  }

  async function runStepOperation(mode: StepOperation) {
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
        setStepScene({ ready: true, layerNames: attempt.layerNames });
        await publishActiveGuide(guide, () => isCurrentSession() && latestGuide.current === guide)
          .catch(() => undefined);
        if (!isCurrentSession()) return;
        const viewport = await requestLocal<ViewportFocus>("/viewport", { mode: "detached", focus: true });
        setStatus(
          viewport.desktopReady && viewport.desktop?.foreground === true
            ? "Blender 已切到前台，可以动手了。"
            : "练习已打开。请从任务栏切到刚才选定的 Blender 窗口，再把鼠标移进三维视图。",
        );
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
        return;
      }
      if (current.annotate && (!annotateReady || !frameForMarks || liveCapture?.attemptId !== attempt.attemptId)) {
        setStatus("请重新读取本步画面，并在新图上重新标记。", true);
        return;
      }
      let creation;
      if (creating) {
        if (creationAttempt !== attempt.attemptId) {
          setStatus("已连接这份创作，请核对主题后再打勾。");
          return;
        }
        creation = creationSubmission(current.stepId, sheet, savedTheme, steps.slice(0, -1).every(stepPassed));
      }
      const intentId = current.lessonId === "space-02-overlap" ? overlapIntent : selectedStyle?.intent;
      const next = await backend.check({
        ...attemptStep(attempt, current),
        ...(creation ? { creation } : {}),
        ...(intentId ? { intentId } : {}),
        ...(frameForMarks && liveCapture
          ? { annotation: { commandId: liveCapture.commandId, frameId: frameForMarks, marks } }
          : {}),
      });
      if (!isCurrentSession()) return;
      setResults((previous) => ({ ...previous, [currentStepKey]: next }));
      // Preserve the exact receipt even if the background list request is delayed or offline.
      setHomework(previous => ({
        ...previous,
        [current.lessonId]: [next.homework, ...(previous[current.lessonId] ?? []).filter(
          item => item.homeworkId !== next.homeworkId,
        )],
      }));
      if (next.score?.passed) {
        if (!creating) markDone(current);
        onArchived();
      }
      reloadHomework();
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
  const copy = workCopy[creating ? (current.stepId === "submit" ? "submission" : "creation") : "practice"];
  const { action: actionLabel, read: readLabel, saved: savedLabel } = copy;
  const savedPrefix = hasGrade ? savedLabel + "。" : "";
  const canSubmit = !disabled && selectedScene?.ready;
  function pictureStatus() {
    if (photoFailed && (!liveCapture?.image.url || shotUrl !== liveCapture.image.url)) {
      return `${savedPrefix}本次画面打不开，请点「${readLabel}」。`;
    }
    if (currentPhoto?.finalRender) return "结业成图和创作文件已保存，可到我的画册下载。";
    if (liveCapture && shotUrl === liveCapture.image.url) {
      if (!displayedBox) return "正在打开刚拍的画面…";
      return hasGrade ? savedPrefix + "上方显示刚拍的画面。" : "已读取当前画面。";
    }
    if (hasGrade) {
      if (savedImage && displayedBox && shotUrl === savedImage) return savedLabel + "，上方是本步画面。";
      return savedLabel + (savedImage && shotUrl === savedImage ? "，正在打开画面…" : "。这次没取到画面，可以重新拍。");
    }
    if (selectedStyle && latestEntry && !matchesStyle(latestEntry)) {
      return `已换为「${selectedStyle.label}」。照上方详解调整后检查，保留这一版原图。`;
    }
    return selectedScene?.ready ? `在 Blender 完成操作后，点「${actionLabel}」。` : "";
  }
  const busyMessage = { open: undefined, retake: "正在读取 Blender 画面…", check: copy.busy };
  const statusMessage = busy === "open" && preparing ? "" :
    selectedScene?.error ?? (busy && busyMessage[busy]) ?? status?.message ?? pictureStatus();
  function markPrompt() {
    if (!canMark) {
      if (liveCapture?.annotationMissing?.length && displayedBox && shotUrl === liveCapture.image.url) {
        return `这张图里看不清「${liveCapture.annotationMissing.join("、")}」。请调好三维视角后重拍。`;
      }
      return shotUrl && !displayedBox ? "正在打开画面…" : "请先点「重新读取画面」，在当前步骤的新图上标记。";
    }
    if (!marksDistinct) return "有标点叠在同一个位置了：请点击下方标签，分别点在画面中对应的不同区域";
    const count = currentMarkSpecs.length;
    return targetMarkSpec
      ? `请用鼠标左键直接点击上方画面中的【${targetMarkSpec.label}】（第 ${Math.min(marks.length + 1, count)}/${count} 处）`
      : `全部 ${count} 处已标完，点右下角「检查这一步」提交（点标签可重标）`;
  }
  const eyebrow = `${String(unit.index + 1).padStart(2, "0")} ${unit.title}`;

  return (
    <section className="udo-root" data-unit={unit.id} aria-label={`${unit.title} 分步实练`}>
      <aside className="udo-left">
        <header className="udo-task-head">
          <p className="udo-eyebrow">{eyebrow}</p>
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
                  disabled={disabled}
                  onClick={() => { window.location.hash = practiceHash(unit.id, index); }}>
                  <span className="udo-step-meta">
                    <span className="udo-step-num">{doneHere ? "✓" : index + 1}</span>
                    <span className="udo-step-name">第 {index + 1} 步 · {step.title}</span>
                  </span>
                  <span className="udo-step-brief">{step.brief}</span>
                </button>
                <button type="button" className="udo-step-thumb"
                  title={step.thumbTag}
                  aria-label={`放大第 ${index + 1} 步参考示范图`}
                  onClick={(event) => zoomStep(step, index, event.currentTarget)}>
                  <StepThumbnail step={step} overlapIntent={overlapIntent} />
                </button>
              </div>
            );
          })}
        </section>

        <section className="udo-progress" aria-label="进度与评价">
          <div className="udo-progress-row">
            <strong>本单元进度：已完成 {completed} / {steps.length} 步</strong>
            <span>完成度：{progress}%</span>
          </div>
          <div className="udo-progress-track" aria-hidden="true">
            <div className="udo-progress-fill" style={{ width: `${progress}%` }} />
          </div>
          <div className={`udo-eval${evaluation.ok ? " is-ok" : ""}`}>
            <p className="udo-eval-title">{evaluation.title}</p>
            {evaluation.ok && earned.length ? earned.map(proof => (
              <KnowledgeReceipt key={proof.pointId} unitId={unit.id} point={findKnowledgePoint(proof.pointId)!}
                evidence={proof} previous={previousCheck(proof, earlier)} />
            )) : <EvaluationFeedback
              key={`${current.lessonId}/${current.stepId}/${lastCheckResult?.homeworkId ?? entry?.homeworkId ?? ""}`}
              evaluation={evaluation} />}
          </div>
        </section>
      </aside>

      <section className="udo-right">
        <div className="udo-guide">
          <div className="udo-guide-heading">
            <p className="udo-guide-eyebrow">{creating ? "知识回顾" : "当前操作详解"} · 第 {stepIndex + 1} 步</p>
            {current.demoCaption && (
              <p className="udo-demo-caption">
                <span><strong>本步示范</strong> {current.demoCaption}</span>
                <button type="button" className="udo-demo-zoom-btn"
                  onClick={event => zoomStep(current, stepIndex, event.currentTarget)}>
                  放大本步示范图
                </button>
              </p>
            )}
          </div>
          <div className="udo-guide-copy">
            <div className="udo-guide-actions">
              {current.walkthrough.map((action, index) => (
                <span key={`${action.before}-${index}`} className="udo-guide-action">
                  <b>{["①", "②", "③", "④"][index] ?? `${index + 1}.`}</b>
                  {action.before}
                  {action.kbd?.map((key) => <kbd key={key}>{key}</kbd>)}
                  {action.after}
                </span>
              ))}
            </div>
          </div>
          <div className="udo-practice-launch">
            <button type="button" className="udo-primary"
              disabled={disabled || preparing || connection.state === "checking"}
              onClick={() => {
                if (connection.windowId) return void runStepOperation("open");
                rememberReconnect(practiceHash(unit.id, stepIndex));
                window.location.hash = "#prepare";
              }}>
              {connection.windowId ? "在 Blender 中练习" : "连接本地 Blender"}
            </button>
            <span role="status">{sceneMessage}</span>
          </div>
        </div>

        <figure className="udo-answer">
          <div className="udo-answer-head">
            <strong>{currentPhoto?.finalRender ? "我的结业成图" : `第 ${stepIndex + 1} 步作答框`}</strong>
            {unit.id === "space" && roster?.length ? (
              <span className="udo-layer-names" title={roster.join(" · ")}>大纲：{roster.join(" · ")}</span>
            ) : null}
            {[
              group && selectedStyle && { label: group.prompt, value: selectedStyle.id, options: group.options,
                choose: (value: string) => {
                  setStyleChoices({ ...styleChoices, [current.lessonId]: value });
                  setFeedback(undefined);
                  setCaptures(previous => {
                    const next = { ...previous };
                    delete next[currentStepKey];
                    return next;
                  });
                } },
              current.lessonId === "space-02-overlap" && { label: "我要保留的画面", value: overlapIntent,
                options: [{ id: "apart", label: "分开" }, { id: "overlap", label: "轻挡中景" }],
                choose: (value: string) => setChosenOverlap(value === "overlap" ? "overlap" : "apart") },
            ].map(choice => choice && (
              <label className="udo-style-choice" key={choice.label}>{choice.label}
                <select value={choice.value} disabled={disabled} onChange={event => choice.choose(event.target.value)}>
                  {choice.options.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
                </select>
              </label>
            ))}
            {currentPhoto?.legacy && <span>本关历史画面</span>}
          </div>
          <div className={`udo-answer-slot${shotUrl ? " is-filled" : ""}`}>
            {shotUrl ? (
              <button
                type="button"
                className={`udo-answer-image${canMark ? " is-annotating" : ""}`}
                onClick={(event) => {
                  if (canMark) return placeMark(event);
                  if (displayedBox) openZoom({ title: currentPhoto?.finalRender ? "放大结业成图" : "放大练习画面", image: shotUrl }, event.currentTarget);
                }}
                aria-label={canMark ? "在画面上点出标记" : "放大练习画面"}>
                <LocalImage
                  src={shotUrl}
                  alt={`第 ${stepIndex + 1} 步练习画面`}
                  onFailed={() => setFailedImages((previous) => new Set([...previous, shotUrl]))}
                  onLoaded={image => {
                    const box = measureImage(shotUrl, image);
                    if (box) setImageBox(box);
                  }} />
                {displayedBox && (canMark ? marks : renderedMarks).map((mark, index) => (
                  <span key={`${mark.label}-${index}`} className="udo-mark" data-kind={mark.kind}
                    style={markStyle(displayedBox, mark)}>{index + 1} {mark.label}</span>
                ))}
                {!canMark && displayedBox && <span className="udo-answer-zoom">点图放大</span>}
              </button>
            ) : (
              <div className="udo-placeholder">
                <h3>{busy === "retake" ? "正在读取画面" : "这里将显示你的练习画面"}</h3>
                <p>{current.annotate
                  ? "点「重新读取画面」拍下本步视图，再用鼠标左键点出图中的对应位置。"
                  : copy.empty}</p>
              </div>
            )}
          </div>
          {creating && (
            <CreationSheet step={current.stepId} draft={sheet}
              disabled={disabled} onEdit={editSheet} />
          )}
          {current.annotate && (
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

        <div className="udo-actions">
          <div className="udo-status" role="status" data-error={Boolean(selectedScene?.error || status?.error || photoFailed) || undefined}>
            {statusMessage}
          </div>
          <div className="udo-action-buttons">
            {([
              { mode: "retake", className: "udo-secondary", label: readLabel, enabled: true },
              { mode: "check", className: "udo-primary", label: actionLabel, enabled: annotateReady },
            ] as const).map(({ mode, className, label, enabled }) => (
              <button key={mode} type="button" className={className}
                disabled={!canSubmit || !enabled}
                onClick={() => void runStepOperation(mode)}>
                {label}
              </button>
            ))}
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
              <strong>{zoom.title}</strong>
              <button type="button" className="udo-secondary"
                ref={lightboxCloseRef}
                onClick={closeZoom}>
                收起
              </button>
            </div>
            {(zoom.image || zoom.step) && (
              <div className={zoom.image ? "udo-lightbox-image" : "udo-lightbox-diagram"}>
                {zoom.image ? <LocalImage src={zoom.image} alt={zoom.title} />
                  : zoom.step && <StepThumbnail step={zoom.step} overlapIntent={overlapIntent} />}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
