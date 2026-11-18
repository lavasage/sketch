import { createRoot } from "react-dom/client";
import { BlenderClassroom } from "./blender-classroom";
import { BlenderLessons } from "./blender-lessons";

/**
 * 课程网页入口。网页工作室与浏览器模拟关卡已按 P0-32 删除；
 * 实练只在学生本机的真实 Blender 中进行，`/` 与 `/blender` 都进入课程页。
 */

// 旧 #preview 链接重定向到「明暗」单元的实练入口，避免书签与课件里的老地址落空。
function redirectLegacyHash() {
  if (!/^#preview\/[1-3]$/.test(window.location.hash)) return;
  const url = new URL(window.location.href);
  url.hash = "#level/1";
  window.history.replaceState(null, "", url);
}

document.title = "素描场景";
const root = document.getElementById("root");
if (root) {
  redirectLegacyHash();
  window.addEventListener("hashchange", redirectLegacyHash);
  const query = new URLSearchParams(window.location.search);
  const library =
    query.get("view") === "library" ||
    /^#(volume|perspective|light|material)$/.test(window.location.hash);
  createRoot(root).render(library ? <BlenderLessons /> : <BlenderClassroom />);
}
