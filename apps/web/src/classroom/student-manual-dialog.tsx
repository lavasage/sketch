import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { PaperPages } from "../course/paper-pages";
import { MANUAL_FILENAME, organizeStudentManual } from "./student-manual";

const MANUAL_URL = `${import.meta.env.BASE_URL}downloads/${encodeURIComponent(MANUAL_FILENAME)}`;

const tabs = [
  { id: "prepare", label: "课前准备与界面" },
  { id: "shortcuts", label: "常用操作" },
  { id: "units", label: "八单元练习指南" },
  { id: "album", label: "画册与常见问题" },
] as const;

type Tab = (typeof tabs)[number]["id"];
type Manual = Awaited<ReturnType<typeof loadManual>>;

async function loadManual(signal: AbortSignal) {
  const [response, { default: MarkdownIt }] = await Promise.all([
    fetch(MANUAL_URL, { signal }),
    import("markdown-it"),
  ]);
  if (!response.ok) throw new Error("手册下载失败");

  const source = organizeStudentManual(await response.text());
  // The reader accepts Markdown formatting only. Raw HTML in the source stays text.
  const renderer = new MarkdownIt({ html: false });
  return {
    prepare: renderer.render(source.prepare.replace(/^# .+\n/, "")),
    shortcuts: renderer.render(source.shortcuts),
    units: {
      intro: renderer.render(source.units.intro),
      chapters: source.units.chapters.map(({ id, label, markdown }) => ({
        id,
        label,
        html: renderer.render(markdown),
      })),
    },
    album: renderer.render(source.album),
  };
}

export function StudentManualDialog({ onClose, unit }: { onClose: () => void; unit?: number }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const backdropPressed = useRef(false);
  const [activeTab, setActiveTab] = useState<Tab>(unit ? "units" : "prepare");
  const [attempt, setAttempt] = useState(0);
  const [manual, setManual] = useState<Manual | "error">();

  useEffect(() => {
    dialog.current?.showModal();
    closeButton.current?.focus();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadManual(controller.signal).then(
      (result) => {
        if (!controller.signal.aborted) setManual(result);
      },
      () => {
        if (!controller.signal.aborted) setManual("error");
      },
    );
    return () => controller.abort();
  }, [attempt]);

  function moveTab(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const next = {
      ArrowLeft: (index + tabs.length - 1) % tabs.length,
      ArrowRight: (index + 1) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    }[event.key];
    if (next === undefined) return;
    const tab = tabs[next]!;
    event.preventDefault();
    setActiveTab(tab.id);
    dialog.current?.querySelector<HTMLButtonElement>(`#manual-tab-${tab.id}`)?.focus();
  }

  const [chapterId, setChapterId] = useState("manual-unit-" + String(unit ?? 1).padStart(2, "0"));

  function closeManual() {
    dialog.current?.close();
    onClose();
  }

  function wrapFocus(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.key !== "Tab") return;
    const controls = [
      ...event.currentTarget.querySelectorAll<HTMLElement>(
        'button:not(:disabled), a[href], [tabindex="0"]',
      ),
    ].filter((control) => control.tabIndex >= 0 && !control.closest("[hidden]"));
    const first = controls[0];
    const last = controls.at(-1);
    const focused = document.activeElement;
    const atEnd =
      focused === last ||
      (focused instanceof HTMLElement && focused.tabIndex === -1 && last?.contains(focused));
    if (event.shiftKey ? focused !== first : !atEnd) return;
    event.preventDefault();
    (event.shiftKey ? last : first)?.focus();
  }

  function renderPanel() {
    if (!manual) {
      return (
        <p className="student-manual-message" role="status">
          正在读取手册…
        </p>
      );
    }
    if (manual === "error") {
      return (
        <div className="student-manual-message">
          <p role="alert">手册暂时无法读取。</p>
          <button
            type="button"
            className="game-secondary"
            onClick={() => {
              setManual(undefined);
              setAttempt((current) => current + 1);
              closeButton.current?.focus();
            }}
          >
            重试读取
          </button>
        </div>
      );
    }
    if (activeTab !== "units") {
      return (
        <div className="student-manual-reader">
          <PaperPages key={activeTab}>
            <article className="student-manual-text" dangerouslySetInnerHTML={{ __html: manual[activeTab] }} />
          </PaperPages>
        </div>
      );
    }
    const chapter = manual.units.chapters.find(item => item.id === chapterId) ?? manual.units.chapters[0]!;
    return <>
      <nav className="student-manual-contents" aria-label="八单元目录">
        {manual.units.chapters.map(({ id, label }) => (
          <button key={id} type="button" aria-controls="manual-chapter" aria-current={chapter.id === id ? "location" : undefined}
            onClick={() => setChapterId(id)}>{label}</button>
        ))}
      </nav>
      <div className="student-manual-reader" id="manual-chapter">
        <PaperPages key={chapter.id}>
          <article className="student-manual-text">
            {chapter === manual.units.chapters[0] && <div dangerouslySetInnerHTML={{ __html: manual.units.intro }} />}
            <section aria-label={chapter.label} dangerouslySetInnerHTML={{ __html: chapter.html }} />
          </article>
        </PaperPages>
      </div>
    </>;
  }

  return (
    <dialog
      ref={dialog}
      className="student-manual"
      aria-labelledby="student-manual-title"
      onCancel={(event) => {
        event.preventDefault();
        closeManual();
      }}
      onKeyDown={wrapFocus}
      onPointerDown={(event) => {
        backdropPressed.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        if (backdropPressed.current && event.target === event.currentTarget)
          closeManual();
      }}
    >
      <header className="student-manual-header">
        <h2 id="student-manual-title">3D 光影画室 · 学生自学手册</h2>
        <div className="student-manual-actions">
          <a href={MANUAL_URL} download={MANUAL_FILENAME}>
            下载完整手册 (.md)
          </a>
          <button
            ref={closeButton}
            type="button"
            className="game-secondary"
            onClick={closeManual}
          >
            关闭
          </button>
        </div>
      </header>
      <div role="tablist" aria-label="手册分区" className="student-manual-tabs">
        {tabs.map(({ id, label }, index) => (
          <button
            key={id}
            id={`manual-tab-${id}`}
            type="button"
            role="tab"
            aria-selected={id === activeTab}
            aria-controls={`manual-panel-${id}`}
            tabIndex={id === activeTab ? 0 : -1}
            onClick={() => setActiveTab(id)}
            onKeyDown={(event) => moveTab(event, index)}
          >
            {label}
          </button>
        ))}
      </div>
      {tabs.map(({ id }) => (
        <div
          key={id}
          id={`manual-panel-${id}`}
          className="student-manual-panel"
          role="tabpanel"
          aria-labelledby={`manual-tab-${id}`}
          hidden={id !== activeTab}
        >
          {id === activeTab && renderPanel()}
        </div>
      ))}
    </dialog>
  );
}
