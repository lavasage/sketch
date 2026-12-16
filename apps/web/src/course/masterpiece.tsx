import { useEffect, useRef, useState, type CSSProperties } from "react";
import { isGraduationWork, listHomework } from "../blender-classroom-live";
import { ArtworkDialog } from "./artwork-dialog";
import { LocalImage } from "./local-image";
import { collect, coverOf, creditOf, useCollection, workOf } from "./collection";
import { units, type Unit } from "./course-data";
import { practiceHash } from "./resume-page";
import type { Progress } from "./progress";

function GraduationComparison() {
  const [image, setImage] = useState<string | null>();
  useEffect(() => {
    let active = true;
    void listHomework("creation-01", { strict: true })
      .then((rows) => {
        if (active) setImage(rows.find(isGraduationWork)?.creation?.renderUrl ?? null);
      })
      .catch(() => {
        if (active) setImage(null);
      });
    return () => {
      active = false;
    };
  }, []);
  if (image) return <LocalImage src={image} alt="我的结业作品" onFailed={() => setImage(null)} />;
  return image === null ? <p>暂时读不到本机的结业作品。</p> : <p>正在读取我的作品…</p>;
}

function Study({ unit }: { unit: Unit }) {
  const [layer, setLayer] = useState(0);
  const work = workOf(unit);
  const id = unit.id;
  const space = id === "space";
  const focus = space
    ? (
        [
          [74, 56],
          [44, 68],
          [18, 44],
        ] as const
      )[layer - 1]
    : work.focus;
  return (
    <div className="study-view">
      <div className={"study-stage" + (layer && id === "creation" ? " comparing" : "")}>
        <div
          className="study-image"
          style={{ aspectRatio: work.ratio, "--ratio": work.ratio } as CSSProperties}
        >
          <img src={coverOf(unit)} alt={creditOf(unit)} />
          {layer > 0 &&
            id !== "creation" &&
            (id === "perspective" || id === "structure" || id === "composition" ? (
              <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                <path
                  d={
                    id === "perspective"
                      ? "M2 63 43 78 99 40 M2 89 43 78 99 87"
                      : id === "structure"
                        ? "M28 12H74V44H28Z M28 28 50 12 74 28 50 44Z M33 52V70 M82 52V70 M17 81H86L98 70"
                        : "M10 81 67 20 93 81Z M67 0V100 M0 33H100"
                  }
                />
              </svg>
            ) : (
              <span
                className="study-lens"
                style={{
                  left: focus![0] + "%",
                  top: focus![1] + "%",
                  backgroundImage: "url(" + coverOf(unit) + ")",
                  backgroundPosition:
                    (focus![0] * 10 - 50) / 9 + "% " + (focus![1] * 10 - 50) / 9 + "%",
                }}
              />
            ))}
        </div>
        {layer > 0 && id === "creation" && <GraduationComparison />}
      </div>
      <div className="study-caption">
        <strong>{creditOf(unit)}</strong>
        <span>
          {work.date} · {work.medium} · {work.museum}
        </span>
        <button
          type="button"
          aria-pressed={Boolean(layer)}
          onClick={() => setLayer((layer + 1) % (space ? 4 : 2))}
        >
          {space ? ["看前景", "看中景", "看远景", "看原画"][layer] : layer ? "看原画" : work.prompt}
        </button>
        <p>{work.detail}</p>
      </div>
    </div>
  );
}

function paperSound() {
  if (!window.AudioContext) return;
  try {
    const audio = new AudioContext();
    const sound = audio.createBuffer(1, Math.floor(audio.sampleRate * 0.19), audio.sampleRate);
    const samples = sound.getChannelData(0);
    for (let i = 0; i < samples.length; i++) {
      const t = i / audio.sampleRate;
      samples[i] =
        0.1 * (Math.random() - 0.5) * Math.exp(-22 * t) +
        0.13 * Math.sin(620 * t) * Math.exp(-54 * t);
    }
    const source = audio.createBufferSource();
    source.buffer = sound;
    source.connect(audio.destination);
    source.onended = () => void audio.close();
    source.start();
  } catch {
    /* 声音不可用时仍保留视觉反馈。 */
  }
}

