import { fail, type AnnotationRegions, type FrameAnnotation } from "../protocol.ts";

const lightMarks = ["亮面", "灰面", "暗面", "投影"] as const;
const spaceMarks = ["前景", "中景", "后景"] as const;

export function annotationLabels(lessonId?: string, stepId?: string): readonly string[] | undefined {
  if (lessonId === "light-04-three-planes" && stepId === "mark-planes") return lightMarks;
  if (lessonId === "space-04-mark-layers" && stepId === lessonId) return spaceMarks;
  return undefined;
}

export function missingLabels(regions: AnnotationRegions | undefined, labels: readonly string[]): string[] {
  return labels.filter((_, index) => !regions?.tiles.includes(String(index + 1)));
}

export function validateMarkRegions(
  regions: AnnotationRegions, labels: readonly string[], marks: FrameAnnotation["marks"],
): void {
  const points = labels.map((label) => {
    const kind = label === "投影" ? "rect" : "point";
    const mark = marks.find((item) => item.label === label && item.kind === kind);
    if (!mark || marks.length !== labels.length) {
      fail(422, "annotation_adjustment", `请对应画面标完「${labels.join("、")}」。`);
    }
    const [x, y] = mark.at;
    return mark.size ? [x + mark.size[0] / 2, y + mark.size[1] / 2] : [x, y];
  });
  const misplaced = labels.filter((_, index) => {
    const [x = 0, y = 0] = points[index] ?? [];
    if (points.slice(0, index).some(([px, py]) => Math.hypot(x - (px ?? 0), y - (py ?? 0)) < 0.03)) {
      fail(422, "annotation_adjustment", "有几处标记叠在一起。请分别点在对应的面或静物中央。");
    }
    const column = Math.min(regions.columns - 1, Math.floor(x * regions.columns));
    const row = Math.min(regions.rows - 1, Math.floor(y * regions.rows));
    return regions.tiles[row * regions.columns + column] !== String(index + 1);
  });
  if (misplaced.length) {
    fail(422, "annotation_adjustment", `「${misplaced.join("、")}」位置还需调整。点下方标签，再点对应区域中央。`);
  }
}
