import { useEffect, useRef, useState } from "react";
import {
  fetchLocalBlob,
  listHomework,
  requestLocal,
  type HomeworkEntry,
} from "../blender-classroom-live";
import { findPlan } from "../exercises/plan";
import { findSkill, openDoLevels, units, type Unit } from "./course-data";
import {
  evidenceFromAnswers,
  evidenceFromHomework,
  listAnswers,
  type AnswerRecord,
} from "./knowledge";
import { lessonIdsForUnit, pointsForUnit } from "./knowledge-tree";
import { LocalImage } from "./local-image";
import {
  coverOf,
  graduation,
  imageOf,
  lessonPassed,
  orderedWork,
  workDate,
  workTitle,
} from "./portfolio-records";
import { CourseTopbarUnit } from "./topbar";
import "./portfolio.css";

type Album = {
  rows: HomeworkEntry[];
  answers: AnswerRecord[];
  complete: number;
  answersOffline: boolean;
};
const chapters = [...units.slice(-1), ...units.slice(0, -1)];

async function loadAlbum(unit: Unit): Promise<Album> {
  const levels = openDoLevels(unit);
  const [lists, answers] = await Promise.all([
    Promise.all(
      [...new Set([...levels, ...lessonIdsForUnit(unit.id)])].map(async (lesson) =>
        (await listHomework(lesson, { strict: true })).filter((item) => item.lessonId === lesson),
      ),
    ),
    listAnswers(unit.id),
  ]);
  const rows = orderedWork(unit, lists.flat());
  let complete = levels.filter((id) => lessonPassed(id, rows)).length;
  if (levels.includes("light-01-shadow-tile") && !lessonPassed("light-01-shadow-tile", rows)) {
    const { submissions } = await requestLocal<{ submissions: unknown[] }>(
      "/submissions?lessonId=light-01-shadow-tile",
    );
    if (submissions?.length) complete++;
  }
  return { rows, answers: answers ?? [], answersOffline: !answers, complete };
}

function Download({ url, name, children }: { url: string; name: string; children: string }) {
  const [state, setState] = useState<"ready" | "busy" | "failed">("ready");
  async function save() {
    setState("busy");
    try {
      const blob = await fetchLocalBlob(url);
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = name;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      setState("ready");
    } catch {
      setState("failed");
    }
  }
  return (
    <button type="button" onClick={() => void save()} disabled={state === "busy"}>
      {state === "failed" ? `重试${children}` : state === "busy" ? "正在准备…" : children}
    </button>
  );
}

