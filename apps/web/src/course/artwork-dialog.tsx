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
          "button:not(:disabled), a[href]",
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
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className={`artwork-zoom ${className}`}
        aria-label={`放大查看：${caption}`}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        {children}
        <span className="artwork-zoom-mark" aria-hidden="true" />
      </button>
      {open && (
        <ArtworkDialog
          title={caption}
          onClose={() => {
            setOpen(false);
            trigger.current?.focus();
          }}
        >
          <div className="enlarged-plate">
            <img src={src} alt={caption} />
            <p>
              {caption}
              {credit && <small>{credit}</small>}
            </p>
          </div>
        </ArtworkDialog>
      )}
    </>
  );
}
