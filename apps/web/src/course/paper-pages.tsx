import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import "./paper-pages.css";

/** The browser breaks lines and columns using the actual font and available page size. */
export function PaperPages({ children }: { children: ReactNode }) {
  const sheet = useRef<HTMLDivElement>(null);
  const [count, setCount] = useState(1);
  const [page, turn] = useState(0);
  const current = Math.min(page, count - 1);
  useLayoutEffect(() => {
    const node = sheet.current!;
    function measure() {
      if (node.clientWidth) setCount(Math.max(1, Math.round((node.scrollWidth + 20) / (node.clientWidth + 20))));
    }
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    document.fonts.addEventListener("loadingdone", measure);
    measure();
    return () => {
      observer.disconnect();
      document.fonts.removeEventListener("loadingdone", measure);
    };
  }, [children]);
  return <div className="paper-pages" tabIndex={count > 1 ? 0 : undefined}
    onKeyDown={event => {
      if (event.key !== "PageDown" && event.key !== "PageUp") return;
      event.preventDefault();
      turn(Math.max(0, Math.min(count - 1, current + (event.key === "PageDown" ? 1 : -1))));
    }}>
    <div className="paper-window">
      <div className="paper-columns" ref={sheet} style={{ transform: "translateX(calc(-" + current * 100 + "% - " + current * 20 + "px))" }}>
        {children}
      </div>
    </div>
    {count > 1 && <div className="paper-turn">
      <button type="button" aria-label="上一页" disabled={!current} onClick={() => turn(current - 1)}>上页</button>
      <span aria-live="polite">{current + 1} / {count}</span>
      <button type="button" aria-label="下一页" disabled={current === count - 1} onClick={() => turn(current + 1)}>下页</button>
    </div>}
  </div>;
}
