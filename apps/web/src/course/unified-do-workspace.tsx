import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { isGraduationWork } from "../exercises/creation";
import { layerNames } from "../exercises/scene-names";
import { createLiveBackend, criterionLabel } from "../exercises/backend";
import { listHomework, requestLocal, type HomeworkEntry, type ViewportStatus } from "../blender-classroom-live";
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
  for (let i = 0; i < marks.length; i += 1) {
    const a = marks[i]!;
    const ax = a.kind === "rect" && a.size ? a.at[0] + a.size[0] / 2 : a.at[0];
    const ay = a.kind === "rect" && a.size ? a.at[1] + a.size[1] / 2 : a.at[1];
    for (let j = i + 1; j < marks.length; j += 1) {
      const b = marks[j]!;
      const bx = b.kind === "rect" && b.size ? b.at[0] + b.size[0] / 2 : b.at[0];
      const by = b.kind === "rect" && b.size ? b.at[1] + b.size[1] / 2 : b.at[1];
      if (Math.hypot(ax - bx, ay - by) < MIN_MARK_GAP) return false;
    }
  }
  return true;
}

function marksSpecOf(step: DoStep | undefined): ReadonlyArray<Pick<ImageMark, "label" | "kind">> {
  return step?.annotateLabels?.length ? step.annotateLabels : DEFAULT_MARKS;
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

function readCurrent(unitId: string, count: number): number {
  try {
    const raw = window.localStorage.getItem(currentKey(unitId));
    const index = raw === null ? 0 : Number(raw);
    return Number.isInteger(index) && index >= 0 && index < count ? index : 0;
  } catch {
    return 0;
  }
}

function readDone(unitId: string): Set<string> {
  try {
    const raw = window.localStorage.getItem(doneKey(unitId));
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as unknown;
    return new Set(Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : []);
  } catch {
    return new Set();
  }
}

function writeDone(unitId: string, done: Set<string>) {
  try {
    window.localStorage.setItem(doneKey(unitId), JSON.stringify([...done]));
  } catch {
    // 本机存储不可用时，本次页面内的勾选仍然有效。
  }
}

function readMarks(unitId: string, step: DoStep, frameId?: string): ImageMark[] {
  if (!frameId) return [];
  try {
    const raw = window.localStorage.getItem(marksKey(unitId, step));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as { frameId?: unknown; marks?: unknown };
    return parsed?.frameId === frameId && Array.isArray(parsed.marks) ? parsed.marks as ImageMark[] : [];
  } catch {
    return [];
  }
}

function writeMarks(unitId: string, step: DoStep, frameId: string, marks: ImageMark[]) {
  try {
    window.localStorage.setItem(marksKey(unitId, step), JSON.stringify({ frameId, marks }));
  } catch {
    // 同上，标记只保留在页面里。
  }
}

function belongsToStep(entry: HomeworkEntry, step: DoStep) {
  return entry.stepId === step.stepId || (!entry.stepId && Boolean(practiceStyleGroup(step.lessonId)));
}

function realPhoto(entry: HomeworkEntry | undefined): string | undefined {
  return originalShotOf(entry).url;
}

type Evaluation = { ok: boolean; title: string; desc: string; advice?: string[] };

/** 检查结果的三态文案：通过、待调整、还没检查。 */
function evalCopy(step: DoStep, index: number, entry: HomeworkEntry | undefined, result: CheckResult | undefined): Evaluation {
  if (step.lessonId === "creation-01" && step.stepId === "submit" && entry?.passed &&
      (!result || result.homeworkId === entry.homeworkId) && !isGraduationWork(entry)) {
    return { ok: false, title: "作品文件待补交", desc: "成绩仍在，成图或创作文件已找不到。请从这份静物重新渲染并提交。" };
  }
  const passed = Boolean(result?.score?.passed ?? entry?.passed);
  if (passed) {
    return {
      ok: true,
      title: `第 ${index + 1} 步已到位 · ${step.title}`,
      desc: step.lessonId === "creation-01" && step.stepId === "submit"
        ? "成图和创作文件已收入我的画册。" : "可以接着做下一步。",
    };
  }
  if (result?.score || entry) {
    const failedTerms = (result?.score?.terms ?? entry?.terms ?? []).filter((term) => term.hit < 1);
    const advices = failedTerms
      .map((term) => {
        const advice = "advice" in term && typeof term.advice === "string" ? term.advice.trim() : "";
        const label = "label" in term && typeof term.label === "string" ? term.label.trim()
          : criterionLabel(step.lessonId, term.id) ?? "";
        if (advice && label && !advice.includes(label)) return `「${label}」还有待调整。${advice}`;
        return advice || (label ? `「${label}」还没达标` : "");
      })
      .filter(Boolean);
    return {
      ok: false,
      title: `第 ${index + 1} 步 · ${failedTerms.length ? `${failedTerms.length} 项待调整` : "请再核对本步"}`,
      desc: result?.recognition?.message ?? "请按上方指引核对本步，再检查一次。",
      advice: [...new Set(advices)],
    };
  }
  return {
    ok: false,
    title: `第 ${index + 1} 步待完成 · ${step.title}`,
    desc: step.brief,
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

type OverlapIntent = "apart" | "overlap";
function StepThumbnail({ step, overlapIntent }: { step: DoStep; overlapIntent: OverlapIntent }) {
  const file = overlapIntent === "apart" && step.apartThumbnail ? step.apartThumbnail : step.thumbnail;
  return <img src={`/blender-lessons/levels/practice/${file}`} alt={step.thumbTag} />;
}

/**
 * REQ-012 统一分步实练工作区：一个单元一张「练」页，所有步骤在页内切换。
 *
 * 左栏给出要求与每步参考小图；右栏给出当前步零基础操作详解、本步实机作答框与检查按钮。
 * 固定 1920×1080 画布内零内滚：左栏步骤卡为紧凑单行信息，右栏只在预留框里换内容。
 */
export function UnifiedDoWorkspace({ unit, practiceStep, onArchived }: { unit: Unit; practiceStep?: number | undefined; onArchived: () => void }) {
  const steps = useMemo(() => unifiedDoSteps(unit.id), [unit.id]);
  const lessons = useMemo(() => [...new Set(steps.map((step) => step.lessonId))], [steps]);
  const [backend] = useState(createLiveBackend);
  const attempts = useRef(new Map<string, AttemptRef>());
  const activeBlenderLesson = useRef<{ lessonId: string; windowId: string | null } | undefined>(undefined);
  const openingPromises = useRef(new Map<string, Promise<AttemptRef>>());
  const opening = useRef<Promise<unknown>>(Promise.resolve());
  const mounted = useRef(true);
  const resetMarker = useRef(readProgressResetMarker());
  const pending = useRef(false);
  const operationLesson = useRef<string | undefined>(undefined);
  const stepIndex = practiceStep ?? readCurrent(unit.id, steps.length);
  const connection = useBlenderConnection();
  const [scene, setScene] = useState<{ step: string; windowId: string; ready: boolean; layerNames?: string[] | undefined; error?: string }>();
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
  const [busy, setBusy] = useState<"open" | "retake" | "check">();
  const [feedback, setFeedback] = useState<{ step: string; message: string; error?: boolean }>();
  const [failedImages, setFailedImages] = useState<Set<string>>(() => new Set());
  const [imageBox, setImageBox] = useState<{ url: string; left: number; top: number; width: number; height: number }>();
  const [reloadTick, setReloadTick] = useState(0);
  const [zoom, setZoom] = useState<{ title: string; step?: DoStep; image?: string }>();
  const lightboxRef = useRef<HTMLDivElement>(null);
  const lightboxCloseRef = useRef<HTMLButtonElement>(null);
  const lightboxOpenerRef = useRef<HTMLElement | null>(null);

  function openZoom(next: { title: string; step?: DoStep; image?: string }, trigger?: HTMLElement | null) {
    lightboxOpenerRef.current = trigger ?? (document.activeElement as HTMLElement | null);
    setZoom(next);
  }

  function closeZoom() {
    setZoom(undefined);
  }

  useEffect(() => {
    const dialog = lightboxRef.current;
    if (!zoom || !dialog) return;
    const opener = lightboxOpenerRef.current;
    lightboxCloseRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeZoom();
        return;
      }
      if (event.key !== "Tab") return;
      const focusables = [
        ...dialog.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])',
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
  const latestStep = useRef(currentStepKey);
  latestStep.current = currentStepKey;
  const latestLesson = useRef(current.lessonId);
  latestLesson.current = current.lessonId;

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
    try {
      window.localStorage.setItem(currentKey(unit.id), String(stepIndex));
    } catch {
      // 存不下位置不影响当次浏览。
    }
  }, [unit.id, stepIndex]);

  function bindAttempt(attempt: AttemptRef) {
    if (attempt.lessonId === "creation-01" && isCurrentSession()) {
      if (attempts.current.get(attempt.lessonId)?.attemptId !== attempt.attemptId) {
        setCaptures({});
        setResults({});
        setCreationDraft((previous) => previous?.attemptId === ""
          ? { attemptId: attempt.attemptId, value: previous.value }
          : previous);
      }
      setCreationAttempt(attempt.attemptId);
    }
    attempts.current.set(attempt.lessonId, attempt);
    return attempt;
  }

  function ensureOpened(lessonId: string, manual = false): Promise<AttemptRef> {
    const inflight = openingPromises.current.get(lessonId);
    if (inflight) return inflight;
    const task = opening.current.catch(() => undefined).then(async () => {
        const status = await requestLocal<ConnectionStatus>(`/status?lessonId=${encodeURIComponent(lessonId)}`);
        if (!isCurrentSession() || (latestLesson.current !== lessonId && operationLesson.current !== lessonId)) {
          throw new Error("已切换步骤。");
        }
        if (!practiceWindow(status)) throw new Error("请先连接本地 Blender，再继续练习。");
        const windowId = status.extension?.selection?.sessionId ?? status.extension?.target?.sessionId ?? null;
        const active = activeBlenderLesson.current;
        const switchInSharedScene = /^(composition|space)-/.test(lessonId) && active?.lessonId !== lessonId;
        if (status.attempt?.state === "connected" && !switchInSharedScene) {
          const attempt = attempts.current.get(lessonId) ?? {
            attemptId: status.attempt.attemptId,
            lessonId,
            layerNames: layerNames(status.attempt.initialSnapshot),
          };
          if (attempt.attemptId === status.attempt.attemptId) {
            activeBlenderLesson.current = { lessonId, windowId };
            return bindAttempt(attempt);
          }
        }
        if (!manual && active?.lessonId === lessonId && active.windowId === windowId) {
          if (status.extension?.target?.online === false || status.extension?.state === "offline") {
            throw new Error("选定的 Blender 窗口暂时离线。请回到该窗口，连接后再试。");
          }
          throw new Error("请切回该步的课堂练习，或点「在 Blender 中练习」。");
        }
        const attempt = await backend.open(lessonId);
        activeBlenderLesson.current = { lessonId, windowId };
        return bindAttempt(attempt);
      })
      .finally(() => {
        openingPromises.current.delete(lessonId);
      });
    openingPromises.current.set(lessonId, task);
    opening.current = task;
    return task;
  }

  useEffect(() => {
    const windowId = connection.windowId;
    setScene(undefined);
    if (!windowId) return;
    let live = true;
    void ensureOpened(current.lessonId).then(
      async (attempt) => {
        if (!live || !isCurrentSession()) return;
        setScene({ step: currentStepKey, windowId, ready: true, layerNames: attempt.layerNames });
        const capture = await backend.restoreCapture({
          attemptId: attempt.attemptId, lessonId: current.lessonId,
          stepId: current.stepId, annotate: Boolean(current.annotate),
        }).catch(() => undefined);
        if (live && isCurrentSession() && capture) {
          setCaptures((previous) => ({ ...previous, [currentStepKey]: capture }));
        }
      },
      (cause: unknown) => {
        if (live && isCurrentSession()) setScene({ step: currentStepKey, windowId, ready: false,
          error: cause instanceof Error ? cause.message : "请回到 Blender 查看当前工程后再试。" });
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

  const pendingRender = Object.values(homework).some((list) =>
    list.some((entry) => imageStateOf(entry) === "rendering"),
  );
  useRenderWatch(pendingRender, () => setReloadTick((tick) => tick + 1));

  const currentMarkSpecs = marksSpecOf(current);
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
  const savedTheme = practiceEntries?.find((item) => item.stepId === "theme" && item.passed)?.creation?.theme ?? "";
  const savedReflection = practiceEntries?.find((item) => item.creation?.reflection)?.creation?.reflection ?? "";
  const savedAssessment = practiceEntries?.find(item => item.creation?.selfAssessment)?.creation?.selfAssessment;
  const sheet = useMemo(() => creationDraft && creationDraft.attemptId === creationAttempt
    ? creationDraft.value : restoreDraft(creationAttempt, savedTheme, savedReflection, savedAssessment),
  [creationDraft, creationAttempt, savedTheme, savedReflection, savedAssessment]);

  function editSheet(value: CreationDraft) {
    setCreationDraft({ attemptId: creationAttempt, value });
    if (creationAttempt) {
      try { localStorage.setItem(`sketch.do.creation.${creationAttempt}`, JSON.stringify(value)); }
      catch { /* 本次界面内仍可继续填写。 */ }
    }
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
  const savedPhoto: AnswerPhoto = { url: lastCheckResult?.image.url, annotation: lastCheckResult?.annotation };
  const freshPhoto: AnswerPhoto = { url: liveCapture?.image.url, capture: liveCapture };
  const archivedPhotos: AnswerPhoto[] = exactEntries.filter(matchesStyle).map((item) => ({
    url: realPhoto(item), annotation: item.annotation,
  }));
  const captureIsNewer = !liveCapture?.capturedAt || !latestGradeAt || liveCapture.capturedAt > latestGradeAt;
  const finalPhoto: AnswerPhoto = { url: entry && isGraduationWork(entry) ? entry.creation?.renderUrl : undefined, finalRender: true };
  const checkedPhotos = [finalPhoto, savedPhoto, ...archivedPhotos];
  const currentPhoto = [
    ...(captureIsNewer ? [freshPhoto, ...checkedPhotos] : [...checkedPhotos, freshPhoto]),
    { url: realPhoto(legacyEntry), legacy: Boolean(legacyEntry) },
  ].find((photo) => photo.url && !failedImages.has(photo.url));
  const shotUrl = currentPhoto?.url;
  const displayedBox = shotUrl && imageBox?.url === shotUrl ? imageBox : undefined;
  const frameForMarks = current.annotate && currentPhoto?.capture?.annotationMissing?.length === 0
    ? currentPhoto.capture.frameId
    : undefined;
  const renderedMarks = currentPhoto?.annotation?.marks ?? [];
  const marks = frameForMarks && draft?.frameId === frameForMarks ? draft.marks : [];

  useEffect(() => {
    if (!frameForMarks) {
      setDraft(undefined);
      return;
    }
    setDraft({ frameId: frameForMarks, marks: readMarks(unit.id, current, frameForMarks) });
    setActiveMarkSlot(null);
  }, [unit.id, currentStepKey, frameForMarks]);

  const progress = Math.round((steps.filter(stepPassed).length / steps.length) * 100);
  const evaluation = evalCopy(current, stepIndex, entry, lastCheckResult);
  const placedLabels = new Set(marks.map((item) => item.label));
  const nextUnplacedIndex = currentMarkSpecs.findIndex((spec) => !placedLabels.has(spec.label));
  const targetMarkIndex =
    activeMarkSlot !== null && activeMarkSlot >= 0 && activeMarkSlot < currentMarkSpecs.length
      ? activeMarkSlot
      : nextUnplacedIndex;
  const targetMarkSpec = targetMarkIndex >= 0 ? currentMarkSpecs[targetMarkIndex] : undefined;
  const allMarksPlaced = currentMarkSpecs.every((spec) => placedLabels.has(spec.label));
  const marksDistinct = marksSpreadValid(marks);
  const canMark = Boolean(frameForMarks && displayedBox);
  const annotateReady = !current.annotate || (canMark && allMarksPlaced && marksDistinct);

  function markDone(step: DoStep) {
    if (!isCurrentSession()) return;
    setDone((previous) => {
      if (previous.has(stepKey(step))) return previous;
      const next = new Set(previous);
      next.add(stepKey(step));
      writeDone(unit.id, next);
      return next;
    });
  }

  async function runStepOperation(mode: "open" | "retake" | "check") {
    const windowId = connection.windowId;
    if (!windowId || pending.current || !isCurrentSession()) return;
    const step = current;
    const key = stepKey(step);
    const setStatus = (message: string, error = false) => {
      if (isCurrentSession() && latestStep.current === key) setFeedback({ step: key, message, error });
    };
    pending.current = true;
    operationLesson.current = step.lessonId;
    setBusy(mode);
    setFeedback(undefined);
    if (mode === "open") setScene(undefined);
    try {
      const attempt = await ensureOpened(step.lessonId, mode === "open");
      if (!isCurrentSession()) return;
      if (mode === "open") {
        setScene({ step: key, windowId, ready: true, layerNames: attempt.layerNames });
        await publishActiveGuide(guide, () => isCurrentSession() && latestGuide.current === guide)
          .catch(() => undefined);
        if (!isCurrentSession()) return;
        const viewport = await requestLocal<ViewportStatus>("/viewport", { mode: "detached", focus: true });
        setStatus(
          viewport.desktopReady && viewport.desktop?.foreground === true
            ? "Blender 已切到前台，可以动手了。"
            : "练习已打开。请从任务栏切到刚才选定的 Blender 窗口，再把鼠标移进三维视图。",
        );
        return;
      }
      if (mode === "retake") {
        const next = await backend.retake({
          attemptId: attempt.attemptId,
          lessonId: step.lessonId,
          stepId: step.stepId,
          annotate: Boolean(step.annotate),
        });
        if (!isCurrentSession()) return;
        if (!next?.image.url) {
          setStatus("这次没取到画面。请打开选定的 Blender 窗口，确保三维视图可见后再试。", true);
          return;
        }
        setCaptures((previous) => ({ ...previous, [key]: next }));
        return;
      }
      if (step.annotate && (!annotateReady || !frameForMarks || liveCapture?.attemptId !== attempt.attemptId)) {
        setStatus("请重新读取本步画面，并在新图上重新标记。", true);
        return;
      }
      let creation;
      if (creating) {
        if (creationAttempt !== attempt.attemptId) {
          setStatus("已连接这份创作，请核对主题后再打勾。");
          return;
        }
        creation = creationSubmission(step.stepId, sheet, savedTheme, steps.slice(0, -1).every(stepPassed));
      }
      const intentId = step.lessonId === "space-02-overlap" ? overlapIntent : selectedStyle?.intent;
      const next = await backend.check({
        attemptId: attempt.attemptId,
        lessonId: step.lessonId,
        stepId: step.stepId,
        ...(creation ? { creation } : {}),
        ...(intentId ? { intentId } : {}),
        ...(frameForMarks && liveCapture
          ? { annotation: { commandId: liveCapture.commandId, frameId: frameForMarks, marks } }
          : {}),
      });
      if (!isCurrentSession()) return;
      setResults((previous) => ({ ...previous, [key]: next }));
      // Preserve the exact receipt even if the background list request is delayed or offline.
      setHomework(previous => ({
        ...previous,
        [step.lessonId]: [next.homework, ...(previous[step.lessonId] ?? []).filter(
          item => item.homeworkId !== next.homeworkId,
        )],
      }));
      if (next.score?.passed) {
        if (!creating) markDone(step);
        onArchived();
      }
      setReloadTick((tick) => tick + 1);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "请确认 Blender 已连接，再试一次。";
      if (mode === "open" && isCurrentSession() && latestStep.current === key) {
        setScene({ step: key, windowId, ready: false, error: message });
      }
      setStatus(message, true);
    } finally {
      pending.current = false;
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
    const placed: ImageMark =
      targetMarkSpec.kind === "rect"
        ? {
            label: targetMarkSpec.label,
            kind: "rect",
            at: [Math.max(0, Math.min(0.84, at[0] - 0.08)), Math.max(0, Math.min(0.9, at[1] - 0.05))],
            size: [0.16, 0.1],
          }
        : { label: targetMarkSpec.label, kind: "point", at };
    updateMarks([...marks.filter((item) => item.label !== targetMarkSpec.label), placed]);
  }

  function updateMarks(next: ImageMark[]) {
    if (!frameForMarks || !isCurrentSession()) return;
    setDraft({ frameId: frameForMarks, marks: next });
    setActiveMarkSlot(null);
    writeMarks(unit.id, current, frameForMarks, next);
    setFeedback(undefined);
  }

  const status = feedback?.step === currentStepKey ? feedback : undefined;
  const hasGrade = Boolean(lastCheckResult?.score || entry);
  const savedImage = lastCheckResult?.image.url ?? realPhoto(entry);
  const photoFailed = Boolean(capture?.image.url && failedImages.has(capture.image.url)) ||
    Boolean(savedImage && failedImages.has(savedImage));
  const selectedScene = scene?.step === currentStepKey && scene.windowId === connection.windowId ? scene : undefined;
  const liveAttempt = attempts.current.get(current.lessonId);
  const roster = selectedScene?.ready && lastCheckResult && lastCheckResult.homework.attemptId === liveAttempt?.attemptId
    ? lastCheckResult.layerNames ?? selectedScene.layerNames
    : selectedScene?.layerNames;
  const preparing = Boolean(connection.windowId && !selectedScene);
  const sceneMessage = connection.state === "checking" ? "正在连接…"
    : !connection.windowId ? "等待连接"
    : preparing || (busy === "open" && !selectedScene?.ready) ? "正在准备本步场景…"
    : selectedScene?.ready ? "场景已就绪" : "场景暂未打开";
  const actionLabel = creating ? (current.stepId === "submit" ? "提交结业作品" : "完成这一步（打勾）") : "检查这一步";
  const readLabel = creating ? "读取当前画面" : "重新读取画面";
  const savedLabel = creating ? "创作记录已保存" : "成绩已保存";
  const statusMessage = busy === "open" && preparing ? "" : selectedScene?.error ?? (busy === "retake"
    ? "正在读取 Blender 画面…"
    : busy === "check"
      ? creating && current.stepId === "submit" ? "正在渲染并保存作品，请稍候…" : creating ? "正在记录这一步…" : "正在检查这一步…"
      : status?.message ??
        (photoFailed && (!liveCapture?.image.url || shotUrl !== liveCapture.image.url)
          ? `${hasGrade ? savedLabel + "。" : ""}本次画面打不开，请点「${readLabel}」。`
          : currentPhoto?.finalRender
            ? "结业成图和创作文件已保存，可到我的画册下载。"
            : liveCapture && shotUrl === liveCapture.image.url
            ? displayedBox
              ? hasGrade ? savedLabel + "。上方显示刚拍的画面。" : "已读取当前画面。"
              : "正在打开刚拍的画面…"
            : hasGrade
              ? savedImage && displayedBox && shotUrl === savedImage
                ? savedLabel + "，上方是本步画面。"
                : savedImage && shotUrl === savedImage
                  ? savedLabel + "，正在打开画面…"
                  : savedLabel + "。这次没取到画面，可以重新拍。"
              : selectedStyle && latestEntry && !matchesStyle(latestEntry)
                ? `已换为「${selectedStyle.label}」。照上方详解调整后检查，保留这一版原图。`
                : selectedScene?.ready ? "在 Blender 完成操作后，点「" + actionLabel + "」。" : ""));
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
            const step = index === stepIndex ? current : base;
            const doneHere = stepPassed(step);
            return (
              <div
                key={`${step.lessonId}:${step.stepId}`}
                className={`udo-step-card${index === stepIndex ? " is-active" : ""}${doneHere ? " is-done" : ""}`}
              >
                <button
                  type="button"
                  className="udo-step-copy"
                  aria-current={index === stepIndex ? "step" : undefined}
                  disabled={Boolean(busy)}
                  onClick={() => { window.location.hash = practiceHash(unit.id, index); }}
                >
                  <span className="udo-step-meta">
                    <span className="udo-step-num">{doneHere ? "✓" : index + 1}</span>
                    <span className="udo-step-name">第 {index + 1} 步 · {step.title}</span>
                  </span>
                  <span className="udo-step-brief">{step.brief}</span>
                </button>
                <button
                  type="button"
                  className="udo-step-thumb"
                  title={step.thumbTag}
                  aria-label={`放大第 ${index + 1} 步参考示范图`}
                  onClick={(event) => openZoom({ title: `第 ${index + 1} 步 · ${step.title}`, step }, event.currentTarget)}
                >
                  <StepThumbnail step={step} overlapIntent={overlapIntent} />
                </button>
              </div>
            );
          })}
        </section>

        <section className="udo-progress" aria-label="进度与评价">
          <div className="udo-progress-row">
            <strong>本单元进度：已完成 {steps.filter(stepPassed).length} / {steps.length} 步</strong>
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
              evaluation={evaluation}
            />}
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
                <button
                  type="button"
                  className="udo-demo-zoom-btn"
                  onClick={(event) =>
                    openZoom({ title: `第 ${stepIndex + 1} 步 · ${current.title}`, step: current }, event.currentTarget)
                  }
                >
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
            <button
              type="button"
              className="udo-primary"
              disabled={Boolean(busy) || preparing || connection.state === "checking"}
              onClick={() => {
                if (connection.windowId) void runStepOperation("open");
                else {
                  rememberReconnect(practiceHash(unit.id, stepIndex));
                  window.location.hash = "#prepare";
                }
              }}
            >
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
            {group && selectedStyle && (
              <label className="udo-style-choice">{group.prompt}
                <select value={selectedStyle.id} disabled={Boolean(busy)}
                  onChange={event => {
                    setStyleChoices({ ...styleChoices, [current.lessonId]: event.target.value });
                    setFeedback(undefined);
                    setCaptures(previous => {
                      const next = { ...previous };
                      delete next[currentStepKey];
                      return next;
                    });
                  }}>
                  {group.options.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
                </select>
              </label>
            )}
            {current.lessonId === "space-02-overlap" && (
              <label className="udo-style-choice">我要保留的画面
                <select value={overlapIntent} disabled={Boolean(busy)}
                  onChange={event => setChosenOverlap(event.target.value === "overlap" ? "overlap" : "apart")}>
                  <option value="apart">分开</option>
                  <option value="overlap">轻挡中景</option>
                </select>
              </label>
            )}
            {currentPhoto?.legacy && <span>本关历史画面</span>}
          </div>
          <div className={`udo-answer-slot${shotUrl ? " is-filled" : ""}`}>
            {shotUrl ? (
              <button
                type="button"
                className={`udo-answer-image${canMark ? " is-annotating" : ""}`}
                onClick={(event) => {
                  if (canMark) {
                    placeMark(event);
                    return;
                  }
                  if (displayedBox) openZoom({ title: currentPhoto?.finalRender ? "放大结业成图" : "放大练习画面", image: shotUrl }, event.currentTarget);
                }}
                aria-label={canMark ? "在画面上点出标记" : "放大练习画面"}
              >
                <LocalImage
                  src={shotUrl}
                  alt={`第 ${stepIndex + 1} 步练习画面`}
                  onFailed={() => setFailedImages((previous) => new Set([...previous, shotUrl]))}
                  onLoaded={(image) => {
                    const photo = image.getBoundingClientRect();
                    const box = image.parentElement?.getBoundingClientRect();
                    if (!box?.width || !box.height) return;
                    setImageBox({
                      url: shotUrl,
                      left: (photo.left - box.left) / box.width,
                      top: (photo.top - box.top) / box.height,
                      width: photo.width / box.width,
                      height: photo.height / box.height,
                    });
                  }}
                />
                {displayedBox && (canMark ? marks : renderedMarks).map((mark, index) => (
                  <span
                    key={`${mark.label}-${index}`}
                    className="udo-mark"
                    data-kind={mark.kind}
                    style={{
                      left: `${(displayedBox.left + mark.at[0] * displayedBox.width) * 100}%`,
                      top: `${(displayedBox.top + mark.at[1] * displayedBox.height) * 100}%`,
                      ...(mark.size
                        ? { width: `${mark.size[0] * displayedBox.width * 100}%`, height: `${mark.size[1] * displayedBox.height * 100}%` }
                        : {}),
                    }}
                  >
                    {`${index + 1} ${mark.label}`}
                  </span>
                ))}
                {!canMark && displayedBox && <span className="udo-answer-zoom">点图放大</span>}
              </button>
            ) : (
              <div className="udo-placeholder">
                <h3>{busy === "retake" ? "正在读取画面" : "这里将显示你的练习画面"}</h3>
                <p>
                  {current.annotate
                    ? "点「重新读取画面」拍下本步视图，再用鼠标左键点出图中的对应位置。"
                    : creating && current.stepId === "submit"
                      ? "勾选自评并写一句创作说明，再点「提交结业作品」。成图会出现在这里。"
                      : creating ? "点「读取当前画面」拍下创作过程。满意后点击打勾。"
                      : "在 Blender 操作后，点「检查这一步」提交，或点「重新读取画面」先查看。"}
                </p>
              </div>
            )}
          </div>
          {creating && (
            <CreationSheet step={current.stepId} draft={sheet}
              disabled={Boolean(busy)} onEdit={editSheet} />
          )}
          {current.annotate && (
            <div className="udo-marks-bar">
              <span className="udo-marks-prompt">
                {!canMark
                  ? liveCapture?.annotationMissing?.length && displayedBox && shotUrl === liveCapture.image.url
                    ? `这张图里看不清「${liveCapture.annotationMissing.join("、")}」。请调好三维视角后重拍。`
                    : shotUrl && !displayedBox
                      ? "正在打开画面…"
                      : "请先点「重新读取画面」，在当前步骤的新图上标记。"
                  : !marksDistinct
                    ? "有标点叠在同一个位置了：请点击下方标签，分别点在画面中对应的不同区域"
                    : targetMarkSpec
                      ? `请用鼠标左键直接点击上方画面中的【${targetMarkSpec.label}】（第 ${Math.min(marks.length + 1, currentMarkSpecs.length)}/${currentMarkSpecs.length} 处）`
                      : `全部 ${currentMarkSpecs.length} 处已标完，点右下角「检查这一步」提交（点标签可重标）`}
              </span>
              <div className="udo-marks">
                {currentMarkSpecs.map((spec, idx) => {
                  const placed = placedLabels.has(spec.label);
                  const active = idx === targetMarkIndex && canMark;
                  return (
                    <button
                      type="button"
                      key={spec.label}
                      className={`udo-mark-chip${active ? " is-active" : ""}`}
                      data-placed={placed || undefined}
                      disabled={!canMark || Boolean(busy)}
                      onClick={() => setActiveMarkSlot(idx)}
                      title={`点击后可在画面上重新标出「${spec.label}」`}
                    >
                      {placed ? `✓ ${spec.label}` : `${idx + 1}. ${spec.label}`}
                    </button>
                  );
                })}
              </div>
              <button type="button" className="udo-link" onClick={() => updateMarks(marks.slice(0, -1))} disabled={!marks.length || Boolean(busy)}>
                撤销上一点
              </button>
              <button type="button" className="udo-link" onClick={() => updateMarks([])} disabled={!marks.length || Boolean(busy)}>
                清空重标
              </button>
            </div>
          )}
        </figure>

        <div className="udo-actions">
          <div className="udo-status" role="status" data-error={Boolean(selectedScene?.error || status?.error || photoFailed) || undefined}>
            {statusMessage}
          </div>
          <div className="udo-action-buttons">
            <button
              type="button"
              className="udo-secondary"
              disabled={Boolean(busy) || !selectedScene?.ready}
              onClick={() => void runStepOperation("retake")}
            >
              {readLabel}
            </button>
            <button
              type="button"
              className="udo-primary"
              disabled={Boolean(busy) || !selectedScene?.ready || !annotateReady}
              onClick={() => void runStepOperation("check")}
            >
              {actionLabel}
            </button>
          </div>
        </div>
      </section>

      {zoom && (
        <div
          className="udo-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={zoom.title}
          ref={lightboxRef}
          onClick={closeZoom}
        >
          <div className="udo-lightbox-card" onClick={(event) => event.stopPropagation()}>
            <div className="udo-lightbox-head">
              <strong>{zoom.title}</strong>
              <button
                type="button"
                className="udo-secondary"
                ref={lightboxCloseRef}
                onClick={closeZoom}
              >
                收起
              </button>
            </div>
            {zoom.image ? (
              <div className="udo-lightbox-image">
                <LocalImage src={zoom.image} alt={zoom.title} />
              </div>
            ) : zoom.step ? (
              <div className="udo-lightbox-diagram">
                <StepThumbnail step={zoom.step} overlapIntent={overlapIntent} />
              </div>
            ) : null}
          </div>
        </div>
      )}
    </section>
  );
}
