import { useId } from "react";
import { drawingStages, imageForCourseImage } from "./course-data";

/**
 * 同一组静物贯穿全课。画纸的完成度就是进度：
 * 起稿 → 结构 → 明暗 → 空间 → 完成，阶段全部来自 course.manifest.json。
 * 阶段图由 P0-33 用统一静物渲染，清单给了 image 就用真图，没给才回落到内置 SVG 线稿。
 */
export function StillLife({
  stageIndex,
  compact = false,
}: {
  stageIndex: number;
  compact?: boolean;
}) {
  const uid = useId().replace(/:/g, "");
  const hatch = `hatch-${uid}`;
  const dense = `dense-${uid}`;
  // 起稿是基线：即使还没有完成任何单元，画纸上也有这组静物的淡线稿。
  const displayIndex = Math.max(stageIndex, 1);
  const stage = drawingStages[displayIndex] ?? drawingStages[1];
  const stageImage = stage && "image" in stage ? stage.image : undefined;
  const imageUrl = imageForCourseImage(stageImage);
  const outline = true;
  const structure = stageIndex >= 2;
  const value = stageIndex >= 3;
  const space = stageIndex >= 4;
  const finish = stageIndex >= 5;

  return (
    <figure className={`still-life${compact ? " still-life-compact" : ""}`}>
      {imageUrl ? (
        <img
          className="still-life-image"
          src={imageUrl}
          alt={`静物素描 · 当前阶段：${stage?.title}`}
        />
      ) : (
        <svg viewBox="0 0 640 420" role="img" aria-label={`静物素描 · 当前阶段：${stage?.title}`}>
          <defs>
            <pattern
              id={hatch}
              width="8"
              height="8"
              patternTransform="rotate(45)"
              patternUnits="userSpaceOnUse"
            >
              <path d="M0 0V8" stroke="var(--pencil-hb)" strokeWidth="1.5" />
            </pattern>
            <pattern
              id={dense}
              width="5"
              height="5"
              patternTransform="rotate(45)"
              patternUnits="userSpaceOnUse"
            >
              <path d="M0 0V5" stroke="var(--pencil-2b)" strokeWidth="1.5" />
            </pattern>
          </defs>

          {space && <rect x="34" y="28" width="572" height="348" fill="var(--paper-shade)" />}
          <path d="M34 322C190 314 448 314 606 322" className="still-table" />

          {outline && (
            <g className="still-forms" fill="none" stroke="var(--pencil-8b)" strokeWidth="1.8">
              <path d="M128 314V178l106-24v136z M128 178l72-34 106 10-72 26z M234 154v136l72-26V144z" />
              <path d="M366 315c-34 6-58-18-58-52 0-36 25-62 58-62 34 0 60 26 60 62 0 34-26 58-60 52Z" />
              <path d="M452 314V236h74v78z" />
              <path d="M78 318c78-28 138-36 210-24 92 16 180 14 236-8v34H78z" />
            </g>
          )}

          {structure && (
            <g
              className="still-structure"
              fill="none"
              stroke="var(--blue-pencil)"
              strokeWidth="1.3"
            >
              <path
                d="M128 178l106 136M234 154 128 314M234 154l72 160M366 201c24 22 24 72 0 114M408 201c-24 22-24 72 0 114"
                strokeDasharray="5 5"
              />
              <path d="M164 161v153M200 167v147" strokeDasharray="3 6" />
            </g>
          )}

          {value && (
            <g className="still-value">
              <path d="M128 314V178l106-24v136z" fill={`url(#${hatch})`} opacity="0.8" />
              <path d="M234 154v136l72-26V144z" fill={`url(#${dense})`} opacity="0.75" />
              <path
                d="M366 315c-34 6-58-18-58-52 0-36 25-62 58-62 34 0 60 26 60 62 0 34-26 58-60 52Z"
                fill={`url(#${hatch})`}
                opacity="0.7"
              />
              <path d="M452 314V236h74v78z" fill={`url(#${hatch})`} opacity="0.55" />
            </g>
          )}

          {space && (
            <g className="still-space" fill="none" stroke="var(--pencil-2h)" strokeWidth="1.2">
              <path d="M90 306c100-18 210-20 306-10M100 292c96-14 188-15 276-8" />
            </g>
          )}

          {finish && (
            <path
              className="still-finish"
              d="M74 330c120 10 372 10 492 0"
              stroke="var(--pencil-8b)"
              strokeWidth="2.4"
              fill="none"
            />
          )}
        </svg>
      )}
      {compact && (
        <figcaption>
          <span className="still-caption-label">画面进度</span>
          <strong>{stage?.title}</strong>
        </figcaption>
      )}
    </figure>
  );
}
