import { randomUUID } from "node:crypto";
import { ProtocolError, fail, isUuid } from "../protocol.ts";
import { clearedUnits, latestCheck, unitTitles, type UnitId } from "../practice/plan.ts";
import { cards, menu, nativeGuide } from "../practice/catalog.ts";
import { createOrReuseAttempt } from "./attempts.ts";
import { enqueueCommand } from "./commands.ts";
import { setActiveGuide } from "./active-guide.ts";
import { gradeScene } from "./homework-score.ts";
import { annotationLabels, archiveHomework } from "./media.ts";
import { attemptForSlot, resolveLesson } from "./lessons.ts";
import { attemptState } from "./status.ts";
import type { HomeworkRecord } from "../store.ts";
import type { ConnectorContext } from "./types.ts";

type Job = { id: string; index: number; choice: number; creation?: unknown };
type State = {
  session: string; epoch: number; revision: string; guide: string;
  index: number; choice: number; message: string; busy: Job | null;
  frame: string | null; request: string;
};
const states = new WeakMap<ConnectorContext, State>();

function current(ctx: ConnectorContext, session: string) {
  let state = states.get(ctx);
  if (!state || state.session !== session || state.epoch !== ctx.progressRevision) {
    state = { session, epoch: ctx.progressRevision, revision: randomUUID(), guide: "",
      index: -1, choice: 0, message: "", busy: null, frame: null, request: "" };
    states.set(ctx, state);
  }
  return state;
}

function select(ctx: ConnectorContext, s: State, index: number, choice: number) {
  setActiveGuide(ctx, nativeGuide(index, choice));
  s.index = index;
  s.choice = choice;
  s.guide = ctx.activeGuide!.revision;
  s.frame = null;
  s.message = "";
}

async function save(ctx: ConnectorContext, s: State, job: Job, marks?: unknown) {
  const data = ctx.store.read();
  const command = data.commands[job.id]!;
  const attempt = data.attempts[command.attemptId]!;
  const { lessonId, stepId } = cards[job.index]!.step;
  const frame = attempt.frames.find(item => item.commandId === job.id);
  if (annotationLabels(lessonId, stepId) && !marks) {
    if (!frame?.annotationRegions) fail(409, "annotation_frame_expired", "没有拍到可标记的画面，请调整视角后重拍。");
    s.frame = job.id;
    s.message = "画面已就绪";
    return;
  }
  const grade = lessonId === "creation-01" ? undefined : gradeScene(data, attempt, command, lessonId);
  if (!grade && lessonId !== "creation-01") fail(409, "invalid_request", "缺少这一步的判分依据，请重新打开练习。");
  const { view, record } = await archiveHomework(ctx, attempt, {
    homeworkId: job.id, commandId: job.id, lessonId, stepId,
    score: grade?.score ?? 0, passed: grade?.passed ?? true,
    ...(grade?.stars != null ? { stars: grade.stars } : {}),
    ...(grade?.terms ? { terms: grade.terms } : {}),
    ...(marks ? { annotation: { frameId: frame?.frameId, marks } } : {}),
    creation: job.creation,
  });
  s.frame = null;
  if (marks) ctx.nativeStep = { session: s.session, revision: s.request, lessonId, stepId };
  s.message = feedback(record ?? ctx.store.read().homework[String(view.homeworkId)]!);
}

function needsPoint(ctx: ConnectorContext, lessonId?: string) {
  if (lessonId !== "light-04-kinds") return false;
  const attempt = attemptForSlot(ctx, resolveLesson(ctx, lessonId).slot);
  return !Object.values(ctx.store.read().homework).reverse()
    .find(row => row.attemptId === attempt?.attemptId && row.lessonId === lessonId)?.pointShadowCommandId;
}

function feedback({ passed, terms, lessonId, stepId, commandId, pointShadowCommandId }: HomeworkRecord) {
  if (pointShadowCommandId === commandId) return "点光已记录 · 请切换到面光";
  if (passed) return stepId === "submit" ? "作品已存入画册" : "已通过";
  const miss = terms?.find(term => term.hit < 1);
  const advice = miss?.advice || (miss?.label ? "再调整一下「" + miss.label + "」" :
    lessonId === "studio-02-identify" && stepId === "select" ? "请先在台上点选一件静物。" : "请按本步提示调整后再检查。");
  return "未通过 · " + advice;
}

