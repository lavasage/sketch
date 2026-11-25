import { useEffect, useState } from "react";
import { findSkill } from "./course-data";
import {
  inspectSetup,
  intentOptions,
  limitSentence,
  rangeWarning,
  readGhost,
  readLevelIntent,
  roleLabel,
  intentTermLabel,
  scorePractice,
  setupGap,
  wholeLevelGaps,
  stepItems,
  writeGhost,
  writeIntent,
  type GuideLevel,
  type ScoreReport,
  type SetupReport,
} from "./practice-score";
import { basicPrimitiveCount, readSummary, writeSummary } from "./structure-summary";
import {
  goToStep,
  markStep,
  readStepProgress,
  stepUnlocked,
  writeStepProgress,
  type StepCheck,
  type StepProgress,
} from "./step-progress";

type ReadResult = { snapshot: unknown; commandId: string };

/**
 * 左栏只留一句状态：一处偏差直接写出来，多处只报数量并指到右栏回图，
 * 免得清单把固定画布撑爆。完整清单在右栏「我的回图」里。
 */
function stepStatusText(check: StepCheck): string {
  const gaps = check.gaps ?? [];
  if (gaps.length === 0) {
    return check.pending?.[0] ?? "这一步到位了。";
  }
  return gaps.length === 1 ? `还差 1 处：${gaps[0]}` : `还差 ${gaps.length} 处：${gaps[0]}`;
}

/** 一步的检查结果。作业与知识证据由外层按它归档，面板只负责显示。 */
export type StepCheckInput = {
  stepId: string;
  passed: boolean;
  commandId: string;
  gaps: string[];
  pending?: string[];
  terms?: Array<{ id: string; hit: number }>;
  score?: number;
  stars?: number;
  /** 本关每一步都过了。只有这时作业才记成整关通过，避免新的单步盖过较早的完整作品。 */
  levelPassed?: boolean;
};

/**
 * 摆放清单、目标轮廓开关、意图、分项建议，以及关卡自带 steps 时的步骤卡。
 *
 * 步骤卡是通用面板：顶部一行步次指示（序号 + 进度），下面一次只呈现当前步骤的完整
 * 标题、目标、要点与「检查这一步」。做完一步才解锁下一步；已完成的步骤可以点回去。
 * 面板不内滚：内容按固定 1920×1080 画布排版，装不下就是版面没排好。
 * 关卡没有这些字段时不挂上，原来的取景和三拍检查照旧。
 */
