import themes from "../../../../docs/design/course/style-themes.json";

export type CreationDraft = { selection: string; custom: string; reflection: string };

export function creationTheme(draft: CreationDraft) {
  return (draft.selection === "custom" ? draft.custom : draft.selection).trim();
}

export function restoreDraft(attemptId: string, theme = "", reflection = ""): CreationDraft {
  try {
    const raw = localStorage.getItem(`sketch.do.creation.${attemptId}`);
    if (raw) {
      const draft = JSON.parse(raw) as Partial<CreationDraft>;
      if (
        typeof draft.selection === "string" &&
        typeof draft.custom === "string" &&
        typeof draft.reflection === "string"
      )
        return draft as CreationDraft;
    }
  } catch {
    // 仍可从本次作品上次保存的题目和落款继续。
  }
  const known = themes.themes.some((item) => item.name === theme);
  return { selection: known || !theme ? theme : "custom", custom: known ? "" : theme, reflection };
}

export function CreationSheet({
  step,
  draft,
  theme,
  disabled,
  onEdit,
}: {
  step: string;
  draft: CreationDraft;
  theme: string;
  disabled: boolean;
  onEdit: (draft: CreationDraft) => void;
}) {
  if (step === "theme") {
    const card = themes.themes.find((item) => item.name === draft.selection);
    return (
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
            <option value="custom">自定义</option>
          </select>
        </label>
        {draft.selection === "custom" ? (
          <label>
            作品题目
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
    );
  }
  if (step === "submit") {
    return (
      <div className="udo-creation-sheet">
        <label className="udo-reflection">
          <span title={theme}>{theme ? `《${theme}》的创作手记` : "创作手记"}</span>
          <input
            disabled={disabled}
            maxLength={600}
            value={draft.reflection}
            placeholder="我把哪一处改成了什么？这样画面有了怎样的变化？"
            onChange={(event) => onEdit({ ...draft, reflection: event.target.value })}
          />
        </label>
      </div>
    );
  }
  return null;
}
