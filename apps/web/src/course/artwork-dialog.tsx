import { useEffect, useRef, type ReactNode } from "react";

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
