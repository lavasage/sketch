import { useState } from "react";
import { criterionLabel } from "../exercises/backend";
import { LocalImage } from "./local-image";
import { type CheckFrame, workDate } from "./portfolio-records";

function Frame({ data, label }: { data: CheckFrame; label: string }) {
  const [failed, setFailed] = useState(false);
  const [termPage, setTermPage] = useState(0);
  const terms = data.terms ?? [];
  const pages = Math.ceil(terms.length / 3);
  return (
    <figure className="receipt-frame">
      <figcaption>
        <strong>{label}</strong>
        <span>{workDate(data.at)}</span>
      </figcaption>
      <div className="receipt-image">
        {data.frameUrl && !failed ? (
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
        {!terms.length && <p>这次检查未留存逐项评分。</p>}
        {terms.slice(termPage * 3, termPage * 3 + 3).map((term, i) => (
          <p key={term.id}>
            <b>{term.hit >= 1 ? "✓ 达标" : "待调整"}</b>
            {criterionLabel(data.lessonId!, term.id) ?? `判分项 ${termPage * 3 + i + 1}`}
            <span>命中 {Math.round(term.hit * 100)}%</span>
          </p>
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
