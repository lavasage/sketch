import { useEffect, useRef, type ReactNode } from "react";

export function ArtworkDialog({
  title,
  onClose,
  children,
}: {
  title: string;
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
        if (event.key === "Tab") event.preventDefault();
      }}
    >
      <button
        type="button"
        className="course-secondary"
        autoFocus
        onClick={() => dialog.current?.close()}
      >
        关闭大图
      </button>
      {children}
    </dialog>
  );
}
