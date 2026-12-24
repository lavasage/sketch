import { lazy, Suspense, useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { subscribeToProgressReset } from "./classroom/reset-progress";
import { CourseHome } from "./course/course-home";
import { previewFor } from "./course/course-preview";
import { findUnit, imageForCourseImage, units } from "./course/course-data";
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
import "./course/course-cover.css";
import "./course/collection.css";
import "./course/studio-finish.css";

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

import { coverOf, workOf } from "./course/collection";

function RouteLoading({ route }: { route: Route }) {
  const unit = route.kind === "unit" ? route.unit : null;
  const work = unit && workOf(unit);
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), 30000);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <div className="route-state" role="status">
      {unit && work && (
        <section className="unit-frontispiece">
          <img alt={work.title} src={coverOf(unit)} />
          <div>
            <em>{String(unit.index + 1).padStart(2, "0")}</em>
            <h1>{unit.title}</h1>
            <p>{work.detail}</p>
            <small>{work.artist}《{work.title}》<br />{work.date}　{work.medium}</small>
          </div>
        </section>
      )}
      <span className="studio-wait">{slow ? "今天的画室有点乱，再稍等一下哦~" : "正在准备画室"}</span>
    </div>
  );
}

function RouteFailure() {
  return (
    <div className="route-state" role="alert">
      今天画室好像没开门呢，请检查网络过后再刷新试试吧~
      <button onClick={() => window.location.reload()}>重新加载</button>
      <a href="#/">返回画室</a>
    </div>
  );
}

const loadClassroom = () =>
  import("./classroom/prepare-tools").then(({ BlenderClassroom }) => ({
    default: BlenderClassroom,
  }));
const BlenderClassroom = lazy(() => loadClassroom().catch(() => ({ default: RouteFailure })));
const loadPortfolio = () =>
  import("./course/portfolio").then(({ Portfolio }) => ({ default: Portfolio }));
const Portfolio = lazy(() => loadPortfolio().catch(() => ({ default: RouteFailure })));
const loadUnit = () =>
  import("./course/unit-page").then(({ UnitRoute }) => ({ default: UnitRoute }));
const UnitPage = lazy(() => loadUnit().catch(() => ({ default: RouteFailure })));

type Route =
  | { kind: "home" }
  | { kind: "portfolio"; collection: boolean }
  | { kind: "classroom"; welcome: boolean }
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

  if (url.hash === "#/portfolio" || url.hash === "#/portfolio/collection") return { kind: "portfolio", collection: url.hash.endsWith("/collection") };
  if (url.hash === "#prepare" || url.hash === "#welcome") return { kind: "classroom", welcome: url.hash === "#welcome" };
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

// Only fetch the destination the student is about to open.
function warmRoute({ target }: { target: EventTarget }) {
  const hash = target instanceof Element ? target.closest("a")?.hash : undefined;
  if (hash === "#prepare") void loadClassroom().catch(() => undefined);
  else if (hash?.startsWith("#/portfolio")) void loadPortfolio().catch(() => undefined);
  else if (hash?.startsWith("#/unit/")) void loadUnit().catch(() => undefined);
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
    <div className="slide-viewport" onPointerOver={warmRoute} onFocus={warmRoute}>
      <div className="slide-stage">{children}</div>
    </div>
  );
}

function EntryReady({ route }: { route: Route }) {
  useEffect(() => {
    const entry = document.getElementById("studio-entry");
    if (!entry || entry.dataset.failed) return;
    let closed = false;
    const finish = () => {
      if (closed || entry.dataset.failed) return;
      window.dispatchEvent(new Event("studio-ready"));
      closed = true;
      try { sessionStorage.setItem("sketch.entry.ready", "1"); } catch { /* Storage is optional. */ }
      if (Number(getComputedStyle(entry).opacity) < 0.35 || matchMedia("(prefers-reduced-motion: reduce)").matches) {
        entry.remove();
      } else {
        entry.classList.add("done");
        window.setTimeout(() => entry.remove(), 360);
      }
    };
    const critical = Array.from(document.querySelectorAll<HTMLImageElement>("#root img:not([aria-hidden=true])"))
      .filter((img) => !img.closest('[aria-hidden="true"]') && img.clientWidth > 0)
      .map((img) => img.decode());
    void Promise.allSettled(critical).then(finish);
    return () => {
      closed = true;
    };
  }, [route]);
  useEffect(() => {
    const welcome = route.kind === "home" || (route.kind === "classroom" && route.welcome);
    if (!welcome && !(route.kind === "unit" && route.step === "learn")) return;
    const unit = route.kind === "unit" ? route.unit : units[0];
    const next = route.kind === "unit" ? route.page + 1 : 0;
    const reading = unit?.steps.learn.readings[next];
    if (!reading) return;
    if (welcome) void loadUnit().catch(() => undefined);
    for (const plate of reading.plates) {
      if (!("image" in plate)) continue;
      const src = imageForCourseImage(plate.image);
      if (!src) continue;
      const img = new Image();
      img.fetchPriority = "low";
      img.srcset = previewFor(src) ?? "";
      img.src = src;
    }
  }, [route]);
  return null;
}

function App() {
  const [route, setRoute] = useState<Route>(readRoute);
  const [resetRevision, setResetRevision] = useState(0);

  useEffect(() => {
    const navigate = () => setRoute(readRoute());
    window.addEventListener("hashchange", navigate);
    window.addEventListener("popstate", navigate);
    return () => {
      window.removeEventListener("hashchange", navigate);
      window.removeEventListener("popstate", navigate);
    };
  }, []);

  useLayoutEffect(
    () =>
      subscribeToProgressReset(() => {
        window.history.replaceState(null, "", "#/");
        setRoute({ kind: "home" });
        setResetRevision((revision) => revision + 1);
      }),
    [],
  );

  return (
    <Suspense fallback={<RouteLoading route={route} />}>
      <EntryReady route={route} />
      <RouteContent route={route} resetRevision={resetRevision} />
    </Suspense>
  );
}

function RouteContent({ route, resetRevision }: { route: Route; resetRevision: number }) {
  switch (route.kind) {
    case "portfolio":
      return <Portfolio collection={route.collection} />;
    case "classroom":
      return <BlenderClassroom welcome={route.welcome} />;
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
      <App />
    </SlideStage>,
  );
