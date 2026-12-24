import { useEffect, useState } from "react";
import { listHomework, type HomeworkEntry } from "../blender-classroom-live";
import { OriginalFrames } from "./original-frames";
import { checkFrame, earlierFrame } from "./portfolio-records";
import { styleFromRecord } from "./practice-styles";

export function PracticeArchive({
  lessonId,
  stepId,
  href,
  related = false,
  singleStep = false,
}: {
  lessonId: string;
  stepId: string;
  href: string;
  related?: boolean;
  singleStep?: boolean;
}) {
  const [result, setResult] = useState<HomeworkEntry[] | "loading" | "unavailable">("loading");
  const [chosen, setChosen] = useState("");
  useEffect(() => {
    let active = true;
    setResult("loading");
    void listHomework(lessonId, { strict: true })
      .then((rows) => {
        if (active)
          setResult(
            rows
              .filter(
                (row) =>
                  row.lessonId === lessonId &&
                  (row.stepId === stepId || (singleStep && !row.stepId)),
              )
              .sort((a, b) => Date.parse(b.savedAt) - Date.parse(a.savedAt)),
          );
      })
      .catch(() => {
        if (active) setResult("unavailable");
      });
    return () => {
      active = false;
    };
  }, [lessonId, stepId, singleStep]);
  if (result === "loading") return <p>正在读取实练原图…</p>;
  const rows = result === "unavailable" ? [] : result;
  if (!rows[0])
    return (
      <p>
        {result === "unavailable" ? "暂时无法读取关联实练。" : "尚未留下这一步的实练记录。"}{" "}
        <a href={href}>去练这一步</a>
      </p>
    );
  const frames = rows.map(checkFrame);
  const current = frames.find((row) => row.homeworkId === chosen) ?? frames[0]!;
  const before = earlierFrame(current, frames);
  return (
    <>
      {rows.length > 1 && (
        <label>
          {current.lessonId === "creation-01" ? "创作记录" : "检查记录"}{" "}
          <select value={current.homeworkId} onChange={(event) => setChosen(event.target.value)}>
            {rows.map((row, i) => {
              const style = styleFromRecord(row.lessonId, row.intentId);
              return <option key={row.homeworkId} value={row.homeworkId}>
                第 {rows.length - i} 次 · {row.lessonId === "creation-01" ? "已记录" : row.pointShadowCommandId === row.commandId ? "点光对照" : row.passed ? "通过" : "未达标"}
                {style && ` · ${style.label}`}
                {row.frameUrl && row.available !== false ? "" : " · 缺原图"}
              </option>;
            })}
          </select>
        </label>
      )}
      <OriginalFrames
        key={current.homeworkId}
        current={current}
        before={before}
        label={
          related && !before && current.lessonId !== "creation-01" ? `关联实练 · ${current.passed ? "已通过" : "未达标"}` : undefined
        }
        href={href}
      />
    </>
  );
}
