import { lazy, startTransition, Suspense, useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { subscribeToProgressReset } from "./classroom/reset-progress";
import { CourseHome } from "./course/course-home";
import { findUnit } from "./course/course-data";
import { placeFromHash, resumeHash, type ResumePlace } from "./course/resume-page";
import { learnPages } from "./course/unit-sequence";
// Keep the full classroom cascade in teaching order as route chunks load.
import "./classroom/student-manual.css";
import "./sketch-paper.css";
import "./course/course-page.css";
import "./blender-classroom.css";
import "./course/portfolio.css";
import "./course/knowledge.css";
import "./course/course-footer.css";
import "./course/unified-do-workspace.css";
import "./blender-lessons.css";
import "./course/unit-progress-bar.css";
import "./slide-stage.css";

/**
 * 课程网页入口。网页工作室与浏览器模拟关卡已按 P0-32 删除；
 * 实练只在学生本机的真实 Blender 中进行。
 *
 * 独立资料库视图也已按 Sage 裁决移除：原观察模块并入对应单元的「学」，
 * 旧地址 `?view=library` 与 `#volume|perspective|light|material` 转到对应课堂。
 *
 * 路由是 React 状态：hash 变化必须触发重新渲染，否则链接看起来能点、
 * 地址栏也会变，但页面停在原地。
 */

const loadClassroom = () =>
  import("./classroom/prepare-tools").then(({ BlenderClassroom }) => ({
    default: BlenderClassroom,
  }));
const BlenderClassroom = lazy(loadClassroom);
const loadPortfolio = () =>
  import("./course/portfolio").then(({ Portfolio }) => ({ default: Portfolio }));
const Portfolio = lazy(loadPortfolio);
const loadUnit = () =>
  import("./course/unit-page").then(({ UnitPage }) => ({ default: UnitPage }));
const UnitPage = lazy(loadUnit);

type Route =
  | { kind: "home" }
  | { kind: "portfolio" }
  | { kind: "classroom" }
  | ({ kind: "unit"; unit: NonNullable<ReturnType<typeof findUnit>> } & ResumePlace);

/** 旧资料库章节 → 现在所在的单元。 */
const libraryUnit: Record<string, string> = {
  volume: "studio",
  perspective: "perspective",
  light: "light",
  material: "material",
};

function readRoute(): Route {
  const url = new URL(window.location.href);
  const chapter = /^#(volume|perspective|light|material)$/.exec(url.hash)?.[1];
  if (url.searchParams.get("view") === "library" || chapter) {
    const unitId = (chapter && libraryUnit[chapter]) || "studio";
    url.searchParams.delete("view");
    url.searchParams.delete("scene");
    const unit = findUnit(unitId)!;
    const learn = learnPages(unit);
    const observation = learn.findIndex((page) => page.kind === "observation");
    const page = observation >= 0 ? observation : unit.steps.learn.readings.length;
    url.hash = resumeHash({ unitId, step: "learn", page });
  } else if (/^#(?:preview|level)\/[1-3]$/.test(url.hash)) {
    url.hash = "#/unit/light/practice";
  }

  function replaceAddress(hash = url.hash) {
    url.hash = hash;
    if (url.href === window.location.href) return;
    window.history.replaceState(null, "", url);
  }

  if (url.hash === "#/portfolio") return { kind: "portfolio" };
  if (url.hash === "#prepare") return { kind: "classroom" };
  const place = placeFromHash(url.hash);
  if (place) {
    const unit = findUnit(place.unitId);
    if (unit) {
      replaceAddress(resumeHash(place));
      return { kind: "unit", unit, ...place };
    }
  }
  if (url.hash) replaceAddress("#/");
  return { kind: "home" };
}

const STAGE_WIDTH = 1920;
const STAGE_HEIGHT = 1080;

/**
 * 课件舞台：所有页面都排在一张 1920 × 1080 的固定画布上，按窗口等比缩放、四周留边。
 * 页内不滚动、不展开，排版只认画布像素，不认窗口尺寸。
 */
function SlideStage({ children }: { children: ReactNode }) {
  useLayoutEffect(() => {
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
  const [resetRevision, setResetRevision] = useState(0);

  useEffect(() => {
    let navigation = 0;
    const navigate = async () => {
      const ticket = ++navigation;
      const next = readRoute();
      if (next.kind === route.kind || next.kind === "home") {
        setRoute(next);
        return;
      }
      const address = window.location.href;
      // Keep the current classroom visible until the destination is available offline.
      if (next.kind === "portfolio") await loadPortfolio();
      if (next.kind === "classroom") await loadClassroom();
      if (next.kind === "unit") await loadUnit();
      if (ticket === navigation && address === window.location.href) {
        startTransition(() => setRoute(next));
      }
    };
    window.addEventListener("hashchange", navigate);
    window.addEventListener("popstate", navigate);
    return () => {
      navigation++;
      window.removeEventListener("hashchange", navigate);
      window.removeEventListener("popstate", navigate);
    };
  }, [route.kind]);

  useLayoutEffect(
    () =>
      subscribeToProgressReset(() => {
        window.history.replaceState(null, "", "#/");
        setRoute({ kind: "home" });
        setResetRevision((revision) => revision + 1);
      }),
    [],
  );

  switch (route.kind) {
    case "portfolio":
      return <Portfolio />;
    case "classroom":
      return <BlenderClassroom />;
    case "unit":
      return <UnitPage key={route.unitId} unit={route.unit} step={route.step} page={route.page} practiceStep={route.practiceStep} />;
    default:
      return <CourseHome key={resetRevision} />;
  }
}

const root = document.getElementById("root");
if (root)
  createRoot(root).render(
    <SlideStage>
      <Suspense fallback={null}><App /></Suspense>
    </SlideStage>,
  );
