import { useEffect, useRef, useState } from "react";
import { requestLocal, rescanBlender } from "../blender-classroom-live";
import { refreshBlenderConnection } from "../course/topbar";
import { blenderLaunchReady, isClassroomStatus, practiceWindow, statusAfterLaunch } from "../prepare-launch";
import type { ConnectionStatus } from "../connection-diagnosis";

type PairCode = { code: string; expiresAt: string; rotated?: boolean };

export const PLUGIN_FILENAME = "sketch_classroom.zip";
export const PLUGIN_DOWNLOAD = `${import.meta.env.BASE_URL}downloads/${PLUGIN_FILENAME}`;
export const COMPANION_DOWNLOAD = import.meta.env.VITE_COMPANION_URL
  || `${import.meta.env.BASE_URL}downloads/sketch-companion-win64.zip`;
export const BLENDER_DOWNLOAD_URL = import.meta.env.VITE_BLENDER_DOWNLOAD_URL || "https://www.blender.org/releases/4-5/";

export function usePrepareTools(status: ConnectionStatus | undefined, checkingStatus: boolean) {
  const [busy, setBusy] = useState(false);
  const scanningRef = useRef(false);
  const [scanning, setScanning] = useState(false);
  const [notice, setNotice] = useState<{ text: string; offlineOnly?: boolean }>();
  const [pair, setPair] = useState<PairCode>();
  const [autoPairUntil, setAutoPairUntil] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [extensionDownload, setExtensionDownload] = useState(false);
  const canPractice = Boolean(practiceWindow(status));
  const pairExpired = Boolean(pair && new Date(pair.expiresAt).getTime() <= now);

  useEffect(() => {
    if (canPractice) {
      setNotice((current) => pair || autoPairUntil || current?.offlineOnly ? undefined : current);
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
        setNotice({
          text: "尚未连上 Blender。请确认课堂插件已启用，再在 Blender 中接入课堂。",
          offlineOnly: true,
        });
      }
    }, 1_000);
    return () => window.clearInterval(timer);
  }, [autoPairUntil, canPractice, pair]);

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

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setNotice(undefined);
    try {
      await action();
    } catch (cause) {
      setNotice({ text: cause instanceof Error ? cause.message : "这一步暂时没完成，请再试一次。" });
    } finally {
      setBusy(false);
    }
  }

  const check = () =>
    run(async () => {
      await refreshBlenderConnection();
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
      if (!practiceWindow(current)) setAutoPairUntil(Date.now() + 60_000);
    });

  const chooseBlender = () =>
    run(async () => {
      await requestLocal("/setup/blender-picker", {});
      setNotice({ text: "请在打开的文件选择窗口里选择 Blender 程序。" });
    });

  return {
    checking: checkingStatus || busy,
    notice: canPractice && notice?.offlineOnly ? undefined : notice?.text,
    canPractice,
    pair,
    pairExpired,
    autoPairUntil,
    extensionDownload,
    check,
    rescan,
    scanning,
    issuePairCode,
    launchFromClassroom,
    chooseBlender,
  };
}
