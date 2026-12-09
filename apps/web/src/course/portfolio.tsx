import { OriginalFrames } from "./original-frames";
import { ArtworkDialog } from "./artwork-dialog";
import { useEffect, useRef, useState } from "react";
import {
  fetchLocalBlob,
  listHomework,
  requestLocal,
  type HomeworkEntry,
} from "../blender-classroom-live";
import { criterionLabel } from "../exercises/backend";
import { courseTitle, findSkill, nextUnit, openDoLevels, units, type Unit } from "./course-data";
import {
  evidenceFromAnswers,
  evidenceFromHomework,
  listAnswers,
  type AnswerRecord,
} from "./knowledge";
import { lessonIdsForUnit, pointsForUnit } from "./knowledge-tree";
import { practiceHash, resumeHash } from "./resume-page";
import { LocalImage } from "./local-image";
import {
  checkFrame,
  coverOf,
  earlierFrame,
  practiceIndex,
  processOf,
  graduation,
  imageOf,
  lessonPassed,
  nextPracticeStep,
  orderedWork,
  workDate,
  workTitle,
} from "./portfolio-records";
import { CourseTopbarUnit } from "./topbar";

type Album = {
  rows: HomeworkEntry[];
  answers: AnswerRecord[];
  passedLessons: string[];
  answersOffline: boolean;
};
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
  const passedLessons = levels.filter((id) => lessonPassed(id, rows));
  if (levels.includes("light-01-shadow-tile") && !passedLessons.includes("light-01-shadow-tile")) {
    const { submissions } = await requestLocal<{ submissions: unknown[] }>(
      "/submissions?lessonId=light-01-shadow-tile",
    );
    if (submissions?.length) passedLessons.push("light-01-shadow-tile");
  }
  return { rows, answers: answers ?? [], answersOffline: !answers, passedLessons };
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
  const checked = row?.passed
    ? (row.terms ?? []).flatMap((term) => {
        const label = term.label ?? criterionLabel(row.lessonId, term.id);
        return term.hit >= 1 && label ? [label] : [];
      })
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
        <ul className="album-evidence-list">
          {points.map(({ point, found }) => (
            <li key={point.id} className="album-evidence-point">
              <span className="album-evidence-title">{point.title}</span>
              {found.homeworkId ? (
                <button type="button" onClick={() => select(found.homeworkId!)}>查看这次练习</button>
              ) : (
                <a href={resumeHash({ unitId: unit.id, step: "learn", page: unit.steps.learn.readings.length })}>课堂作答 · {workDate(found.at)}</a>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="album-evidence-empty">{album.answersOffline ? "暂时读不到作答记录" : "完成本课实练或观察题后，学到的知识点会列在这里。"}</p>
      )}
      <h3>本次 Blender 实练</h3>
      {observations.length ? (
        <>
          <ul className="album-evidence-checks">
            {observations.slice(current * 5, current * 5 + 5).map((name) => (
              <li key={name}>{name}</li>
            ))}
          </ul>
          {pageCount > 1 && (
            <button type="button" className="album-evidence-more" onClick={() => setPage((current + 1) % pageCount)}>
              更多实练记录 · {current + 1}/{pageCount}
            </button>
          )}
        </>
      ) : (
        <p className="album-evidence-empty">{offline ? "暂时读不到工具记录" : "暂无可核对的操作记录"}</p>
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
  const pages = text.match(/[\s\S]{1,120}/gu) ?? [];
  return (
    <div className="album-artist-note">
      <p>{pages[page]}</p>
      {pages.length > 1 && (
        <button onClick={() => setPage((page + 1) % pages.length)}>
          翻阅落款 · {page + 1}/{pages.length}
        </button>
      )}
    </div>
  );
}

function AlbumPage({ unit, album }: { unit: Unit; album: Album }) {
  const { rows } = album;
  const [chosen, setChosen] = useState<string>();
  const [failed, setFailed] = useState(new Set<string>());
  const [loaded, setLoaded] = useState("");
  const [compare, setCompare] = useState(false);
  const comparisonButton = useRef<HTMLButtonElement | null>(null);
  const [zoom, setZoom] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const row = rows.find((item) => item.homeworkId === chosen) ?? coverOf(rows, failed);
  const src = row && imageOf(row);
  const broken = Boolean(src && failed.has(src));
  function select(id: string) {
    setChosen(id);
    setCompare(false);
  }
  const creating = row?.lessonId === "creation-01";
  const final = row && graduation(row) ? row.creation : undefined;
  const missingFiles = creating && row?.stepId === "submit" && row.passed && !final;
  const process = row && processOf(row, rows);
  const frame = process && checkFrame(process);
  const before = frame && earlierFrame(frame, rows.map(checkFrame));
  const retryIndex = row ? Math.max(0, practiceIndex(row, unit.id)) : 0;
  const retry = practiceHash(unit.id, retryIndex);
  const retryProcess = process ? practiceHash(unit.id, Math.max(0, practiceIndex(process, unit.id))) : retry;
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
                  : row || album.passedLessons.length
                    ? "成绩已存，尚缺画面"
                    : "这一页等你的作品"}
              </strong>
              <a href={retry}>{row ? "回练这一步补拍" : "开始本课实练"}</a>
            </div>
          )}
        </div>
        {row && (
          <div className={`album-caption${final ? " album-final" : ""}`}>
            <div>
              {final && (
                <p className="album-graduation">
                  {row.stars > 0 && <span>{Math.min(3, row.stars)} 星 · </span>}
                  完成结业创作
                </p>
              )}
              <h2 className={row.creation?.theme ? "album-theme-title" : undefined}>
                {row.creation?.theme || workTitle(row)}
              </h2>
              <p className="album-date">
                {final ? "" : row.frameUrl ? "过程原图 · " : ""}
                {workDate(row.savedAt)}
              </p>
              {missingFiles && (
                <p className="album-missing">
                  这次提交的成图或作品文件已缺失，请回到实练重新提交。
                </p>
              )}
              {!final && (
                <p className="album-score">
                  {creating
                    ? "创作过程"
                    : `${row.passed ? "已通过" : "继续练习"} · ${Math.round(row.score * 100)} 分`}
                  {!creating && row.stars > 0 && (
                    <span aria-label={`${row.stars} 星`}>
                      {"\u3000"}
                      {"★".repeat(Math.min(3, row.stars))}
                    </span>
                  )}
                </p>
              )}
              {final?.reflection && <ArtistNote key={row.homeworkId} text={final.reflection} />}
              {final?.selfAssessment?.length ? (
                <ul className="album-assessment" aria-label="我的素描自评">
                  {final.selfAssessment.map(tag => <li key={tag}>{tag}</li>)}
                </ul>
              ) : null}
            </div>
            <div className="album-history">
              <label className="album-history-field">
                <span>回看作业</span>
                <select value={row.homeworkId} onChange={(e) => select(e.target.value)}>
                  {rows.map((item, i) => (
                    <option key={item.homeworkId} value={item.homeworkId}>
                      第 {rows.length - i} 次 · {workTitle(item)} · {workDate(item.savedAt)}
                    </option>
                  ))}
                </select>
              </label>
              <button type="button" className="album-compare-btn" aria-haspopup="dialog" onClick={(event) => {
                comparisonButton.current = event.currentTarget;
                setCompare(true);
              }}>{final ? "回看创作过程原图" : "回看前后原图"}</button>
              {older && (
                <small>最近一次为 {workDate(latest.savedAt)}，此处展示较早的合格作品。</small>
              )}
              {final && (
                <div className="album-downloads">
                  {[
                    [final.renderUrl!, "我的结业作品.png", "保存渲染 PNG"],
                    [final.projectUrl!, "我的结业作品.blend", "保存可重开的 .blend 工程"],
                  ].map(([url, name, title]) => (
                    <Download key={name} url={url!} name={name!}>
                      {title!}
                    </Download>
                  ))}
                </div>
              )}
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
      {compare && row && frame && process && (
        <ArtworkDialog title="本步前后原图" onClose={() => {
          setCompare(false);
          comparisonButton.current?.focus();
        }}>
          <section className="receipt-sheet">
            <h2>{workTitle(process)}</h2>
            <OriginalFrames current={frame} before={before} href={retryProcess} />
          </section>
        </ArtworkDialog>
      )}
      {zoom && src && (
        <ArtworkDialog title="作品大图" onClose={() => {
          setZoom(false);
          trigger.current?.focus();
        }}>
          <LocalImage src={src} alt={row ? workTitle(row) : unit.title} />
        </ArtworkDialog>
      )}
    </>
  );
}

export function Portfolio() {
  const [selected, setSelected] = useState(units.at(-1)!.id);
  const [albums, setAlbums] = useState<Record<string, Album>>({});
  const [busy, setBusy] = useState(true);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    let retry: number | undefined;
    document.title = `我的画册 · ${courseTitle}`;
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
  const completed = units
    .filter((item) => albums[item.id]?.passedLessons.length === openDoLevels(item).length)
    .map((item) => item.id);
  const recordsReady = !busy && Object.keys(albums).length === units.length;
  const next = recordsReady ? nextUnit(completed) : undefined;
  const record = next && albums[next.id];
  const nextStep = next && record && nextPracticeStep(next, record.passedLessons, record.rows);
  return (
    <main className="blender-course album">
      <CourseTopbarUnit />
      <div className="album-spread">
        <header className="album-header">
          <div className="album-header-title">
            <h1>我的画册</h1>
            <p className="album-progress-count">
              {busy
                ? "正在翻开画册…"
                : recordsReady
                  ? `已完成 ${completed.length} / ${units.length} 个单元`
                  : "部分学习记录暂时读不到"}
            </p>
          </div>
          <div className="album-header-actions">
            {next && nextStep && (
              <a className="album-next-link" href={practiceHash(next.id, nextStep.index)}>
                下一项练习 · {next.title} · {nextStep.title}
              </a>
            )}
            <button type="button" className="album-refresh" disabled={busy} onClick={() => setRevision((n) => n + 1)}>
              重新读取
            </button>
          </div>
        </header>
        <nav className="album-index" aria-label="作品集单元">
          {units.map((chapter) => {
            const record = albums[chapter.id];
            const total = openDoLevels(chapter).length;
            const status = !record
              ? (busy ? "读取中" : "待核实")
              : record.passedLessons.length === total
                ? "已完成"
                : record.rows.length || record.passedLessons.length
                  ? "练习中"
                  : "待练习";
            return (
              <button
                key={chapter.id}
                aria-pressed={selected === chapter.id}
                onClick={() => setSelected(chapter.id)}
              >
                <small>{String(chapter.index + 1).padStart(2, "0")}</small>
                {record && <ChapterThumbnail key={revision} album={record} />}
                <strong>{chapter.title}</strong>
                <span className="album-index-status">
                  {status}
                  {record && <small>{record.passedLessons.length} / {total}</small>}
                </span>
              </button>
            );
          })}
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
