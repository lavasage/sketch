import { openLessonIds } from "../course/course-data";
import {
  imageFor,
  levels,
  unitTitle,
  type Connection,
  type Level,
} from "./classroom-helpers";
import { ConnectionLine } from "./connection-status";

export function Stamp({ count }: { count: number }) {
  return (
    <span className="game-stamps" aria-label={`${count} 星`}>
      {Array.from({ length: count }, (_, index) => (
        <svg key={index} className="game-stamp" viewBox="0 0 44 44" aria-hidden="true">
          <path d="M22 3C33 2 41 11 41 22C41 33 34 41 22 41C11 42 3 33 3 22C2 11 11 3 22 3Z" />
          <path d="m22 10 3.5 7 8 .8-5.8 5.6 1.6 8-7.3-4-7.2 4 1.6-8-5.8-5.6 8-.8Z" />
        </svg>
      ))}
    </span>
  );
}

function Thumbnail({ level, state }: { level: Level; state: "locked" | "current" | "done" }) {
  if (state === "done")
    return <img src={imageFor(level, "solved")} alt={`${level.title} · 完成构图`} />;
  return (
    <svg
      className="game-thumbnail"
      viewBox="0 0 240 130"
      aria-label={`${level.title}构图草稿`}
      role="img"
    >
      <path
        className="thumbnail-shadow"
        d={
          level.index === 1
            ? "M36 96 96 91 134 106 79 113Z M136 86Q225 65 230 98 205 115 143 104Z"
            : "M20 100 84 92 144 105 93 116Z M135 84Q167 65 223 87 248 112 146 110Z"
        }
      />
      <path d="M31 53 55 31 103 34 83 55ZM31 53v42l52 7V55m20-21v53l-20 15" />
      <path d="M184 91c-12 12-34 12-48 1-14-10-16-32-6-45 11-14 34-18 48-6 15 11 18 36 6 50Z" />
      {level.index === 1 && (
        <path className="thumbnail-guide" d="m42 104 22-12 35 2-18 15Z M13 114l185 10" />
      )}
    </svg>
  );
}

export function LevelMap({
  status,
  savedStars,
}: {
  status: Connection | undefined;
  savedStars: number;
}) {
  const current = savedStars > 0 ? 1 : 0;

  return (
    <>
      <header className="game-map-heading">
        <div>
          <h1>{unitTitle}</h1>
          <p>移动一盏灯，观察投影怎样交代形体。</p>
        </div>
        <ConnectionLine status={status} />
      </header>
      <section className="game-book" aria-label="光影练习路径">
        <svg
          className="game-path game-path-wide"
          viewBox="0 0 1200 540"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path d="M20 254C87 249 128 207 197 210S318 262 355 322S466 438 550 416S663 345 730 254S858 141 943 187S1073 278 1021 345S963 405 1167 461" />
          <path d="M19 259C104 253 128 212 200 215S318 267 350 321S463 443 552 420S665 351 734 260S857 146 941 191S1077 284 1026 350S972 407 1167 466" />
        </svg>
        <svg
          className="game-path game-path-small"
          viewBox="0 0 340 820"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path d="M16 45C124 22 303 78 298 170S26 214 30 333 308 346 306 477 42 524 41 655 141 722 260 799" />
        </svg>
        <ol className="game-nodes">
          {levels
            .filter((level) => openLessonIds.includes(level.id))
            .map((level, index) => {
              const stars = index === 0 ? savedStars : 0;
              const state = stars > 0 ? "done" : current === index ? "current" : "locked";
              return (
                <li className="game-node" key={level.id} data-state={state}>
                  <div className="game-node-picture">
                    <Thumbnail level={level} state={state} />
                  </div>
                  <div className="game-node-meta">
                    <span className="game-index">{String(level.index).padStart(2, "0")}</span>
                    <div>
                      <h2>{level.title}</h2>
                      <p>亲手操作</p>
                    </div>
                  </div>
                  {state === "current" && <p className="game-annotation">从这里开始</p>}
                  {state === "current" && index === 0 && (
                    <a className="game-primary" href="#level/1">
                      进入实练
                    </a>
                  )}
                  {state === "locked" && <p className="game-annotation game-locked">未开放</p>}
                  {state === "done" && (
                    <div className="game-node-complete">
                      <Stamp count={stars} />
                      {index === 0 && <a href="#level/1">打开已保存练习</a>}
                    </div>
                  )}
                </li>
              );
            })}
        </ol>
      </section>
    </>
  );
}
