import { useEffect, useState } from "react";
import { bestSavedShadowStars, classroomStatus } from "./blender-classroom-live";
import { CourseTopbarUnit } from "./course/topbar";
import {
  CONNECTION_RETRY_DELAYS,
  readView,
  type Connection,
} from "./classroom/classroom-helpers";
import { LevelMap } from "./classroom/level-map";
import { LiveShadowLevel } from "./classroom/live-shadow-level";
import { PrepareTools } from "./classroom/prepare-tools";
import "./sketch-paper.css";
import "./course/course-page.css";
import "./blender-classroom.css";

export { LiveShadowLevel };

export function BlenderClassroom() {
  const [view, setView] = useState(readView);
  const [savedStars, setSavedStars] = useState(0);
  const [status, setStatus] = useState<Connection>();
  const [needsManualCheck, setNeedsManualCheck] = useState(false);
  const [checkNonce, setCheckNonce] = useState(0);

  // 连接器不在时按 3、8、20 秒退避检测三次，之后停手，改为手动重新检测。
  useEffect(() => {
    let active = true;
    const timers: number[] = [];

    async function check() {
      try {
        const current = await classroomStatus();
        if (!active) return false;
        setStatus(current);
        setNeedsManualCheck(false);
        const stars = await bestSavedShadowStars();
        if (active) setSavedStars((previous) => Math.max(previous, stars));
        return true;
      } catch {
        return false;
      }
    }

    async function detect() {
      if (await check()) return;
      let waited = 0;
      for (const delay of CONNECTION_RETRY_DELAYS) {
        await new Promise<void>((resolve) => {
          timers.push(window.setTimeout(resolve, delay - waited));
        });
        waited = delay;
        if (!active) return;
        if (await check()) return;
      }
      if (active) setNeedsManualCheck(true);
    }

    void detect();
    return () => {
      active = false;
      timers.forEach((timer) => window.clearTimeout(timer));
    };
  }, [checkNonce]);

  useEffect(() => {
    document.title =
      view.page === "prepare"
        ? "准备工具 · 素描场景"
        : view.page === "map"
          ? "关卡地图 · 素描场景"
          : "光影 · 素描场景";
  }, [view.page]);

  useEffect(() => {
    function updateView() {
      setView(readView());
      window.scrollTo(0, 0);
    }
    window.addEventListener("hashchange", updateView);
    return () => window.removeEventListener("hashchange", updateView);
  }, []);

  const canEnter = view.page === "level" && view.index === 0;
  return (
    <main className="blender-game blender-course">
      {/* 全站同一顶栏：左画架回首页，右插头进准备页。旧文字导航与「声音」已删。 */}
      <CourseTopbarUnit />
      <div className="game-wrap game-main">
        {needsManualCheck && (
          <p className="game-annotation">
            还没连上本机课堂。确认连接器已启动后，
            <button
              type="button"
              className="game-text-button"
              onClick={() => setCheckNonce((value) => value + 1)}
            >
              重新检测连接
            </button>
            。
          </p>
        )}
        {view.page === "map" ? (
          <LevelMap status={status} savedStars={savedStars} />
        ) : view.page === "prepare" ? (
          <PrepareTools status={status} onStatus={setStatus} />
        ) : canEnter ? (
          <LiveShadowLevel
            onSaved={(stars) => setSavedStars((previous) => Math.max(previous, stars))}
          />
        ) : (
          <section className="game-page-heading">
            <h1>这个练习还没开放</h1>
            <p>先在 Blender 里完成当前的练习，再进入下一个。</p>
            <a className="game-primary" href="#map">
              返回练习列表
            </a>
          </section>
        )}
      </div>
    </main>
  );
}
