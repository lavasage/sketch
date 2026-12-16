import { retryOriginal } from "./course-preview";
import { useEffect, useRef, useState, type ReactNode } from "react";

export function ArtworkDialog({
  title,
  closeLabel = "关闭大图",
  onClose,
  children,
}: {
  title: string;
  closeLabel?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="artwork-dialog"
      aria-label={title}
      onClose={onClose}
      onKeyDown={(event) => {
        if (event.key !== "Tab") return;
        const controls = event.currentTarget.querySelectorAll<HTMLElement>(
          'button:not(:disabled), select:not(:disabled), a[href], [tabindex="0"]',
        );
        const first = controls[0];
        const last = controls[controls.length - 1];
        const edge = event.shiftKey ? first : last;
        if (document.activeElement === edge) {
          event.preventDefault();
          (event.shiftKey ? last : first)?.focus();
        }
      }}
    >
      <button
        type="button"
        className="course-secondary"
        autoFocus
        onClick={() => dialog.current?.close()}
      >
        {closeLabel}
      </button>
      {children}
    </dialog>
  );
}

/** Keep the plate, its attribution and the reader's keyboard position together. */
export function ArtworkZoom({
  src,
  caption,
  credit,
  children,
  className = "",
}: {
  src: string;
  caption: string;
  credit?: string | undefined;
  children: ReactNode;
  className?: string;
}) {
  const [view, setView] = useState<"auto" | "detail" | "fit" | null>(null);
  const [result, setResult] = useState<{ src: string; ok: boolean }>();
  const pending = result?.src !== src;
  const failed = !pending && !result.ok;
  const detail = view === "detail";
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className={`artwork-zoom ${className}`}
        aria-label={failed ? `重新加载：${caption}` : `放大查看：${caption}`}
        aria-busy={pending}
        onLoadCapture={(event) => {
          if (event.target instanceof HTMLImageElement) setResult({ src, ok: true });
        }}
        onErrorCapture={(event) => {
          if (event.target instanceof HTMLImageElement && !retryOriginal(event.target)) {
            setResult({ src, ok: false });
          }
        }}
        aria-haspopup="dialog"
        onClick={(event) => {
          if (!failed) return setView("auto");
          const image = event.currentTarget.querySelector("img");
          if (image) {
            setResult(undefined);
            image.src = src;
          }
        }}
      >
        {children}
        {pending || failed ? (
          <span className="plate-state">{failed ? "图片未加载 · 点击重试" : "图片加载中…"}</span>
        ) : <span className="artwork-zoom-mark" aria-hidden="true" />}
      </button>
      {view && (
        <ArtworkDialog
          title={caption}
          onClose={() => {
            setView(null);
            trigger.current?.focus();
          }}
        >
          <button
            type="button"
            className="course-secondary"
            onClick={() => setView(detail ? "fit" : "detail")}
          >
            {detail ? "适应整图" : "放大看细节"}
          </button>
          <p className="plate-caption">
            {caption}
            {credit && <small>{credit}</small>}
          </p>
          <div
            className="enlarged-plate"
            role="region"
            aria-label="图版浏览区"
            tabIndex={detail ? 0 : -1}
            data-detail={detail}
          >
            <img
              src={src}
              alt={caption}
              onLoad={({ currentTarget: image }) => {
                const ratio = image.naturalWidth / image.naturalHeight;
                image.style.setProperty("--plate-ratio", String(ratio));
                const initialView = ratio < 1 ? "detail" : "fit";
                setView((current) => (current === "auto" ? initialView : current));
              }}
            />
          </div>
        </ArtworkDialog>
      )}
    </>
  );
}