function stampAndFile(card: HTMLElement | null) {
  if (!card || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const target = document.querySelector('.course-header a[href="#/portfolio"]');
  if (!target) return;
  const box = card.getBoundingClientRect(),
    end = target.getBoundingClientRect();
  const scale = box.width / card.offsetWidth;
  const dx = (end.left + end.width / 2 - box.left - box.width / 2) / scale;
  const dy = (end.top + end.height / 2 - box.top - box.height / 2) / scale;
  const copy = card.cloneNode(true) as HTMLElement;
  copy.setAttribute("aria-hidden", "true");
  copy.inert = true;
  const mark = document.createElement("span");
  mark.className = "print-seal";
  copy.append(mark);
  copy.classList.add("filing-print");
  card.parentElement!.append(copy);
  paperSound();
  mark.animate(
    [
      { transform: "rotate(-12deg) scale(2.2)", opacity: 0 },
      { transform: "rotate(-9deg)", opacity: 1 },
    ],
    230,
  );
  const motion = copy.animate(
    [
      { transform: "none" },
      { transform: "translateY(-14px) rotate(-3deg)", offset: 0.36 },
      { transform: "translate(" + dx + "px," + dy + "px) scale(.035)", opacity: 0.2 },
    ],
    { duration: 1120, easing: "ease-in-out" },
  );
  motion.onfinish = motion.oncancel = () => copy.remove();
}

export function Masterpiece({
  unit,
  progress,
  album = false,
}: {
  unit: Unit;
  progress?: Progress | undefined;
  album?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState(false);
  const card = useRef<HTMLButtonElement>(null);
  const owned = useCollection();
  const work = workOf(unit);
  const taken = owned.has(unit.id);
  const graduated = unit.id === "creation" && progress?.free;
  const unlocked = taken || graduated || progress?.completedUnits.includes(unit.id);
  const number = String(unit.index + 1).padStart(2, "0");
  const pending = progress?.unitSteps?.[unit.id]?.findIndex((done) => !done) ?? 0;
  const dialog = open && (
    <ArtworkDialog
      title={creditOf(unit)}
      onClose={() => {
        setOpen(false);
        card.current?.focus();
      }}
    >
      <Study unit={unit} />
    </ArtworkDialog>
  );
  if (album)
    return (
      <>
        <button type="button" ref={card} className="album-print" onClick={() => setOpen(true)}>
          <img src={coverOf(unit)} alt="" />
          <strong>{creditOf(unit)}</strong>
          <small>
            {number} {unit.title}
          </small>
          <span className="print-seal" aria-hidden="true" />
        </button>
        {dialog}
      </>
    );
  return (
    <section className="gain-art" aria-label="本章藏品">
      <div className="gain-art-label">
        <span>本章名画</span>
        <a href="#/portfolio/collection">
          名画收藏 {owned.size} / {units.length} →
        </a>
      </div>
      <div className="gain-mount">
        <button
          type="button"
          ref={card}
          disabled={!unlocked}
          className="gain-print"
          aria-label={unlocked ? "放大鉴赏" : "本章画作"}
          onClick={() => setOpen(true)}
        >
          <img src={coverOf(unit)} alt={unlocked ? creditOf(unit) : ""} />
          {(taken || graduated) && <span className="print-seal" aria-hidden="true" />}
        </button>
      </div>
      {unlocked ? (
        <>
          <div className="art-caption">
            <div>
              <h2>{creditOf(unit)}</h2>
              <p>
                {work.date} · {work.medium} · {work.museum}
              </p>
            </div>
            {taken ? (
              <span className="art-owned" role="status">
                已收入画册
              </span>
            ) : (
              <button
                className="course-primary"
                type="button"
                onClick={() => {
                  const result = collect(unit);
                  setError(result === "failed");
                  if (result === "new") stampAndFile(card.current);
                }}
              >
                收入我的画册
              </button>
            )}
          </div>
          <p className="art-note">{graduated ? <><strong>八课已毕，画室常开。</strong> 在 Blender「课堂」中可自由练习，无需打开网页。</> : work.detail}</p>
          {error && <span role="alert">无法保存，请允许浏览器存储后重试。</span>}
        </>
      ) : (
        <div className="art-caption">
          <h2>
            {!progress
              ? "正在读取进度…"
              : progress.unavailable
                ? "连接助手后查看进度"
                : unit.id === "creation"
                  ? "提交作品与自评，解锁本章名画"
                  : "完成本章实练，解锁这幅画"}
          </h2>
          {progress && (
            <a
              className="art-next"
              href={progress.unavailable ? "#prepare" : practiceHash(unit.id, Math.max(0, pending))}
            >
              {progress.unavailable ? "准备工具" : "去练习"}
            </a>
          )}
        </div>
      )}
      {dialog}
    </section>
  );
}