export function PracticeGuide({
  unitId,
  level,
  busy,
  ready,
  initialSnapshot,
  catalog,
  onRead,
  onScored,
  onStepChecked,
  onBindQuickCheck,
  onShowReceipt,
}: {
  unitId: string;
  level: GuideLevel;
  busy: boolean;
  ready: boolean;
  initialSnapshot?: unknown;
  catalog?: unknown;
  onRead: (request: { intentIds: string[]; ghostRoles?: string[] }) => Promise<ReadResult>;
  onScored: (result: ScoreReport, commandId: string) => void;
  onStepChecked?: (input: StepCheckInput) => Promise<void> | void;
  /** 全屏顶栏要能触发当前这一步的检查。 */
  onBindQuickCheck?: (fn: () => void) => void;
  /** 翻到右栏的「我的回图」，看这一次检查的实机原图与全部偏差。 */
  onShowReceipt?: () => void;
}) {
  const steps = level.steps ?? [];
  const stepIds = steps.map((step) => step.id);
  const [progress, setProgress] = useState<StepProgress>(() => readStepProgress(level.id, stepIds));
  const [setupReport, setSetupReport] = useState<SetupReport>();
  const [score, setScore] = useState<ScoreReport>();
  const groups = intentOptions(level.intents);
  const [picked, setPicked] = useState<Record<string, string>>(() => {
    const saved = readLevelIntent(level.id);
    const ids = saved?.ids ?? [];
    const next: Record<string, string> = {};
    groups.forEach((group, index) => {
      const id = ids[index];
      if (id && group.options.some((option) => option.id === id)) next[String(index)] = id;
    });
    return next;
  });
  const [ghost, setGhost] = useState(() => readGhost(level.id));
  const [summaryText, setSummaryText] = useState(() => readSummary(level.id));
  const [error, setError] = useState("");
  /** 这一步检查是否同时让整关通过（整关作业由外层归档）。 */
  const [wholePassed, setWholePassed] = useState(false);
  const stepIndex = steps.length ? Math.min(progress.current, steps.length - 1) : 0;
  const step = steps[stepIndex];
  const roles = step?.setupRoles;
  const selectedIds = groups
    .map((_, index) => picked[String(index)])
    .filter((id): id is string => Boolean(id));
  const intentsReady = groups.length === 0 || selectedIds.length === groups.length;
  const setupItems = stepItems(setupReport?.items ?? [], roles, step?.setupFields);
  const gaps = setupItems.flatMap((item) => {
    const text = setupGap(item, roleLabel(level, item.role));
    return text ? [text] : [];
  });
  const setupPassed = setupReport ? gaps.length === 0 && setupItems.length > 0 : false;
  const showSetup = Boolean(level.setup) && steps.length === 0 && (!level.adjust || !setupPassed);
  const allStepsPassed =
    steps.length > 0 && steps.every((item) => progress.checks[item.id]?.passed === true);
  /** 有 steps 时不走旧摆放段：每一步各自核对，最后一步过了再开放整套判分。 */
  const legacySetupPassed = steps.length > 0 ? allStepsPassed : setupPassed;

  function keep(next: StepProgress) {
    setProgress(next);
    writeStepProgress(level.id, next);
  }

  /**
   * 目标轮廓只有摆静物关支持：连接器按关卡白名单校验，别的关附带 `goalGhost`
   * 会被整条拒绝（「目标轮廓只能用于摆静物关卡的指定物体」）。
   * 摆静物关关掉轮廓时必须显式发空 roles 让插件清掉，省略参数会保留上一张幽灵。
   */
  const ghostCapable = level.id === "composition-00-place";

  function ghostRequest(target?: (typeof steps)[number]): { ghostRoles?: string[] } {
    if (!ghostCapable) return {};
    if (!ghost) return { ghostRoles: [] };
    return {
      ghostRoles: target?.setupRoles ?? level.setup?.objects?.map((item) => item.role) ?? [],
    };
  }

  async function readForStep(target: (typeof steps)[number]) {
    return onRead({ intentIds: selectedIds, ...ghostRequest(target) });
  }

  /** 一步一项地核对：有摆放参数的按参数，没有的按这一关的判分项。 */
  function evaluateStep(
    target: (typeof steps)[number],
    snapshot: unknown,
  ): {
    passed: boolean;
    gaps: string[];
    pending: string[];
    terms?: Array<{ id: string; hit: number }>;
    score?: number;
    stars?: number;
  } {
    const hasSetup = Boolean(
      level.setup && (level.setup.objects?.length || level.setup.camera || level.setup.light),
    );
    if (target.summary && !(target.terms?.length && level.scoring?.terms?.length)) {
      const count = basicPrimitiveCount(snapshot);
      const gaps: string[] = [];
      if (count < 1) gaps.push("还没有用来概括的新加基本体。");
      if (count > 3) gaps.push(`新加的基本体有 ${count} 个，不能超过三个。`);
      return { passed: gaps.length === 0, gaps, pending: [] };
    }
    if (target.imageCheck) {
      return {
        passed: false,
        gaps: [],
        pending: [target.pendingNote ?? "这一步要看图确认。"],
      };
    }
    if (target.terms?.length && level.scoring?.terms?.length) {
      const result = scorePractice(
        level,
        snapshot,
        initialSnapshot,
        selectedIds,
        catalog,
        target.id,
      );
      const scoped = result.terms.filter((term) => target.terms?.includes(term.id));
      const meta = (id: string) => level.scoring?.terms?.find((item) => item.id === id);
      const label = (id: string) =>
        intentTermLabel(level, id, selectedIds) ?? meta(id)?.label ?? id;
      const pending = [
        ...scoped
          .filter((term) => meta(term.id)?.imageOnly)
          .map((term) => `${label(term.id)} · 待图证`),
        ...(target.pendingNote ? [target.pendingNote] : []),
      ];
      const misses = scoped.flatMap((term) => {
        if (meta(term.id)?.imageOnly || term.hit >= 1) return [];
        const centimeters = typeof term.deltaCm === "number" ? ` · 超出 ${term.deltaCm} 厘米` : "";
        return [
          `${label(term.id)} · 命中度 ${Math.round(term.hit * 100)}%${centimeters}${term.advice ? ` · ${term.advice}` : ""}`,
        ];
      });
      setScore(result);
      return {
        passed: misses.length === 0,
        gaps: misses,
        pending,
        terms: result.terms.map((term) => ({ id: term.id, hit: term.hit })),
        score: result.score,
        stars: result.stars,
      };
    }
    // 只核这一步点名的摆放字段，不用整关摆放冒充通过。
    if (hasSetup && target.setupFields?.length) {
      const report = inspectSetup(level.setup, snapshot, {
        ...(target.setupRoles ? { roles: target.setupRoles } : {}),
        ...(target.setupFields ? { fields: target.setupFields } : {}),
      });
      const items = stepItems(report.items, target.setupRoles, target.setupFields);
      const misses = items.flatMap((item) => {
        const text = setupGap(item, roleLabel(level, item.role));
        return text ? [text] : [];
      });
      setSetupReport(report);
      return { passed: items.length > 0 && misses.length === 0, gaps: misses, pending: [] };
    }
    if (target.pendingNote) {
      return { passed: false, gaps: [], pending: [target.pendingNote] };
    }
    if (level.scoring?.terms?.length) {
      const result = scorePractice(level, snapshot, initialSnapshot, selectedIds, catalog);
      // 关卡若给这一步限定判分项，就只报这一项的偏差；没有限定就报整关。
      const scoped = target.terms?.length
        ? result.terms.filter((term) => target.terms?.includes(term.id))
        : result.terms;
      const meta = (id: string) => level.scoring?.terms?.find((item) => item.id === id);
      const label = (id: string) =>
        intentTermLabel(level, id, selectedIds) ?? meta(id)?.label ?? id;
      // 只能看图的项单独列「待图证」：不冒充通过，也不当成偏差把这一步卡住。
      const pending = scoped
        .filter((term) => meta(term.id)?.imageOnly)
        .map((term) => `${label(term.id)} · 待图证`);
      const misses = scoped.flatMap((term) => {
        if (meta(term.id)?.imageOnly || term.hit >= 1) return [];
        const centimeters = typeof term.deltaCm === "number" ? ` · 超出 ${term.deltaCm} 厘米` : "";
        return [
          `${label(term.id)} · 命中度 ${Math.round(term.hit * 100)}%${centimeters}${term.advice ? ` · ${term.advice}` : ""}`,
        ];
      });
      setScore(result);
      return {
        passed: target.terms?.length ? misses.length === 0 : result.passed,
        gaps: misses,
        pending,
        terms: result.terms.map((term) => ({ id: term.id, hit: term.hit })),
        score: result.score,
        stars: result.stars,
      };
    }
    return { passed: false, gaps: ["这一关还没有可核对的判分项。"], pending: [] };
  }

  async function checkStep() {
    if (!step) return;
    setError("");
    try {
      const read = await readForStep(step);
      const result = evaluateStep(step, read.snapshot);
      const check: StepCheck = {
        passed: result.passed,
        commandId: read.commandId,
        at: new Date().toISOString(),
        gaps: result.gaps,
        ...(result.pending.length > 0 ? { pending: result.pending } : {}),
      };
      const cachedAllPassed = steps
        .filter((item) => !item.imageCheck)
        .every((item) =>
          item.id === step.id ? result.passed : progress.checks[item.id]?.passed === true,
        );
      const wholeGaps =
        cachedAllPassed && result.passed
          ? wholeLevelGaps(level, read.snapshot, initialSnapshot, selectedIds, catalog)
          : [];
      const gaps = [...result.gaps, ...wholeGaps];
      const confirmed: StepCheck = { ...check, gaps };
      const nextProgress = markStep(progress, step.id, confirmed);
      keep(nextProgress);
      const levelPassed = cachedAllPassed && result.passed && wholeGaps.length === 0;
      setWholePassed(levelPassed);
      await onStepChecked?.({
        stepId: step.id,
        passed: result.passed,
        levelPassed,
        commandId: read.commandId,
        gaps,
        ...(result.pending.length > 0 ? { pending: result.pending } : {}),
        ...(result.terms ? { terms: result.terms } : {}),
        ...(result.score === undefined ? {} : { score: result.score }),
        ...(result.stars === undefined ? {} : { stars: result.stars }),
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "没有读到场景。");
    }
  }

  useEffect(() => {
    onBindQuickCheck?.(() => {
      void checkStep();
    });
  }, [onBindQuickCheck, step?.id]);

  async function check(kind: "setup" | "score") {
    setError("");
    try {
      const read = await onRead({ intentIds: selectedIds, ...ghostRequest() });
      if (kind === "setup" || steps.length > 0) {
        const report = inspectSetup(level.setup, read.snapshot, {
          ...(roles ? { roles } : {}),
          ...(step?.setupFields ? { fields: step.setupFields } : {}),
        });
        setSetupReport(report);
      }
      if (kind === "score" && level.scoring?.terms?.length) {
        const result = scorePractice(level, read.snapshot, initialSnapshot, selectedIds, catalog);
        setScore(result);
        onScored(result, read.commandId);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "没有读到场景。");
    }
  }

  const stepCheck = step ? progress.checks[step.id] : undefined;
  const nextIndex = stepIndex + 1;
  const canNext = stepCheck?.passed === true && nextIndex < steps.length;
  const targetObjects = roles
    ? (level.setup?.objects ?? []).filter((item) => roles.includes(item.role))
    : (level.setup?.objects ?? []);
  const showTargetList =
    (ghostCapable ? ghost : Boolean(step?.setupFields?.length)) && targetObjects.length > 0;

  return (
    <div className="practice-guide">
      {steps.length > 0 && step && (
        <div className="practice-step-panel">
          {/* 步次指示：只放序号与进度，当前步骤的完整标题在下面单独一行，永不截断。 */}
          <div className="practice-step-pager">
            <button
              type="button"
              className="practice-step-arrow"
              aria-label={
                stepIndex === 0 ? "已经是第一步" : `上一步：${steps[stepIndex - 1]?.title ?? ""}`
              }
              disabled={stepIndex === 0}
              onClick={() => keep(goToStep(progress, stepIds, stepIndex - 1))}
            >
              ‹
            </button>
            <ol className="practice-step-dots" aria-label="步次">
              {steps.map((item, index) => {
                const done = progress.checks[item.id]?.passed === true;
                const open = stepUnlocked(progress, stepIds, index);
                const current = index === stepIndex;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      className="practice-step-dot"
                      aria-current={current ? "step" : undefined}
                      aria-label={`第 ${index + 1} 步，${item.title}，${
                        done ? "已完成" : current ? "当前" : open ? "可回看" : "待解锁"
                      }`}
                      title={item.title}
                      data-state={done ? "done" : current ? "current" : open ? "open" : "locked"}
                      disabled={!open}
                      onClick={() => keep(goToStep(progress, stepIds, index))}
                    >
                      <span className="practice-step-mark" aria-hidden="true">
                        {done ? "✓" : index + 1}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
            <span className="practice-step-count">
              第 {stepIndex + 1} / {steps.length} 步
            </span>
            <details className="practice-step-all">
              <summary aria-label="展开全部步骤标题">全部步骤</summary>
              <ol>
                {steps.map((item, index) => (
                  <li key={item.id} data-current={index === stepIndex ? "true" : undefined}>
                    {index + 1}. {item.title}
                  </li>
                ))}
              </ol>
            </details>
            <button
              type="button"
              className="practice-step-arrow"
              aria-label={
                canNext ? `下一步：${steps[nextIndex]?.title ?? ""}` : "这一步到位后才能进下一步"
              }
              title={
                canNext
                  ? undefined
                  : stepCheck
                    ? "这一步还没到位，先按偏差调好"
                    : "先检查这一步，到位后才能进下一步"
              }
              disabled={!canNext}
              onClick={() => keep(goToStep(progress, stepIds, nextIndex))}
            >
              ›
            </button>
          </div>

          <div className="practice-step-card">
            <h2>{step.title}</h2>
            {step.goal && <p className="practice-step-goal">{step.goal}</p>}
            {(step.skills ?? []).length > 0 && (
              <ul className="practice-tools">
                {(step.skills ?? []).map((id) => {
                  const skill = findSkill(id);
                  return skill ? (
                    // 菜单路径悬停可见：左栏按固定画布收紧，一步一步的快捷键必须留在画布内。
                    <li key={id} title={skill.menu}>
                      <div className="practice-tool-head">
                        <strong>{skill.name}</strong>
                        <kbd className="practice-tool-keys">{skill.keys}</kbd>
                      </div>
                      {skill.menu && <span className="practice-tool-menu">{skill.menu}</span>}
                    </li>
                  ) : null;
                })}
              </ul>
            )}
            {step.summary && (
              <div className="visual-judge-box">
                <p className="visual-judge-title">直接点选你用来概括的主要基本体</p>
                <div className="visual-chip-row">
                  {["方体概括主体", "球体概括鼓肚", "圆柱概括瓶身/杆件", "圆锥概括收口"].map(
                    (chip) => {
                      const selected = summaryText.includes(chip);
                      return (
                        <button
                          key={chip}
                          type="button"
                          className="visual-chip"
                          data-selected={selected ? "true" : undefined}
                          onClick={() => {
                            const parts = summaryText
                              .split("、")
                              .map((s) => s.trim())
                              .filter(Boolean);
                            const next = selected
                              ? parts.filter((s) => s !== chip)
                              : [...parts, chip];
                            const joined = next.join("、");
                            setSummaryText(joined);
                            writeSummary(level.id, joined);
                          }}
                        >
                          {chip}
                        </button>
                      );
                    },
                  )}
                </div>
                <details className="optional-note-details">
                  <summary>随手记一句笔记（选填，不填也不影响过关）</summary>
                  <textarea
                    maxLength={200}
                    value={summaryText}
                    onChange={(event) => {
                      setSummaryText(event.currentTarget.value);
                      writeSummary(level.id, event.currentTarget.value);
                    }}
                    placeholder="可随时补充你省略了哪些细节……"
                  />
                </details>
              </div>
            )}
            {step.hint && <p className="course-note practice-step-hint">{step.hint}</p>}
            {step.pendingNote && <p className="course-note">{step.pendingNote}</p>}
            {ghostCapable && (
              <label className="practice-ghost">
                <input
                  type="checkbox"
                  checked={ghost}
                  onChange={(event) => {
                    setGhost(event.currentTarget.checked);
                    writeGhost(level.id, event.currentTarget.checked);
                  }}
                />
                显示目标轮廓
              </label>
            )}
            {showTargetList && (
              <ul className="practice-targets">
                {targetObjects.map((item) => (
                  <li key={item.role}>
                    <strong>{item.label ?? item.role}</strong>
                    {item.location ? ` · 位置 ${item.location.join(", ")}` : ""}
                    {item.dimensions ? ` · 尺寸 ${item.dimensions.join(", ")}` : ""}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="practice-step-actions">
            <button
              type="button"
              className="course-primary"
              disabled={!ready || busy || !intentsReady}
              aria-describedby="practice-check-reason"
              title={!ready ? "先到准备工具页把 Blender 连上，再查这一步。" : undefined}
              onClick={() => void checkStep()}
            >
              检查这一步
            </button>
            {stepCheck && (
              <p
                id="practice-check-reason"
                className="practice-step-status"
                role="status"
                aria-live="polite"
                data-passed={stepCheck.passed}
              >
                {stepStatusText(stepCheck)}
                {onShowReceipt && (
                  <>
                    {" "}
                    <a
                      href="#receipt"
                      onClick={(event) => {
                        event.preventDefault();
                        onShowReceipt();
                      }}
                    >
                      看实机回图
                    </a>
                  </>
                )}
              </p>
            )}
            {!stepCheck && (
              <p id="practice-check-reason" className="practice-step-status" aria-live="polite">
                {ready
                  ? "去 Blender 独立窗口做完这一步，再回来点检查。"
                  : "先把 Blender 连上并打开这一练，再检查这一步。"}
              </p>
            )}
          </div>
          {wholePassed && (
            <p className="course-note">每一步都到位了，整关作业已归档，可以进入下一关。</p>
          )}
          {step.done && stepCheck?.passed && <p className="course-note">{step.done}</p>}
        </div>
      )}

      {showSetup && level.setup && (
        <section aria-label="摆放清单">
          <h3>按参数摆放</h3>
          {ghost && (
            <ul className="practice-targets">
              {(level.setup.objects ?? []).map((item) => (
                <li key={item.role}>
                  {item.label ?? item.role}
                  {item.location ? ` · 位置 ${item.location.join(", ")}` : ""}
                  {item.dimensions ? ` · 尺寸 ${item.dimensions.join(", ")}` : ""}
                </li>
              ))}
            </ul>
          )}
          <button
            type="button"
            className="course-secondary"
            disabled={!ready || busy}
            onClick={() => void check("setup")}
          >
            检查摆放
          </button>
          {setupReport && (
            <div role="status">
              <p>{setupPassed ? "摆放都到位了。" : `还有 ${gaps.length} 项没到位。`}</p>
              {gaps.length > 0 && (
                <ul className="practice-gaps">
                  {gaps.map((gap) => (
                    <li key={gap}>{gap}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </section>
      )}

      {(!steps.length || legacySetupPassed) && intentOptions(level.intents).length > 0 && (
        <div className="practice-intents">
          {groups.map((group, index) => (
            <fieldset key={group.prompt ?? group.group ?? index}>
              <legend>{group.prompt ?? group.group}</legend>
              {group.options.map((option) => (
                <label
                  key={option.id}
                  data-selected={picked[String(index)] === option.id || undefined}
                >
                  <input
                    type="radio"
                    name={`intent-${level.id}-${index}`}
                    checked={picked[String(index)] === option.id}
                    onChange={() => {
                      const next = { ...picked, [String(index)]: option.id };
                      setPicked(next);
                      const chosen = groups.flatMap((item, itemIndex) =>
                        item.options.filter((entry) => entry.id === next[String(itemIndex)]),
                      );
                      writeIntent(unitId, level.id, chosen);
                    }}
                  />
                  <span>
                    {option.label}
                    {option.description ? ` · ${option.description}` : ""}
                  </span>
                </label>
              ))}
            </fieldset>
          ))}
        </div>
      )}

      {level.adjust && (legacySetupPassed || !level.setup) && (
        <section aria-label="微调">
          <h3>微调</h3>
          {level.goal && <p>{level.goal}</p>}
          <ul className="practice-limits">
            {Object.entries(level.adjust.limits ?? {}).map(([role, limit]) => (
              <li key={role}>{limitSentence(roleLabel(level, role), limit)}</li>
            ))}
          </ul>
        </section>
      )}

      {/* 有关卡的步骤卡时，整关核对就在「检查这一步」里做，不再另放一个整关检查按钮。 */}
      {steps.length === 0 && level.scoring?.terms?.length ? (
        <section aria-label="检查">
          <button
            type="button"
            className="course-primary"
            disabled={
              !ready || busy || !intentsReady || (Boolean(level.setup) && !legacySetupPassed)
            }
            onClick={() => void check("score")}
          >
            检查
          </button>
          {score && (
            <div role="status">
              <p>
                {score.passed
                  ? level.imageNotes?.length
                    ? "判分过了。下面这几项要看图。"
                    : "这一步做到了。"
                  : "还没做到。"}
              </p>
              <ul className="practice-advice">
                {(score.adjust?.issues ?? []).map((issue) => (
                  <li key={`${issue.role}-${issue.code}`}>
                    {rangeWarning(issue, roleLabel(level, issue.role))}
                  </li>
                ))}
                {score.terms.map((term) => {
                  const meta = level.scoring?.terms?.find((item) => item.id === term.id);
                  const label =
                    intentTermLabel(level, term.id, selectedIds) ?? meta?.label ?? term.id;
                  // 只能看图的项不按命中度报成通过，明确写「待图证」。
                  if (meta?.imageOnly) return <li key={term.id}>{label} · 待图证</li>;
                  return (
                    <li key={term.id}>
                      {label} · {Math.round(term.hit * 100)}%
                      {typeof term.deltaCm === "number" && term.hit < 1
                        ? ` · 超出 ${term.deltaCm} 厘米`
                        : ""}
                      {term.advice ? ` · ${term.advice}` : ""}
                    </li>
                  );
                })}
                {(level.imageNotes ?? []).map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            </div>
          )}
        </section>
      ) : null}
      {error && (
        <p className="unit-feedback" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
