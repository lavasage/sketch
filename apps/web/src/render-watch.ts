import { useEffect, useRef } from "react";
import { RENDER_POLL_LIMIT_MS, RENDER_POLL_MS } from "./homework-image";

/**
 * 作业图还在渲染时定时重取列表，渲完或等满 25 秒就停。
 *
 * 只在 `pending` 从真变假或组件卸载时清定时器：调用方每次拿到的新列表自己决定还要不要继续。
 * 停止后不自动重开——页面切换到「比」或重进单元时会重新读一次，不会一直占着网络。
 */
export function useRenderWatch(pending: boolean, refresh: () => void) {
  const run = useRef(refresh);
  run.current = refresh;

  useEffect(() => {
    if (!pending) return;
    const started = Date.now();
    let active = true;
    const timer = window.setInterval(() => {
      if (!active || Date.now() - started > RENDER_POLL_LIMIT_MS) {
        window.clearInterval(timer);
        return;
      }
      run.current();
    }, RENDER_POLL_MS);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [pending]);
}
