/** The native checked state records the learner's answer, even when another option is correct. */
export function ChoiceResult({
  index,
  chosen,
  correct,
}: {
  index: number;
  chosen: number | undefined;
  correct: number;
}) {
  if (index !== chosen && index !== correct) return null;
  return (
    <small className="choice-result" data-correct={index === correct || undefined}>
      {index === correct ? "正确答案" : "你的选择"}
    </small>
  );
}
