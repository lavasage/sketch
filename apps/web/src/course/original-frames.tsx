import { useState } from "react";
import { criterionLabel } from "../exercises/backend";
import { LocalImage } from "./local-image";
import { type CheckFrame, workDate } from "./portfolio-records";
import { practiceStyleGroup, styleFromRecord } from "./practice-styles";

function Frame({ data, label }: { data: CheckFrame; label: string }) {
  const [failed, setFailed] = useState(false);
  const [termPage, setTermPage] = useState(0);
  const [notePage, setNotePage] = useState<number | null>(null);
  const note = Array.from(data.reflection ?? "");
  const notePages = Math.ceil(note.length / 120);
  const style = styleFromRecord(data.lessonId, data.intentId);
  const terms = data.terms ?? [];
  const perPage = terms.some(term => term.advice) ? 1 : 3;
  const pages = Math.ceil(terms.length / perPage);
  return (
    <figure className="receipt-frame">
      <figcaption>
        <strong>{label}{style && ` · ${style.label}`}</strong>
        <span>{workDate(data.at)}</span>
      </figcaption>
      <div className="receipt-image">
        {notePage !== null ? (
          <div className="receipt-note">
            <p>{note.slice(notePage * 120, (notePage + 1) * 120).join("")}</p>
            {notePages > 1 && <button onClick={() => setNotePage((notePage + 1) % notePages)}>
              手记翻页 · {notePage + 1}/{notePages}
            </button>}
          </div>
        ) : data.frameUrl && !failed ? (
          <LocalImage
            src={data.frameUrl}
            alt={`${label}的实机作答图`}
            onFailed={() => setFailed(true)}
          />
        ) : (
          <p>{failed ? "这次检查的实机原图暂时无法读取。" : "这次检查未留存实机原图。"}</p>
        )}
      </div>
      <div className="receipt-terms" aria-label="判分证据">
        {note.length > 0 && <button onClick={() => setNotePage(notePage === null ? 0 : null)}>
          {notePage === null ? "读当时的手记" : "回看原图"}
        </button>}
        {!terms.length && <p>这次检查未留存逐项评分。</p>}
        {terms.slice(termPage * perPage, (termPage + 1) * perPage).map((term, i) => (
          <div key={term.id}>
            <p>
              <b>{term.hit >= 1 ? "✓ 达标" : "待调整"}</b>
              {term.label ?? criterionLabel(data.lessonId!, term.id) ?? `判分项 ${termPage * perPage + i + 1}`}
              <span>{term.hit >= 1 ? "已做到" : `完成 ${Math.round(term.hit * 100)}%`}</span>
            </p>
            {term.advice && term.hit < 1 && <small>{term.advice}</small>}
          </div>
        ))}
        {pages > 1 && (
          <button onClick={() => setTermPage((termPage + 1) % pages)}>
            翻看判分项 · {termPage + 1}/{pages}
          </button>
        )}
      </div>
    </figure>
  );
}

export function OriginalFrames({
  current,
  before,
  href,
  label,
}: {
  current: CheckFrame;
  before?: CheckFrame | undefined;
  href: string;
  label?: string | undefined;
}) {
  const [view, setView] = useState<"both" | "before" | "after">("both");
  const fixed =
    current.passed && before && !before.passed && before.attemptId === current.attemptId;
  const pair = before?.frameUrl && current.frameUrl;
  const beforeLabel = before?.passed ? "此前通过" : "此前未达标";
  const afterLabel = label ?? (fixed ? "修正通过" : current.passed ? "本次通过" : "本次未达标");
  return (
    <>
      <div className="receipt-controls">
        {practiceStyleGroup(current.lessonId) &&
          <span>{pair && current.cameraView === before?.cameraView && current.cameraView
            ? "同一机位 · 前后原图"
            : "想看两版？用同一相机视角，每种风格各检查一次。"}</span>}
        {pair &&
          (
            [
              ["before", "只看前图"],
              ["both", "前后并看"],
              ["after", "只看后图"],
            ] as const
          ).map(([mode, title]) => (
            <button
              type="button"
              key={mode}
              aria-pressed={view === mode}
              onClick={() => setView(mode)}
            >
              {title}
            </button>
          ))}
        <a href={href} onClick={(e) => e.currentTarget.closest("dialog")?.close()}>
          回练这一步补拍
        </a>
      </div>
      <div className="receipt-frames">
        {before && (!pair || view !== "after") && (
          <Frame key={before.homeworkId} data={before} label={beforeLabel} />
        )}
        {(!pair || view !== "before") && (
          <Frame key={current.homeworkId} data={current} label={afterLabel} />
        )}
      </div>
    </>
  );
}
