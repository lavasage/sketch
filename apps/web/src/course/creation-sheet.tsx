import themes from "../../../../docs/design/course/style-themes.json";

import { CREATION_ASSESSMENTS } from "../../../../services/local-connector/src/protocol";
export type CreationDraft = { selection: string; custom: string; reflection: string; selfAssessment: string[] };

export function creationSubmission(step: string, draft: CreationDraft, savedTheme: string, earlierStepsDone: boolean) {
  const theme = (step === "theme" ? (draft.selection === "custom" ? draft.custom : draft.selection) : savedTheme).trim();
  if (!theme) throw new Error("请在第 1 步选择或自拟主题，再点「完成这一步（打勾）」。");
  if (step !== "submit") return { theme };
  if (!earlierStepsDone) throw new Error("请先完成这份作品的前三步，再提交结业作品。");
  if (!draft.selfAssessment.length) throw new Error("请至少勾选一项素描自评。");
  const reflection = draft.reflection.trim();
  if (!reflection) throw new Error("请写一句话说明你做了什么，让画面更贴切你选择的主题。");
  return { theme, reflection, selfAssessment: draft.selfAssessment };
}

export function restoreDraft(attemptId: string, theme = "", reflection = "", selfAssessment: string[] = []): CreationDraft {
  try {
    const raw = localStorage.getItem(`sketch.do.creation.${attemptId}`);
    if (raw) {
      const draft = JSON.parse(raw) as Partial<CreationDraft>;
      if (
        typeof draft.selection === "string" &&
        typeof draft.custom === "string" &&
        typeof draft.reflection === "string"
      )
        return {
          selection: draft.selection, custom: draft.custom, reflection: draft.reflection,
          selfAssessment: Array.isArray(draft.selfAssessment)
            ? CREATION_ASSESSMENTS.filter(label => draft.selfAssessment!.includes(label)) : selfAssessment,
        };
    }
  } catch {
    // 仍可从本次作品上次保存的题目和落款继续。
  }
  const known = themes.themes.some((item) => item.name === theme);
  return { selection: known || !theme ? theme : "custom", custom: known ? "" : theme, reflection, selfAssessment };
}

export function CreationSheet({
  step,
  draft,
  disabled,
  onEdit,
}: {
  step: string;
  draft: CreationDraft;
  disabled: boolean;
  onEdit: (draft: CreationDraft) => void;
}) {
  if (step !== "theme" && step !== "submit") return null;
  const card = themes.themes.find(item => item.name === draft.selection);
  return (
    <section aria-label="我的创作手记">
      {step === "theme" && (
        <div className="udo-creation-sheet">
          <label>
            创作主题
            <select
              disabled={disabled}
              value={draft.selection}
              onChange={(event) => onEdit({ ...draft, selection: event.target.value })}
            >
              <option value="">选择一个题目</option>
              {["形容词", "动词", "心情", "时间"].map((category) => (
                <optgroup label={category} key={category}>
                  {themes.themes
                    .filter((item) => item.category === category)
                    .map((item) => (
                      <option key={item.id} value={item.name}>
                        {item.name}
                      </option>
                    ))}
                </optgroup>
              ))}
              <option value="custom">自拟主题</option>
            </select>
          </label>
          {draft.selection === "custom" ? (
            <label>
              自拟主题
              <input
                disabled={disabled}
                maxLength={120}
                value={draft.custom}
                placeholder="给你的静物取个名字"
                onChange={(event) => onEdit({ ...draft, custom: event.target.value })}
              />
            </label>
          ) : card ? (
            <span>{card.hint}</span>
          ) : null}
        </div>
      )}
      {step === "submit" && (
        <>
          <div className="udo-assessment" role="group" aria-label="素描自评">
            <strong>素描自评</strong>
            {CREATION_ASSESSMENTS.map(label => (
              <label key={label}>
                <input type="checkbox" disabled={disabled} checked={draft.selfAssessment.includes(label)}
                  onChange={event => onEdit({ ...draft, selfAssessment: event.target.checked
                    ? [...draft.selfAssessment, label] : draft.selfAssessment.filter(item => item !== label) })} />
                {label}
              </label>
            ))}
          </div>
          <div className="udo-creation-sheet">
            <label className="udo-reflection">
              <span>创作说明（必填）</span>
              <input required disabled={disabled} maxLength={600} value={draft.reflection}
                aria-label="写一句话说明你做了什么，让画面更贴切你选择的主题"
                placeholder="写一句话说明你做了什么，让画面更贴切你选择的主题"
                onChange={event => onEdit({ ...draft, reflection: event.target.value })} />
            </label>
          </div>
        </>
      )}
    </section>
  );
}
