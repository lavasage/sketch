import { useState } from "react";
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

const prompts: Record<string, string> = {
  构图重心: "第一眼落在哪里？哪一边的留白把视线引向那里？",
  主辅光比: "辅光改变前后，背光面哪一处更容易辨认？",
  糙度对比: "互换糙度前后，哪件静物的亮斑变宽了？",
  前后虚实: "哪一层最清楚？另一层模糊后，主角有了什么变化？",
};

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
  const [dimension, setDimension] = useState("");
  if (step !== "theme" && step !== "contrast" && step !== "submit") return null;
  const card = themes.themes.find(item => item.name === draft.selection);
  return (
    <section className="udo-notebook" aria-label="我的创作手记">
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
      )}
      <div className="udo-creation-sheet">
        <label className="udo-reflection">
          <span>{step === "submit" ? "创作手记" : "观察手记（选填）"}</span>
          <input
            disabled={disabled}
            maxLength={600}
            value={draft.reflection}
            placeholder="我改了什么？前后两幅中，我更喜欢哪一处？"
            onChange={event => onEdit({ ...draft, reflection: event.target.value })}
          />
        </label>
        <label>
          手记灵感
          <select value={dimension} onChange={event => setDimension(event.target.value)}>
            <option value="">自由书写</option>
            {Object.keys(prompts).map(label => <option key={label}>{label}</option>)}
          </select>
        </label>
      </div>
      {dimension && <p className="udo-note-prompt">{prompts[dimension]}</p>}
    </section>
  );
}
