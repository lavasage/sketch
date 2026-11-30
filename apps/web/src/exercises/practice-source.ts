/** 练习副本从哪来。预置台面不写成学生自己的作品。 */

import type { AttemptView } from "../../../../services/local-connector/src/protocol";

export type PracticeSource = NonNullable<AttemptView["practiceSource"]>;

export function asPracticeSource(value: unknown): PracticeSource | undefined {
  if (value === "preset" || value === "composition" || value === "previous-lesson") return value;
  return undefined;
}

export function practiceSourceLabel(source: PracticeSource | undefined): string {
  if (source === "previous-lesson") return "承接上一关作品";
  if (source === "composition") return "承接构图作品";
  if (source === "preset") return "预置示范起点";
  return "";
}
