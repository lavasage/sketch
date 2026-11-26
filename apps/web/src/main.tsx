import { useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { BlenderClassroom } from "./blender-classroom";
import { subscribeToProgressReset } from "./classroom/reset-progress";
import { Portfolio } from "./course/portfolio";
import { CourseHome } from "./course/course-home";
import { findUnit, unitAvailability } from "./course/course-data";
import { normalizeResume, placeFromHash, resumeHash, type ResumePlace } from "./course/resume-page";
import { CourseTopbarUnit } from "./course/topbar";
import { UnitPage } from "./course/unit-page";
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

type Route =
  | { kind: "home" }
  | { kind: "portfolio" }
  | { kind: "classroom" }
  | { kind: "locked"; title: string }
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
    url.hash = `#/unit/${unitId}/look`;
  } else if (/^#(?:preview|level)\/[1-3]$/.test(url.hash)) {
    url.hash = "#/unit/light/do";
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
    if (unit && unitAvailability(unit) === "locked") {
      replaceAddress(`#/unit/${unit.id}`);
      return { kind: "locked", title: unit.title };
    }
    const normalized = normalizeResume(place);
    if (unit && normalized) {
      replaceAddress(resumeHash(normalized));
      return { kind: "unit", unit, ...normalized };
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

  switch (route.kind) {
    case "portfolio":
      return <Portfolio />;
    case "classroom":
      return <BlenderClassroom />;
    case "locked":
      return (
        <main className="blender-course unit-page">
          <CourseTopbarUnit />
          <div className="unit-unavailable">
            <section className="slide-sheet">
              <h1 className="slide-title">{route.title}暂未开放</h1>
              <p className="slide-lead">你可以在课程目录里继续学习前七课。</p>
              <div className="slide-sheet-foot">
                <a className="course-primary" href="#/">
                  返回课程目录
                </a>
              </div>
            </section>
          </div>
        </main>
      );
    case "unit":
      return <UnitPage key={route.unitId} unit={route.unit} step={route.step} page={route.page} />;
    default:
      return <CourseHome key={resetRevision} />;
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
