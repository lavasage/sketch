import { useEffect, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { BlenderClassroom } from "./blender-classroom";
import { CourseHome } from "./course/course-home";
import { UnitPage } from "./course/unit-page";
import { Blueprint } from "./exercises/blueprint";
import "./slide-stage.css";

/**
 * 课程网页入口。网页工作室与浏览器模拟关卡已按 P0-32 删除；
 * 实练只在学生本机的真实 Blender 中进行。
 *
 * 独立资料库视图也已按 Sage 裁决移除：原四个观察模块并入对应单元的「看」，
 * 旧地址 `?view=library` 与 `#volume|perspective|light|material` 转到对应课堂。
 *
 * 路由是 React 状态：hash 变化必须触发重新渲染，否则链接看起来能点、
 * 地址栏也会变，但页面停在原地。
 */

const unitStepIds = ["read", "look", "do", "compare", "gain"] as const;
type UnitStepId = (typeof unitStepIds)[number];

type Route =
  | { kind: "home" }
  | { kind: "classroom" }
  | { kind: "unit"; unitId: string; step: UnitStepId }
  | { kind: "blueprint"; lessonId?: string };

/** 旧资料库章节 → 现在所在的单元。 */
const libraryUnit: Record<string, string> = {
  volume: "studio",
  perspective: "perspective",
  light: "light",
  material: "light",
};

function readRoute(): Route {
  const raw = window.location.hash;

  // 旧试玩链接落到明暗单元实练；教室内部的 #map / #level/n 必须保留。
  if (/^#preview\/[1-3]$/.test(raw)) {
    const url = new URL(window.location.href);
    url.hash = "#/unit/light/do";
    window.history.replaceState(null, "", url);
  }

  const hash = window.location.hash;
  const query = new URLSearchParams(window.location.search);

  // 旧资料库入口与章节 hash 一并转到课堂观察，地址栏换成单元地址，后退仍可用。
  const chapter = /^#(volume|perspective|light|material)$/.exec(hash)?.[1];
  if (query.get("view") === "library" || chapter) {
    const unitId = (chapter && libraryUnit[chapter]) || "studio";
    const url = new URL(window.location.href);
    url.searchParams.delete("view");
    url.searchParams.delete("scene");
    url.hash = `#/unit/${unitId}/look`;
    window.history.replaceState(null, "", url);
    return { kind: "unit", unitId, step: "look" };
  }

  // 准备工具页保留教室自己的 #map / #level/n 内部路由。
  if (/^#(prepare|map|level\/[1-3])$/.test(hash)) return { kind: "classroom" };

  // 前端蓝图：单元 01–07 全部计划练习页，用样例数据演示，正式课程入口不受影响。
  const blueprint = /^#\/blueprint(?:\/([a-z0-9-]+))?$/.exec(hash);
  if (blueprint)
    return blueprint[1] ? { kind: "blueprint", lessonId: blueprint[1] } : { kind: "blueprint" };

  const unit = /^#\/unit\/([a-z-]+)(?:\/([a-z]+))?$/.exec(hash);
  if (unit)
    return {
      kind: "unit",
      unitId: unit[1] ?? "",
      step: unitStepIds.find((id) => id === unit[2]) ?? "read",
    };

  return { kind: "home" };
}

const STAGE_WIDTH = 1920;
const STAGE_HEIGHT = 1080;

/**
 * 课件舞台：所有页面都排在一张 1920 × 1080 的固定画布上，按窗口等比缩放、四周留边。
 * 页内不滚动、不展开，排版只认画布像素，不认窗口尺寸。
 */
function SlideStage({ children }: { children: ReactNode }) {
  useEffect(() => {
    const fit = () => {
      const scale = Math.min(window.innerWidth / STAGE_WIDTH, window.innerHeight / STAGE_HEIGHT);
      document.documentElement.style.setProperty("--stage-scale", String(scale));
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);
  return (
    <div className="slide-viewport">
      <div className="slide-stage">{children}</div>
    </div>
  );
}

function App() {
  const [route, setRoute] = useState<Route>(readRoute);

  useEffect(() => {
    const navigate = () => setRoute(readRoute());
    window.addEventListener("hashchange", navigate);
    window.addEventListener("popstate", navigate);
    return () => {
      window.removeEventListener("hashchange", navigate);
      window.removeEventListener("popstate", navigate);
    };
  }, []);

  switch (route.kind) {
    case "classroom":
      return <BlenderClassroom />;
    case "blueprint":
      return <Blueprint key={route.lessonId ?? "index"} lessonId={route.lessonId} />;
    case "unit":
      // 地址栏步骤变化时重新挂载，让 initialStep 生效。
      return (
        <UnitPage
          key={`${route.unitId}/${route.step}`}
          unitId={route.unitId}
          initialStep={route.step}
        />
      );
    default:
      return <CourseHome />;
  }
}

document.title = "素描场景";
const root = document.getElementById("root");
if (root)
  createRoot(root).render(
    <SlideStage>
      <App />
    </SlideStage>,
  );