export function showWebResult(ctx: ConnectorContext, record: HomeworkRecord) {
  const s = states.get(ctx);
  if (!s || s.busy || s.guide !== ctx.activeGuide?.revision || s.epoch !== ctx.progressRevision) return;
  const step = cards[s.index]?.step;
  if (!step || step.lessonId !== record.lessonId || step.stepId !== record.stepId ||
      ctx.store.read().commands[record.commandId]?.extensionSession !== s.session) return;
  s.message = feedback(record);
  s.frame = null;
  s.revision = randomUUID();
}

async function complete(ctx: ConnectorContext, s: State) {
  const job = s.busy;
  if (!job) return;
  const cmd = ctx.store.read().commands[job.id];
  if (cmd && (cmd.state === "queued" || cmd.state === "running")) return;
  s.busy = null;
  s.revision = randomUUID();
  if (!cmd || cmd.state === "failed" || cmd.extensionSession !== s.session) {
    s.message = cmd?.error?.message ?? "练习已切换，请重新打开。";
    return;
  }
  const { lessonId, stepId } = cards[job.index]!.step;
  ctx.nativeStep = { session: s.session, revision: job.id, lessonId, stepId,
    ...(cmd.type === "open_exercise" ? { unit: cards[job.index]!.step.unit, index: cards[job.index]!.stepNumber - 1 } : {}) };
  if (cmd.type === "open_exercise") select(ctx, s, job.index, job.choice);
  else await save(ctx, s, job);
}

export function practiceAccess(history: readonly Pick<HomeworkRecord, "attemptId" | "lessonId" | "stepId" | "passed" | "creation">[], current = -1) {
  const cleared = clearedUnits(history);
  const graduated = history.some(row => row.lessonId === "creation-01" && row.stepId === "submit" && row.passed &&
    row.creation?.files && row.creation.reflection?.trim());
  if (graduated) cleared.add("creation");
  const order = Object.keys(unitTitles) as UnitId[];
  const pending = order.find(unit => !cleared.has(unit));
  const free = !pending;
  const unit = cards[current]?.step.unit ?? order[0]!;
  const rows = [...history].reverse();
  const limits: Record<string, number> = {};
  let canAdvance = free;
  const available = cards.map(({ step, stepNumber, totalSteps }, index) => {
    const id = step.unit;
    const passed = free || latestCheck(rows, step.lessonId, step.stepId)?.passed;
    if (index === current) canAdvance = !!passed;
    limits[id] ??= totalSteps - 1;
    if (!passed) limits[id] = Math.min(limits[id]!, stepNumber - 1);
    return free || (id === unit && order.indexOf(id) <= order.indexOf(pending!) && stepNumber - 1 <= limits[id]!);
  });
  const last = cards[current]?.stepNumber === cards[current]?.totalSteps;
  const returnUnit = !free && current >= 0 && last && canAdvance && available[current] ? unit : undefined;
  return { available, canAdvance, returnUnit, pending, free, limits, cleared: [...cleared] };
}

