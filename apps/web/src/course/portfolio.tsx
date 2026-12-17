import { PaperPages } from "./paper-pages";
import { ArchiveButton } from "./album-archive";
import { KnowledgeSummary } from "./knowledge-summary";
import { OriginalFrames } from "./original-frames";
import { ArtworkDialog } from "./artwork-dialog";
import { useEffect, useRef, useState } from "react";
import {
  fetchLocalBlob,
  listHomework,
  requestLocal,
  requireClassroomSession,
  type HomeworkEntry,
} from "../blender-classroom-live";
import { criterionLabel } from "../exercises/backend";
import { courseTitle, findSkill, openDoLevels, units, type Unit } from "./course-data";
import {
  evidenceFromAnswers,
  evidenceFromHomework,
  listAnswers,
  readCachedAnswers,
  lookQuestionId,
  recordAnswerEvidence,
  type AnswerRecord,
} from "./knowledge";
import { lessonIdsForUnit, pointsForUnit } from "./knowledge-tree";
import { practiceHash, resumeHash } from "./resume-page";
import { LocalImage } from "./local-image";
import {
  type PassEvidence,
  checkFrame,
  coverOf,
  earlierFrame,
  practiceIndex,
  processOf,
  graduation,
  imageOf,
  lessonPassed,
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
type IndexRow = PassEvidence & { savedAt: string; preview?: string };
type Chapter = { rows: IndexRow[]; passedLessons: string[] };
type Directory = Record<string, Chapter>;

async function chapter(unit: Unit, rows: IndexRow[]): Promise<Chapter> {
  const levels = openDoLevels(unit);
  const passedLessons = levels.filter((id) => lessonPassed(id, rows));
  if (levels.includes("light-01-shadow-tile") && !rows.some(row => row.lessonId === "light-01-shadow-tile")) {
    const { submissions } = await requestLocal<{ submissions: unknown[] }>(
      "/submissions?lessonId=light-01-shadow-tile",
    );
    if (submissions?.length) passedLessons.push("light-01-shadow-tile");
  }
  return { rows, passedLessons };
}

function albumEvidence(unit: Unit, album: Album) {
  return [...evidenceFromHomework(album.rows), ...evidenceFromAnswers(unit.id, album.answers)];
}

async function loadAnswers(unitId: string) {
  const answers = await listAnswers(unitId);
  if (answers?.length !== 0) return answers;
  const cached = readCachedAnswers().find((a) => a.questionId === lookQuestionId(unitId));
  if (typeof cached?.choice !== "number" || typeof cached.answer !== "number") return answers;
  await recordAnswerEvidence({
    unitId,
    choice: cached.choice,
    answer: cached.answer,
    at: cached.at,
  });
  return listAnswers(unitId);
}

async function loadAlbum(unit: Unit, indexed?: Chapter): Promise<Album> {
  const lessons = indexed
    ? indexed.rows.map((row) => row.lessonId)
    : [...openDoLevels(unit), ...lessonIdsForUnit(unit.id)];
  const [lists, answers] = await Promise.all([
    Promise.all(
      [...new Set(lessons)].map(async (lesson) =>
        (await listHomework(lesson, { strict: true })).filter((item) => item.lessonId === lesson),
      ),
    ),
    loadAnswers(unit.id),
  ]);
  const rows = orderedWork(unit, lists.flat());
  const { passedLessons } = indexed ?? (await chapter(unit, rows));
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
  const evidence = albumEvidence(unit, album);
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
      <h3>本课知识</h3>
      {points.length ? (
        <ul className="album-evidence-list">
          {points.map(({ point, found }) => (
            <li key={point.id} className="album-evidence-point">
              <span className="album-evidence-title">{point.title}</span>
              {found.homeworkId ? (
                <button type="button" onClick={() => select(found.homeworkId!)}>
                  查看这次练习
                </button>
              ) : (
                <a
                  href={resumeHash({
                    unitId: unit.id,
                    step: "learn",
                    page: unit.steps.learn.readings.length,
                  })}
                >
                  课堂作答 · {workDate(found.at)}
                </a>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="album-evidence-empty">
          {album.answersOffline
            ? "暂时读不到作答记录"
            : "完成本课实练或观察题后，学到的知识点会列在这里。"}
        </p>
      )}
      <h3>练习要点与工具</h3>
      {observations.length ? (
        <>
          <ul className="album-evidence-checks">
            {observations.slice(current * 5, current * 5 + 5).map((name) => (
              <li key={name}>{name}</li>
            ))}
          </ul>
          {pageCount > 1 && (
            <button
              type="button"
              className="album-evidence-more"
              onClick={() => setPage((current + 1) % pageCount)}
            >
              更多记录 · {current + 1}/{pageCount}
            </button>
          )}
        </>
      ) : (
        <p className="album-evidence-empty">
          {offline ? "暂时读不到工具记录" : "暂无可核对的操作记录"}
        </p>
      )}
      <a className="album-review" href={`#/unit/${unit.id}/gain`}>
        回看本课
      </a>
    </aside>
  );
}

function workKey(row: IndexRow & { homeworkId?: string }) {
  return row.lessonId === "creation-01" ? row.homeworkId ?? row.savedAt : row.lessonId + "/" + (row.stepId ?? "");
}

function AlbumPage({ unit, album, turn }: { unit: Unit; album: Album; turn: (id: string) => void }) {
  const [history, setHistory] = useState(false);
  const [details, setDetails] = useState(false);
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
  const [badPreview, setBadPreview] = useState<string>();
  const preview =
    src && src !== badPreview && src.endsWith("/image.png") ? src + "?size=album" : src;
  const broken = Boolean(src && failed.has(src));
  function select(id: string) {
    setChosen(id);
    setCompare(false);
  }
  const editions = new Map<string, HomeworkEntry[]>();
  if (history) for (const item of rows) {
    if (!imageOf(item)) continue;
    const key = workKey(item);
    if (!editions.has(key)) editions.set(key, []);
    editions.get(key)!.push(item);
  }
  const creating = row?.lessonId === "creation-01";
  const final = row && graduation(row) ? row.creation : undefined;
  const missingFiles = creating && row?.stepId === "submit" && row.passed && !final;
  const process = row && processOf(row, rows);
  const frame = process && checkFrame(process);
  const before = frame && earlierFrame(frame, rows.map(checkFrame));
  const retryIndex = row ? Math.max(0, practiceIndex(row, unit.id)) : 0;
  const retry = practiceHash(unit.id, retryIndex);
  const retryProcess = process
    ? practiceHash(unit.id, Math.max(0, practiceIndex(process, unit.id)))
    : retry;
  return (
    <>
      <section className="album-work" aria-label="习作画面">
        <header><span>{unit.title}</span><span>{final ? "结业作品" : "课堂习作"}</span></header>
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
                src={preview ?? src}
                alt={row ? workTitle(row) : unit.title}
                onLoaded={() => setLoaded(src)}
                onFailed={() =>
                  preview !== src ? setBadPreview(src) : setFailed((prev) => new Set(prev).add(src))
                }
              />
            </button>
          ) : (
            <div className="album-empty">
              <strong>
                {broken || (failed.size && !chosen)
                  ? "这张作品暂时打不开"
                  : row || album.passedLessons.length
                    ? "练习已记录，未找到原图"
                    : "这一页等你的作品"}
              </strong>
              <a href={row ? retry : "#/unit/" + unit.id + "/learn"}>{row ? "返回练习" : "查看本课"}</a>
            </div>
          )}
        </div>
        <div className="album-caption">
          {row && <>
            <div>
              <h2>{final?.title || workTitle(row)}</h2>
              <p className="album-date">{final ? "主题 · " + final.theme + "　" : ""}{workDate(row.savedAt)}</p>
              {final?.reflection && <PaperPages key={row.homeworkId}><p>{final.reflection}</p></PaperPages>}
              {missingFiles && <p>作品文件不完整，请回到创作台重新入册。</p>}
            </div>
            <div className="album-history">
              {rows.filter(imageOf).length > 1 && <button type="button" aria-haspopup="dialog" onClick={() => setHistory(true)}>选择习作</button>}
              {final ? <div className="album-downloads">
                <Download url={final.renderUrl!} name="我的结业作品.png">保存成图</Download>
                <Download url={final.projectUrl!} name="我的结业作品.blend">保存工程</Download>
              </div> : <>
                <button type="button" onClick={() => setDetails(true)}>练习记录</button>
                {frame && <button type="button" aria-haspopup="dialog" onClick={event => {
                  comparisonButton.current = event.currentTarget;
                  setCompare(true);
                }}>对照原图</button>}
              </>}
            </div>
          </>}
        </div>
        <footer className="folio">
          <button disabled={!unit.index} onClick={() => turn(units[unit.index - 1]!.id)}>← 上一单元</button>
          <span>{String(unit.index + 1).padStart(2, "0")}　/　08</span>
          <button disabled={unit.index === units.length - 1} onClick={() => turn(units[unit.index + 1]!.id)}>下一单元 →</button>
        </footer>
      </section>

      {history && <ArtworkDialog title="选择习作" closeLabel="返回画册" onClose={() => setHistory(false)}>
        <section className="album-detail">
          <h2>{unit.title} · 选择习作</h2>
          {Array.from(editions, ([key, items]) => {
            const latest = items[0];
            if (!latest) return null;
            const entry = (item: HomeworkEntry) => (
              <button key={item.homeworkId} type="button" aria-current={row === item ? "true" : undefined}
                onClick={() => { select(item.homeworkId); setHistory(false); }}>
                <span>{item.creation?.title || workTitle(item)}</span>
                <small>{!creating && (item.pointShadowCommandId === item.commandId ? "点光对照 · " : item.passed ? "通过 · " : "待调整 · ")}{workDate(item.savedAt)}</small>
              </button>
            );
            return <div key={key} className="work-editions">
              {entry(latest)}
              {items.length > 1 && <details open={items.slice(1).includes(row!)}>
                <summary>早期画面 · {items.length - 1}</summary>
                {items.slice(1).map(entry)}
              </details>}
            </div>;
          })}
        </section>
      </ArtworkDialog>}
      {details && row && <ArtworkDialog title="练习记录" closeLabel="返回画册" onClose={() => setDetails(false)}>
        <div className="album-detail">
          <h2>{workTitle(row)}</h2>
          <p>{workDate(row.savedAt)}　{!creating && (row.pointShadowCommandId === row.commandId ? "点光对照" : row.passed ? "已通过" : "待调整")}</p>
          <WorkEvidence unit={unit} album={album} row={row} select={id => { select(id); setDetails(false); }} />
        </div>
      </ArtworkDialog>}
      {compare && row && frame && process && (
        <ArtworkDialog
          title="练习前后对照"
          onClose={() => {
            setCompare(false);
            comparisonButton.current?.focus();
          }}
        >
          <section className="receipt-sheet">
            <h2>{workTitle(process)}</h2>
            <OriginalFrames current={frame} before={before} href={retryProcess} />
          </section>
        </ArtworkDialog>
      )}
      {zoom && src && (
        <ArtworkDialog
          title="作品大图"
          onClose={() => {
            setZoom(false);
            trigger.current?.focus();
          }}
        >
          <LocalImage src={src} alt={row ? workTitle(row) : unit.title} />
        </ArtworkDialog>
      )}
    </>
  );
}

function validIndexRow(value: unknown): value is IndexRow {
  if (!value || typeof value !== "object") return false;
  const row = value as Partial<IndexRow>;
  return (
    typeof row.lessonId === "string" &&
    typeof row.attemptId === "string" &&
    typeof row.passed === "boolean" &&
    typeof row.savedAt === "string" &&
    (row.stepId === undefined || typeof row.stepId === "string") &&
    (row.preview === undefined ||
      (typeof row.preview === "string" && row.preview.startsWith("/local-blender/v1/homework/")))
  );
}

async function readDirectory() {
  await requireClassroomSession();
  const response = await requestLocal<{ album?: unknown[] }>("/capabilities?include=album").catch(
    () => undefined,
  );
  const index =
    Array.isArray(response?.album) && response.album.every(validIndexRow)
      ? response.album.reverse()
      : undefined;
  const directory: Directory = {};
  const loaded: Record<string, Album> = {};
  await Promise.all(
    units.map(async (unit) => {
      try {
        if (index && unit.id !== "creation") {
          directory[unit.id] = await chapter(unit, orderedWork(unit, index));
        } else {
          const album = await loadAlbum(unit);
          loaded[unit.id] = album;
          directory[unit.id] = album;
        }
      } catch {
        // A missing chapter stays unknown until the next refresh.
      }
    }),
  );
  return { directory, loaded };
}

import { AlbumTabs, CollectionPage } from "./collection-page";

export function Portfolio({ collection = false }: { collection?: boolean } = {}) {
  const [selected, setSelected] = useState<string>();
  return collection ? <CollectionPage /> : <AlbumBrowser selected={selected} select={setSelected} />;
}

function AlbumBrowser({ selected, select }: {
  selected: string | undefined;
  select: (id: string) => void;
}) {
  const [review, setReview] = useState(false);
  const [directory, setDirectory] = useState<Directory>({});
  const [albums, setAlbums] = useState<Record<string, Album>>({});
  const [busy, setBusy] = useState(true);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    let retry: number | undefined;
    document.title = `我的画册 · ${courseTitle}`;
    async function read() {
      const { directory, loaded } = await readDirectory().catch(() => ({
        directory: {} as Directory,
        loaded: {} as Record<string, Album>,
      }));
      if (!active) return;
      setDirectory(directory);
      setAlbums((previous) => ({ ...previous, ...loaded }));
      setBusy(false);
      if (Object.keys(directory).length < units.length) retry = window.setTimeout(read, 5000);
    }
    void read();
    return () => {
      active = false;
      window.clearTimeout(retry);
    };
  }, []);
  const recent = units.reduce(
    (best, item) =>
      (directory[item.id]?.rows[0]?.savedAt ?? "") > (directory[best.id]?.rows[0]?.savedAt ?? "")
        ? item
        : best,
    units[0]!,
  );
  const unit = units.find((item) => item.id === selected) ?? recent;
  const album = albums[unit.id];
  const indexed = directory[unit.id];
  useEffect(() => {
    if (!indexed || album) return;
    let active = true;
    let retry: number | undefined;
    setFailed(false);
    async function open() {
      try {
        const detail = await loadAlbum(unit, indexed);
        if (active) {
          setAlbums((previous) => ({ ...previous, [unit.id]: detail }));
          setDirectory((previous) => ({ ...previous, [unit.id]: detail }));
        }
      } catch {
        if (!active) return;
        setFailed(true);
        retry = window.setTimeout(open, 5000);
      }
    }
    void open();
    return () => {
      active = false;
      window.clearTimeout(retry);
    };
  }, [album, unit, indexed]);
  const completed = units
    .filter((item) => directory[item.id]?.passedLessons.length === openDoLevels(item).length)
    .map((item) => item.id);
  const recordsReady = !busy && Object.keys(directory).length === units.length;
  return (
    <main className="blender-course album">
      <CourseTopbarUnit />
      <div className="album-spread">
        <header className="album-header">
          <div className="album-header-title">
            <h1>我的画册</h1>
            <AlbumTabs />
            <p className="album-progress-count">
              {busy
                ? "正在翻开画册…"
                : recordsReady
                  ? `已完成 ${completed.length} / ${units.length} 个单元`
                  : "部分学习记录暂时读不到"}
            </p>
          </div>
        </header>
        <div className="sketchbook">
        <div className="album-directory">
          <header><h2>习作目录</h2><span>素描 · 八单元</span></header>
          <nav className="album-index" aria-label="作品集单元">
            {units.map(chapter => {
              const record = directory[chapter.id];
              const total = record && new Set(record.rows.map(workKey)).size;
              return <button key={chapter.id} aria-pressed={unit.id === chapter.id}
                onClick={() => { select(chapter.id); setReview(false); }}>
                <small>{String(chapter.index + 1).padStart(2, "0")}</small>
                <strong>{chapter.title}</strong>
                <span>{total === undefined ? "…" : total ? total + (chapter.id === "creation" ? " 幅" : " 项") : "—"}</span>
              </button>;
            })}
          </nav>
          <footer>
            <button type="button" disabled={!album} onClick={() => setReview(!review)}>
              {review ? "← 返回习作" : "学习记录"}
            </button>
            <a href={resumeHash({ unitId: unit.id, step: "gain", page: 0 })}>回看本课 →</a>
          </footer>
        </div>
        {album && review ? (
          <section key={unit.id} className="album-records">
            <header>
              <h2>{unit.title}</h2>
              <ArchiveButton unit={unit} />
            </header>
            <KnowledgeSummary
              unitId={unit.id}
              formal={albumEvidence(unit, album)}
              answersMissing={album.answersOffline}
            />
          </section>
        ) : album ? (
          <AlbumPage key={unit.id} unit={unit} album={album} turn={select} />
        ) : (
          <p className="album-offline" role="status">
            {busy || (indexed && !failed)
              ? "正在读取本课作业…"
              : "暂时读不到本课作业。恢复连接后会自动翻开。"}
          </p>
        )}
        </div>
      </div>
    </main>
  );
}
