import {
  CLASSROOM_TIMING,
  CLASSROOM_ADDON_VERSION,
} from "../../../../services/local-connector/src/protocol";
import { useEffect, useRef, useState } from "react";
import { requestLocal, rescanBlender } from "../blender-classroom-live";
import { refreshBlenderConnection } from "../course/topbar";
import {
  blenderLaunchReady,
  isClassroomStatus,
  practiceWindow,
  statusAfterLaunch,
} from "../prepare-launch";
import { classroomPluginNeedsUpdate, type ConnectionStatus } from "../connection-diagnosis";

type PairCode = { code: string; expiresAt: string; rotated?: boolean };

export const PLUGIN_FILENAME = "sketch_classroom.zip";
export const PLUGIN_DOWNLOAD = `${import.meta.env.BASE_URL}downloads/${PLUGIN_FILENAME}`;
export const COMPANION_DOWNLOAD =
  import.meta.env.VITE_COMPANION_URL ||
  `${import.meta.env.BASE_URL}downloads/sketch-companion-win64.zip`;
export const BLENDER_DOWNLOAD_URL =
  import.meta.env.VITE_BLENDER_DOWNLOAD_URL || "https://www.blender.org/releases/4-5/";

export function usePrepareTools(
  status: ConnectionStatus | undefined,
  checkingStatus: boolean,
  help: boolean,
) {
  const [probeFailed, setProbeFailed] = useState(false);
  const [waking, setWaking] = useState(false);
  useEffect(() => {
    if (status) {
      setWaking(false);
      setProbeFailed(false);
      return;
    }
    if (!waking) return;
    // The top bar already probes every two seconds and on focus.
    const timeout = window.setTimeout(() => {
      setWaking(false);
      setProbeFailed(true);
    }, CLASSROOM_TIMING.launch);
    return () => window.clearTimeout(timeout);
  }, [status, waking]);

  function wake() {
    setProbeFailed(false);
    setNotice(undefined);
    setWaking(true);
  }
  const [busy, setBusy] = useState(false);
  const scanningRef = useRef(false);
  const [scanning, setScanning] = useState(false);
  const [notice, setNotice] = useState<{ text: string; offlineOnly?: boolean }>();
  const [pair, setPair] = useState<PairCode>();
  const [autoPairUntil, setAutoPairUntil] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [retryUpdate, setRetryUpdate] = useState(false);
  const [extensionDownload, setExtensionDownload] = useState(false);
  const canPractice = Boolean(practiceWindow(status));
  const outdatedWindow =
    status?.extension.selection?.state === "selected_online" && classroomPluginNeedsUpdate(status);
  const showDownloads = help && Boolean(status);
  const pairExpired = Boolean(pair && new Date(pair.expiresAt).getTime() <= now);

  useEffect(() => {
    if (canPractice) {
      setRetryUpdate(false);
      setNotice(undefined);
      setPair(undefined);
      setAutoPairUntil(0);
      return;
    }
    if (autoPairUntil && outdatedWindow) {
      setAutoPairUntil(0);
      setRetryUpdate(true);
      return;
    }
    if (!pair && !autoPairUntil) return;
    const timer = window.setInterval(() => {
      const next = Date.now();
      setNow(next);
      if (autoPairUntil && next >= autoPairUntil) {
        setAutoPairUntil(0);
        setNotice({
          text: "未能自动连接。请确认 Blender 已打开，再到「连接帮助」中重新检测。",
          offlineOnly: true,
        });
      }
    }, 1_000);
    return () => window.clearInterval(timer);
  }, [autoPairUntil, canPractice, pair, outdatedWindow]);

  useEffect(() => {
    const request = new AbortController();
    if (!showDownloads) return;
    void fetch(import.meta.env.BASE_URL + "downloads/sketch_classroom-update.json", {
      signal: request.signal,
    })
      .then(async (response) => {
        if (!response.ok || (await response.json()).version !== CLASSROOM_ADDON_VERSION) return;
        const zip = await fetch(PLUGIN_DOWNLOAD, { method: "HEAD", signal: request.signal });
        setExtensionDownload(zip.ok && !zip.headers.get("Content-Type")?.startsWith("text/html"));
      })
      .catch(() => {});
    return () => request.abort();
  }, [showDownloads]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setNotice(undefined);
    try {
      await action();
    } catch (cause) {
      setNotice({
        text: cause instanceof Error ? cause.message : "这一步暂时没完成，请再试一次。",
      });
    } finally {
      setBusy(false);
    }
  }

  const check = () =>
    run(async () => {
      setWaking(false);
      setProbeFailed(false);
      const result = await refreshBlenderConnection();
      setProbeFailed(!result.status);
    });

  async function rescan() {
    if (scanningRef.current) return;
    scanningRef.current = true;
    setScanning(true);
    try {
      await run(async () => {
        const result = await rescanBlender();
        if (!isClassroomStatus(result)) throw new Error("没有收到 Blender 检测结果，请再试一次。");
        await refreshBlenderConnection(true);
        setNotice({
          text: blenderLaunchReady(result)
            ? "已找到 Blender，可以启动并连接。"
            : "未检测到 Blender。若刚装好，请点击「选择 Blender 路径」。",
          offlineOnly: true,
        });
      });
    } finally {
      setScanning(false);
      scanningRef.current = false;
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
      const current = await statusAfterLaunch(
        () => requestLocal("/setup/blender-launch", {}),
        async () => (await refreshBlenderConnection(true)).status,
      );
      if (!practiceWindow(current)) setAutoPairUntil(Date.now() + CLASSROOM_TIMING.launch);
    });

  const chooseBlender = () =>
    run(async () => {
      await requestLocal("/setup/blender-picker", {});
      setNotice({ text: "请在打开的文件选择窗口里选择 Blender 程序。" });
    });

  return {
    probeFailed,
    waking,
    wake,
    checking: checkingStatus || busy,
    notice: canPractice && notice?.offlineOnly ? undefined : notice?.text,
    canPractice,
    pair,
    pairExpired,
    autoPairUntil,
    extensionDownload,
    retryUpdate,
    check,
    rescan,
    scanning,
    issuePairCode,
    launchFromClassroom,
    chooseBlender,
  };
}