async function start(ctx: ConnectorContext, s: State, action: Record<string, unknown>) {
  const { kind, index, choice = 0 } = action;
  if (typeof index !== "number" || !Number.isInteger(index) || !cards[index] ||
      typeof choice !== "number" || !Number.isInteger(choice) ||
      (choice !== 0 && !cards[index]!.choices[choice])) fail(400, "invalid_request", "请选择有效的练习。");
  const { step: { lessonId, stepId }, choices } = cards[index]!;
  if (kind !== "open" && index !== s.index) fail(409, "invalid_request", "步骤已变，请重新选择。");
  if (kind === "choose") {
    const option = choices[choice];
    if (!option || choice === s.choice) return;
    select(ctx, s, index, choice);
    ctx.nativeStep = { session: s.session, revision: s.request, lessonId, stepId, choiceId: option.id };
    return;
  }
  const id = randomUUID();
  if (kind === "open") {
    const target = cards[index]!.step.unit;
    const { available, pending } = practiceAccess(Object.values(ctx.store.read().homework), s.index);
    if (!available[index]) {
      if (pending && cards.findIndex(card => card.step.unit === pending) < index && target !== pending)
        fail(409, "invalid_request", "请先通过「" + unitTitles[pending] + "」的实操。");
      if (target !== (cards[s.index]?.step.unit ?? "studio")) fail(409, "invalid_request", "请回网页进入其他单元。");
      fail(409, "invalid_request", "请先检查并通过前面的步骤。");
    }
    const ref = await createOrReuseAttempt(ctx, s.session, { requestId: randomUUID(), templateId: "light", lessonId });
    await enqueueCommand(ctx, ctx.store.read().attempts[ref.attemptId]!, { commandId: id, type: "open_exercise", lessonId });
    s.busy = { id, index, choice };
    s.message = "正在打开练习…";
    return;
  }
  const attempt = attemptForSlot(ctx, resolveLesson(ctx, lessonId).slot);
  if (!attempt || attemptState(ctx, attempt) !== "connected")
    fail(409, "attempt_not_connected", "请在「课堂」中重新打开这一步。");
  if (kind === "mark" && s.frame && action["frame"] === s.frame && Array.isArray(action["marks"])) {
    return save(ctx, s, { id: s.frame, index, choice }, action["marks"]);
  }
  if (kind !== "check") fail(400, "invalid_request", "请重新选择练习操作。");
  const creation = action["creation"];
  if (lessonId === "creation-01") {
    const input = creation as Record<string, unknown> | undefined;
    if (typeof input?.theme !== "string" || !input.theme.trim()) fail(400, "creation_adjustment", "请先填写主题。");
    if (typeof input.title !== "string" || !input.title.trim()) fail(400, "creation_adjustment", "请为作品命名。");
    if (typeof input.reflection !== "string" || !input.reflection.trim()) fail(400, "creation_adjustment", "请写一句作品自评。");
  }
  await enqueueCommand(ctx, attempt, { commandId: id, type: "read_scene", lessonId, stepId, intentId: choices[s.choice]?.intent });
  s.busy = { id, index, choice: s.choice, creation };
  s.frame = null;
  s.message = stepId === "submit" ? "正在保存作品…" : needsPoint(ctx, lessonId) ? "正在记录点光…" : "正在检查…";
}

// Called inside the selected window's serialized poll. Never wait for a receipt
// here: it arrives on a later request through the same queue.
export async function nativePractice(ctx: ConnectorContext, session: string, raw: unknown) {
  if (!raw || typeof raw !== "object") return {};
  const input = raw as Record<string, unknown>;
  const s = current(ctx, session);
  const action = input.action as Record<string, unknown> | undefined;
  try {
    await complete(ctx, s);
    if (!s.busy && s.guide !== (ctx.activeGuide?.revision ?? "")) {
      const guide = ctx.activeGuide?.guide;
      const index = cards.findIndex(c => c.unitTitle === guide?.unitTitle && c.stepNumber === guide.stepNumber);
      if (index >= 0) select(ctx, s, index, Math.max(0, cards[index]!.choices.findIndex(c => c.label === guide?.styleLabel)));
      else { s.index = -1; s.guide = ctx.activeGuide?.revision ?? ""; s.message = ""; s.frame = null; }
      s.revision = randomUUID();
    }
    if (action && isUuid(action.id) && action.id !== s.request) {
      s.request = action.id;
      if (!s.busy && action.revision === s.revision) {
        s.revision = randomUUID();
        await start(ctx, s, action);
      }
    }
  } catch (error) {
    s.revision = randomUUID();
    s.message = error instanceof ProtocolError ? error.message : "操作未完成，请重新打开这一步。";
    if (!(error instanceof ProtocolError)) console.error(error);
  }
  if (input.revision === s.revision && !action && input.menu) return {};
  const { revision, index, choice, message, frame, request } = s;
  const { available, canAdvance, returnUnit, free } = practiceAccess(Object.values(ctx.store.read().homework), index);
  return { practice: { recordPoint: needsPoint(ctx, cards[index]?.step.lessonId), available, canAdvance, free, returnUnit: returnUnit ?? null, revision, index, choice, message, frame, request, busy: !!s.busy,
    ...(!input.menu ? { menu } : {}) } };
}
