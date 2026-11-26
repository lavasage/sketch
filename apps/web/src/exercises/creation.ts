import type { HomeworkEntry } from "../blender-classroom-live";

/** 连接器每次读取作业都核对两个文件；任意一份缺失时会收起两个地址。 */
export function isGraduationWork(
  entry: Pick<HomeworkEntry, "lessonId" | "stepId" | "passed" | "creation">,
) {
  return (
    entry.lessonId === "creation-01" &&
    entry.stepId === "submit" &&
    entry.passed &&
    Boolean(entry.creation?.renderUrl && entry.creation.projectUrl)
  );
}
