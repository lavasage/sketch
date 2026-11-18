import { createRoot } from "react-dom/client";
import { BlenderClassroom } from "./blender-classroom";
import { BlenderLessons } from "./blender-lessons";
import { CourseHome } from "./course/course-home";
import { UnitPage } from "./course/unit-page";

/**
 * 课程网页入口。网页工作室与浏览器模拟关卡已按 P0-32 删除；
 * 实练只在学生本机的真实 Blender 中进行。
 */

const unitStepIds = ["read", "look", "do", "compare", "gain"] as const;
type UnitStepId = (typeof unitStepIds)[number];

// 旧地址落到现在的课程页：#preview/n、#level/n 归明暗单元实练，#map 归主页。
function normalizeHash() {
  const hash = window.location.hash;
  let next = hash;
  if (/^#(preview|level)\/[1-3]$/.test(hash)) next = "#/unit/light/do";
  else if (hash === "#map") next = "#/";
  if (next === hash) return;
  const url = new URL(window.location.href);
  url.hash = next;
  window.history.replaceState(null, "", url);
}

document.title = "素描场景";
const root = document.getElementById("root");
if (root) {
  normalizeHash();
  window.addEventListener("hashchange", normalizeHash);

  const query = new URLSearchParams(window.location.search);
  const hash = window.location.hash;
  const library =
    query.get("view") === "library" || /^#(volume|perspective|light|material)$/.test(hash);
  const unit = /^#\/unit\/([a-z-]+)(?:\/([a-z]+))?$/.exec(hash);
  const initialStep = unitStepIds.find((id) => id === unit?.[2]) ?? "read";

  createRoot(root).render(
    library ? (
      <BlenderLessons />
    ) : hash === "#prepare" ? (
      <BlenderClassroom />
    ) : unit ? (
      <UnitPage unitId={unit[1] ?? ""} initialStep={initialStep as UnitStepId} />
    ) : (
      <CourseHome />
    ),
  );
}
