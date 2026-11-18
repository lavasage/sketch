import { useEffect, useRef, useState } from "react";
import { ApiError } from "@sketch/api-client";
import type { createEditorStore } from "@sketch/editor-core";
import type { Scene } from "@sketch/scene-schema";

type SaveStatus = "saved" | "pending" | "saving" | "failed" | "conflict";

export function useAutosave(
  store: ReturnType<typeof createEditorStore>,
  initialEtag: string,
  save: (etag: string, scene: Scene) => Promise<{ etag: string }>,
) {
  const [status, setStatus] = useState<SaveStatus>("saved");
  const retryRef = useRef<() => void>(() => {});

  useEffect(() => {
    let latest = store.getState().scene;
    let persisted = latest;
    let etag = initialEtag;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let active = false;
    let stopped = false;
    let conflict = false;

    function schedule() {
      clearTimeout(timeout);
      if (conflict) return;
      if (!active) setStatus(latest === persisted ? "saved" : "pending");
      timeout = setTimeout(() => void flush(), 350);
    }

    async function flush() {
      if (stopped || active || conflict || latest === persisted) return;
      const snapshot = latest;
      active = true;
      setStatus("saving");
      try {
        etag = (await save(etag, snapshot)).etag;
        if (stopped) return;
        persisted = snapshot;
        if (latest === persisted) setStatus("saved");
        else {
          active = false;
          schedule();
        }
      } catch (error) {
        if (stopped) return;
        conflict = error instanceof ApiError && error.status === 412;
        setStatus(conflict ? "conflict" : "failed");
      } finally {
        active = false;
      }
    }

    retryRef.current = () => void flush();
    const unsubscribe = store.subscribe((state) => {
      if (latest !== state.scene) {
        latest = state.scene;
        schedule();
      }
    });
    return () => {
      stopped = true;
      clearTimeout(timeout);
      unsubscribe();
    };
  }, [store, initialEtag, save]);

  return { status, retry: () => retryRef.current() };
}
