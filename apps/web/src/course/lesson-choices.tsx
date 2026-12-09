type Answer = { choice: number; checked: boolean };

export function readLessonAnswer(key: string): Answer | undefined {
  try {
    const { choice, checked } = JSON.parse(window.localStorage.getItem(key) ?? "null") ?? {};
    if (typeof choice === "number" && typeof checked === "boolean") return { choice, checked };
  } catch {
    // 存储不可用或记录损坏时，从未作答状态开始。
  }
}

export function writeLessonAnswer(key: string, answer: Answer | undefined) {
  try {
    if (answer) window.localStorage.setItem(key, JSON.stringify(answer));
    else window.localStorage.removeItem(key);
  } catch {
    // 存储不可用时仍可完成当次作答。
  }
}

export function LessonChoices({
  name,
  options,
  choice,
  locked,
  correct,
  onChoose,
  lecture = false,
  plain = false,
}: {
  name: string;
  options: readonly string[];
  choice: number | undefined;
  locked?: boolean | undefined;
  correct?: number | undefined;
  onChoose: (index: number, option: string) => void;
  lecture?: boolean;
  plain?: boolean;
}) {
  return options.map((option, index) => {
    const selected = choice === index;
    const right = correct === index;
    return (
      <label
        className={lecture ? "lecture-choice" : undefined}
        key={option}
        data-selected={lecture ? selected : selected || undefined}
      >
        <input
          type="radio"
          name={name}
          checked={selected}
          disabled={locked}
          onChange={() => {
            if (!locked) onChoose(index, option);
          }}
        />
        {plain ? option : <span>{option}</span>}
        {locked && correct !== undefined && (selected || right) && (
          <small className="choice-result" data-correct={right || undefined}>
            {right ? "正确答案" : "你的选择"}
          </small>
        )}
      </label>
    );
  });
}
