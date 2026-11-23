import { readPredict, savePredictFirst } from "./journal";

/** 光影实练里的影子方向。和课件「看」分开存，键仍用单元 id。 */
const UNIT_ID = "light";
const REVEALED_KEY = "sketch.light.shadow-revealed";

const OPTIONS = ["往画面前方", "往画面深处"] as const;

export type ShadowDirection = "front" | "back";

function storage(): Storage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

export function readShadowPrediction(): ShadowDirection | undefined {
  const saved = readPredict(UNIT_ID);
  if (saved?.choice === 0) return "front";
  if (saved?.choice === 1) return "back";
  return undefined;
}

/** 只留第一次。刷新、换页后再选，仍是当初那一项。 */
export function saveShadowPrediction(choice: ShadowDirection): ShadowDirection {
  const index = choice === "front" ? 0 : 1;
  const saved = savePredictFirst(UNIT_ID, index, OPTIONS[index]);
  return saved.choice === 1 ? "back" : "front";
}

export function shadowResultRevealed(): boolean {
  return storage()?.getItem(REVEALED_KEY) === "1";
}

/** 过关后记下「结果已经对照过」，刷新和「比」还能读到同一句。 */
export function markShadowResultRevealed(): void {
  try {
    storage()?.setItem(REVEALED_KEY, "1");
  } catch {
    // 写不进时当次页面仍能显示。
  }
}

export function shadowPredictionSentence(choice: ShadowDirection): string {
  return choice === "front"
    ? "你的预测和实练结果一致：主光往后，影子伸向画面前方。"
    : "回看刚才的变化：主光往后，影子却伸向画面前方。投影朝远离光源的方向延伸。";
}

/** 「比」页：过关后用对照句；只猜过还没过关，就只回显猜的方向。 */
export function shadowCompareLine(passed: boolean): string | undefined {
  const choice = readShadowPrediction();
  if (!choice) return undefined;
  if (passed || shadowResultRevealed()) return shadowPredictionSentence(choice);
  return `你当时猜：${OPTIONS[choice === "front" ? 0 : 1]}。`;
}
