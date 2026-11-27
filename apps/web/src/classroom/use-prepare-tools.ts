import { useCallback, useEffect, useRef, useState } from "react";
import { classroomStatus, requestLocal } from "../blender-classroom-live";
import { classroomPluginNeedsUpdate, windowSelected } from "../connection-diagnosis";
import { isClassroomStatus, practiceWindow, statusAfterLaunch } from "../prepare-launch";
import type { Connection, PairCode } from "./classroom-helpers";

export const PLUGIN_FILENAME = "sketch_classroom.zip";
export const PLUGIN_DOWNLOAD = `/downloads/${PLUGIN_FILENAME}`;

export function usePrepareTools(
  status: Connection | undefined,
  onStatus: (status: Connection | undefined) => void,
) {
  const [checking, setChecking] = useState(true);
  const [notice, setNotice] = useState("");
  const [pair, setPair] = useState<PairCode>();
  const [autoPairUntil, setAutoPairUntil] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [extensionDownload, setExtensionDownload] = useState(false);
  const pendingStatus = useRef<Promise<Connection | undefined> | undefined>(undefined);

  const blenderReady = ["ready", "starting", "running"].includes(status?.blender.state ?? "");
  const pluginNeedsUpdate = classroomPluginNeedsUpdate(status);
  const selection = status?.extension.selection;
  const connected = Boolean(practiceWindow(status));
  const pairExpired = Boolean(pair && new Date(pair.expiresAt).getTime() <= now);

  const readStatus = useCallback((): Promise<Connection | undefined> => {
    pendingStatus.current ??= classroomStatus()
      .then(
        (data) => (isClassroomStatus(data) ? data : undefined),
        () => undefined,
      )
      .finally(() => {
        pendingStatus.current = undefined;
      });
    return pendingStatus.current;
  }, []);

  useEffect(() => {
    let active = true;
    async function poll() {
      if (document.visibilityState === "hidden") return;
      const current = await readStatus();
      if (!active) return;
      onStatus(current);
    }
    void poll().finally(() => {
      if (active) setChecking(false);
    });
    const timer = window.setInterval(() => void poll(), 2_000);
    const onVisible = () => void poll();
    window.addEventListener("focus", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [onStatus, readStatus]);

  useEffect(() => {
    if (connected) {
      if (pair || autoPairUntil) setNotice("");
      setPair(undefined);
      setAutoPairUntil(0);
      return;
    }
    if (!pair && !autoPairUntil) return;
    const timer = window.setInterval(() => {
      const next = Date.now();
      setNow(next);
      if (autoPairUntil && next >= autoPairUntil) {
        setAutoPairUntil(0);
        setNotice("尚未连上 Blender。请确认课堂插件已启用，再在 Blender 中接入课堂。");
      }
    }, 1_000);
    return () => window.clearInterval(timer);
  }, [autoPairUntil, connected, pair]);

  useEffect(() => {
    const request = new AbortController();
    void fetch(PLUGIN_DOWNLOAD, { method: "HEAD", signal: request.signal })
      .then((response) =>
        setExtensionDownload(
          response.ok && !response.headers.get("Content-Type")?.startsWith("text/html"),
        ),
      )
      .catch(() => {});
    return () => request.abort();
  }, []);

  async function check() {
    setChecking(true);
    setNotice("");
    const current = await readStatus();
    onStatus(current);
    setChecking(false);
  }

  async function run(action: () => Promise<void>) {
    setChecking(true);
    setNotice("");
    try {
      await action();
    } catch (cause) {
      setNotice(cause instanceof Error ? cause.message : "这一步暂时没完成，请再试一次。");
    } finally {
      setChecking(false);
    }
  }

  const issuePairCode = () =>
    run(async () => {
      const data = await requestLocal<Partial<PairCode>>("/pairing-codes", {});
      if (typeof data?.code !== "string" || typeof data.expiresAt !== "string") {
        throw new Error("没能生成配对码，请再试一次。");
      }
      setNow(Date.now());
      setPair({ code: data.code, expiresAt: data.expiresAt, rotated: data.rotated === true });
    });

  const launchFromClassroom = () =>
    run(async () => {
      await pendingStatus.current;
      const current = await statusAfterLaunch(
        () => requestLocal("/setup/blender-launch", {}),
      classroomStatus,
      );
      onStatus(current);
      if (!windowSelected(current)) setAutoPairUntil(Date.now() + 60_000);
    });

  const chooseBlender = () =>
    run(async () => {
      await requestLocal("/setup/blender-picker", {});
      setNotice("请在打开的文件选择窗口里选择 Blender 程序。");
    });

  return {
    checking,
    notice,
    pair,
    pairExpired,
    autoPairUntil,
    extensionDownload,
    blenderReady,
    pluginNeedsUpdate,
    selection,
    connected,
    check,
    issuePairCode,
    launchFromClassroom,
    chooseBlender,
  };
}
