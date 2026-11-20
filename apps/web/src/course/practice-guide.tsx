import { useState } from "react";
import { findSkill } from "./course-data";
import {
  inspectSetup,
  intentOptions,
  limitSentence,
  rangeWarning,
  readGhost,
  readLevelIntent,
  roleLabel,
  scorePractice,
  setupGap,
  stepItems,
  writeGhost,
  writeIntent,
  type GuideLevel,
  type ScoreReport,
  type SetupReport,
} from "./practice-score";

type ReadResult = { snapshot: unknown; commandId: string };

/**
 * 摆放清单、目标轮廓开关、意图、分项建议，以及关卡自带 steps 时的步骤卡。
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
}: {
  unitId: string;
  level: GuideLevel;
  busy: boolean;
  ready: boolean;
  initialSnapshot?: unknown;
  catalog?: unknown;
  onRead: (request: { intentIds: string[]; ghostRoles?: string[] }) => Promise<ReadResult>;
  onScored: (result: ScoreReport, commandId: string) => void;
}) {
  const steps = level.steps ?? [];
  const [stepIndex, setStepIndex] = useState(0);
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
  const [error, setError] = useState("");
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
  const showSetup = Boolean(level.setup) && (!level.adjust || !setupPassed || steps.length > 0);

  async function check(kind: "setup" | "score") {
    setError("");
    try {
      const ghostRoles = ghost
        ? (roles ?? level.setup?.objects?.map((item) => item.role) ?? [])
        : [];
      const read = await onRead({
        intentIds: selectedIds,
        ...(level.setup || step?.ghost ? { ghostRoles } : {}),
      });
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

  return (
    <div className="practice-guide">
      {steps.length > 0 && step && (
        <div className="practice-step">
          <p className="practice-kicker">
            步骤 {stepIndex + 1} / {steps.length}
          </p>
          <h2>{step.title}</h2>
          {step.goal && <p>{step.goal}</p>}
          {step.hint && <p className="course-note">{step.hint}</p>}
          <ul className="practice-tools">
            {(step.skills ?? []).map((id) => {
              const skill = findSkill(id);
              return skill ? (
                <li key={id}>
                  <strong>{skill.name}</strong>
                  <span>{skill.keys}</span>
                </li>
              ) : null;
            })}
          </ul>
        </div>
      )}

      {(level.setup || step?.ghost) && (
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

      {showSetup && level.setup && (
        <section aria-label="摆放清单">
          <h3>按参数摆放</h3>
          {ghost && (
            <ul className="practice-targets">
              {(roles
                ? (level.setup.objects ?? []).filter((item) => roles.includes(item.role))
                : (level.setup.objects ?? [])
              ).map((item) => (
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
          {steps.length > 0 && (
            <div className="practice-step-nav">
              <button
                type="button"
                className="course-secondary"
                disabled={stepIndex === 0}
                onClick={() => setStepIndex((index) => index - 1)}
              >
                上一步
              </button>
              <button
                type="button"
                className="course-primary"
                disabled={!setupPassed || stepIndex >= steps.length - 1}
                onClick={() => setStepIndex((index) => index + 1)}
              >
                下一步
              </button>
            </div>
          )}
          {step?.done && setupPassed && <p>{step.done}</p>}
        </section>
      )}

      {(!steps.length || setupPassed) && intentOptions(level.intents).length > 0 && (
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

      {level.adjust && (setupPassed || !level.setup) && (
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

      {level.scoring?.terms?.length ? (
        <section aria-label="检查">
          <button
            type="button"
            className="course-primary"
            disabled={
              !ready ||
              busy ||
              !intentsReady ||
              (Boolean(level.setup) && !setupPassed && steps.length === 0)
            }
            onClick={() => void check("score")}
          >
            检查
          </button>
          {score && (
            <div role="status">
              <p>{score.passed ? "这一步做到了。" : "还没做到。"}</p>
              <ul className="practice-advice">
                {(score.adjust?.issues ?? []).map((issue) => (
                  <li key={`${issue.role}-${issue.code}`}>
                    {rangeWarning(issue, roleLabel(level, issue.role))}
                  </li>
                ))}
                {score.terms.map((term) => {
                  const label =
                    level.scoring?.terms?.find((item) => item.id === term.id)?.label ?? term.id;
                  return (
                    <li key={term.id}>
                      {label} · {Math.round(term.hit * 100)}%
                      {term.advice ? ` · ${term.advice}` : ""}
                    </li>
                  );
                })}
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