function WorkEvidence({
  unit,
  album,
  row,
  select,
}: {
  unit: Unit;
  album: Album;
  row?: HomeworkEntry;
  select: (id: string) => void;
}) {
  const [usage, setUsage] = useState<string[]>([]);
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    let active = true;
    setUsage([]);
    setOffline(false);
    if (row?.passed) {
      void requestLocal<{ attemptId: string; capabilities: { capabilityId: string }[] }>(
        `/attempts/${encodeURIComponent(row.attemptId)}/capabilities`,
      )
        .then((result) => {
          if (active && result.attemptId === row.attemptId) {
            setUsage(
              result.capabilities.flatMap(
                ({ capabilityId }) => findSkill(capabilityId)?.name ?? [],
              ),
            );
          }
        })
        .catch(() => {
          if (active) setOffline(true);
        });
    }
    return () => {
      active = false;
    };
  }, [row]);
  const evidence = [
    ...evidenceFromHomework(album.rows),
    ...evidenceFromAnswers(unit.id, album.answers),
  ];
  const points = pointsForUnit(unit.id).flatMap((point) => {
    const found = evidence.find((item) => item.pointId === point.id && item.passed);
    return found ? [{ point, found }] : [];
  });
  const terms = findPlan(row?.lessonId ?? "")?.terms ?? [];
  const checked = row?.passed
    ? terms
        .filter((term) => row.terms?.some((item) => item.id === term.id && item.hit >= 1))
        .map((term) => term.label)
    : [];
  if (row && graduation(row)) checked.push("渲染成图", "保存创作文件");
  const observations = [...new Set([...checked, ...usage])];
  const [page, setPage] = useState(0);
  const pageCount = Math.max(1, Math.ceil(observations.length / 5));
  const current = Math.min(page, pageCount - 1);
  return (
    <aside className="album-evidence">
      <h3>素描心得</h3>
      {points.length ? (
        <ul>
          {points.map(({ point, found }) => (
            <li key={point.id}>
              {point.title}
              {found.homeworkId ? (
                <button onClick={() => select(found.homeworkId!)}>查看这次练习</button>
              ) : (
                <a href={`#/unit/${unit.id}/look`}>课堂作答 · {workDate(found.at)}</a>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p>{album.answersOffline ? "暂时读不到作答记录" : "完成对应练习或观察题后留在这里。"}</p>
      )}
      <h3>本次 Blender 实练</h3>
      {observations.length ? (
        <>
          <ul>
            {observations.slice(current * 5, current * 5 + 5).map((name) => (
              <li key={name}>{name}</li>
            ))}
          </ul>
          {pageCount > 1 && (
            <button onClick={() => setPage((current + 1) % pageCount)}>
              更多实练记录 · {current + 1}/{pageCount}
            </button>
          )}
        </>
      ) : (
        <p>{offline ? "暂时读不到工具记录" : "暂无可核对的操作记录"}</p>
      )}
      <a className="album-review" href={`#/unit/${unit.id}/gain`}>
        回看本课
      </a>
    </aside>
  );
}

function ChapterThumbnail({ album }: { album: Album }) {
  const [failed, setFailed] = useState(new Set<string>());
  const cover = coverOf(album.rows, failed);
  const url = cover?.passed && imageOf(cover);
  if (!url || failed.has(url)) return null;
  return (
    <LocalImage
      src={url}
      className="album-thumb"
      alt=""
      onFailed={() => setFailed((previous) => new Set(previous).add(url))}
    />
  );
}

function ArtistNote({ text }: { text: string }) {
  const [page, setPage] = useState(0);
  const pages = text.match(/[\s\S]{1,80}/gu) ?? [];
  return (
    <p>
      {pages[page]}{" "}
      {pages.length > 1 && (
        <button onClick={() => setPage((page + 1) % pages.length)}>
          翻阅手记 · {page + 1}/{pages.length}
        </button>
      )}
    </p>
  );
}

function AlbumPage({ unit, album }: { unit: Unit; album: Album }) {
  const { rows } = album;
  const [chosen, setChosen] = useState<string>();
  const [failed, setFailed] = useState(new Set<string>());
  const [loaded, setLoaded] = useState("");
  const [process, setProcess] = useState(false);
  const [zoom, setZoom] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const row = rows.find((item) => item.homeworkId === chosen) ?? coverOf(rows, failed);
  const src = row && (process && row.frameUrl ? row.frameUrl : imageOf(row));
  const broken = Boolean(src && failed.has(src));
  function select(id: string) {
    setChosen(id);
    setProcess(false);
  }
  useEffect(() => {
    if (zoom) dialog.current?.showModal();
  }, [zoom]);
  const final = row && graduation(row) ? row.creation : undefined;
  const latest = rows[0];
  const older = !chosen && latest && row && row.homeworkId !== latest.homeworkId;
  return (
    <>
      <section className="album-work" aria-label="作业画面">
        <div className="album-mat">
          {src && !broken ? (
            <button
              ref={trigger}
              className="album-zoom"
              aria-label="放大这张作品"
              disabled={loaded !== src}
              onClick={() => setZoom(true)}
            >
              <LocalImage
                key={src}
                src={src}
                alt={row ? workTitle(row) : unit.title}
                onLoaded={() => setLoaded(src)}
                onFailed={() => setFailed((prev) => new Set(prev).add(src))}
              />
            </button>
          ) : (
            <div className="album-empty">
              <strong>
                {broken || (failed.size && !chosen)
                  ? "这张作品暂时打不开"
                  : row || album.complete
                    ? "成绩已存，尚缺画面"
                    : "这一页等你的作品"}
              </strong>
              <a href={`#/unit/${unit.id}/do`}>{row ? "回到实练" : "开始本课实练"}</a>
            </div>
          )}
        </div>
        {row && (
          <div className="album-caption">
            <div>
              <h2>{row.creation?.theme || workTitle(row)}</h2>
              <p>
                {final ? (process ? "创作过程 · " : "结业成图 · ") : ""}
                {workDate(row.savedAt)}
              </p>
              {row.lessonId === "creation-01" &&
                row.stepId === "submit" &&
                row.passed &&
                !final && <p>这次提交的成图或作品文件已缺失，请回到实练重新提交。</p>}
              <p>
                {row.passed ? "已通过" : "继续练习"} · {Math.round(row.score * 100)} 分
                {row.stars > 0 && (
                  <span aria-label={`${row.stars} 星`}>　{"★".repeat(Math.min(3, row.stars))}</span>
                )}
              </p>
            </div>
            <div className="album-history">
              <label>
                回看作业
                <select value={row.homeworkId} onChange={(e) => select(e.target.value)}>
                  {rows.map((item, i) => (
                    <option key={item.homeworkId} value={item.homeworkId}>
                      {rows.length - i} · {workTitle(item)} · {workDate(item.savedAt)}
                    </option>
                  ))}
                </select>
              </label>
              {older && (
                <small>最近一次为 {workDate(latest.savedAt)}，此处展示较早的合格作品。</small>
              )}
            </div>
          </div>
        )}
        {final && (
          <div className="album-final">
            {final.reflection && <ArtistNote key={row?.homeworkId} text={final.reflection} />}
            <div>
              {row?.frameUrl && (
                <button onClick={() => setProcess(!process)}>
                  {process ? "看结业成图" : "看过程照片"}
                </button>
              )}
              <Download url={final.renderUrl!} name="我的结业作品.png">
                保存成图
              </Download>
              <Download url={final.projectUrl!} name="我的结业作品.blend">
                保存作品文件
              </Download>
            </div>
          </div>
        )}
      </section>
      <WorkEvidence
        key={row?.homeworkId ?? unit.id}
        unit={unit}
        album={album}
        {...(row ? { row } : {})}
        select={select}
      />
      {zoom && src && (
        <dialog
          ref={dialog}
          className="album-dialog"
          aria-label="作品大图"
          onKeyDown={(event) => {
            if (event.key === "Tab") event.preventDefault();
          }}
          onClose={() => {
            setZoom(false);
            trigger.current?.focus();
          }}
        >
          <button autoFocus onClick={() => dialog.current?.close()}>
            关闭大图
          </button>
          <LocalImage src={src} alt={row ? workTitle(row) : unit.title} />
        </dialog>
      )}
    </>
  );
}

export function Portfolio() {
  const [selected, setSelected] = useState(chapters[0]!.id);
  const [albums, setAlbums] = useState<Record<string, Album>>({});
  const [busy, setBusy] = useState(true);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    let retry: number | undefined;
    document.title = "我的画册 · 素描场景";
    setBusy(true);
    async function read() {
      const result: Record<string, Album> = {};
      try {
        await requestLocal("/browser/session", {});
        await Promise.all(
          units.map(async (unit) => {
            try {
              result[unit.id] = await loadAlbum(unit);
            } catch {
              /* Retry unavailable chapters. */
            }
          }),
        );
      } catch {
        /* The classroom may be restarting. */
      }
      if (!active) return;
      setAlbums(result);
      setBusy(false);
      if (Object.keys(result).length < units.length) retry = window.setTimeout(read, 5000);
    }
    void read();
    return () => {
      active = false;
      clearTimeout(retry);
    };
  }, [revision]);
  const unit = units.find((item) => item.id === selected)!;
  const album = albums[selected];
  const finished = units.filter((u) => albums[u.id]?.complete === openDoLevels(u).length).length;
  return (
    <main className="blender-course album">
      <CourseTopbarUnit />
      <div className="album-spread">
        <header>
          <h1>我的画册</h1>
          <p>
            {busy
              ? "正在翻开画册…"
              : Object.keys(albums).length === units.length
                ? `已完成 ${finished} / ${units.length} 个单元`
                : "部分学习记录暂时读不到"}
          </p>
          <button disabled={busy} onClick={() => setRevision((n) => n + 1)}>
            重新读取
          </button>
        </header>
        <nav className="album-index" aria-label="作品集单元">
          {chapters.map((chapter) => (
            <button
              key={chapter.id}
              aria-pressed={selected === chapter.id}
              onClick={() => setSelected(chapter.id)}
            >
              <small>{String(chapter.index + 1).padStart(2, "0")}</small>
              {albums[chapter.id] && (
                <ChapterThumbnail key={revision} album={albums[chapter.id]!} />
              )}
              <strong>{chapter.title}</strong>
              <span>
                {albums[chapter.id]
                  ? `${albums[chapter.id]!.complete} / ${openDoLevels(chapter).length}`
                  : "—"}
              </span>
            </button>
          ))}
        </nav>
        {album ? (
          <AlbumPage key={`${selected}-${revision}`} unit={unit} album={album} />
        ) : (
          <p className="album-offline" role="status">
            {busy ? "正在读取本课作业…" : "暂时读不到本课作业。恢复连接后会自动翻开。"}
          </p>
        )}
      </div>
    </main>
  );
}
