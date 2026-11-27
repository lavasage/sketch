import { drawingStages, imageForCourseImage } from "./course-data";

export function StillLife({ stageIndex }: { stageIndex: number }) {
  // 新画纸和旧进度都从清单里的起稿图开始。
  const outline = drawingStages[1]!;
  const stage = drawingStages[Math.max(stageIndex, 1)];
  const drawing = stage?.image ? stage : outline;

  return (
    <figure className="still-life">
      <img
        className="still-life-image"
        src={imageForCourseImage(drawing.image)}
        alt={`静物素描 · 当前阶段：${drawing.title}`}
      />
    </figure>
  );
}
