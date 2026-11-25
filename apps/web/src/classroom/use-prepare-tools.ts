import { useEffect, useState } from "react";
import { requestLocal as requestClassroom } from "../blender-classroom-live";
import { statusAfterLaunch, windowSelected } from "../prepare-launch";
import {
  isConnection,
  localRequest,
  type Connection,
  type PairCode,
} from "./classroom-helpers";

export function usePrepareTools(
  status: Connection | undefined,
  onStatus: (status: Connection | undefined) => void,
) {
  const [checking, setChecking] = useState(false);
  const [notice, setNotice] = useState("");
  const [pair, setPair] = useState<PairCode>();
  const [autoPairUntil, setAutoPairUntil] = useState(0);
  const [confirmRepair, setConfirmRepair] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [attachGuide, setAttachGuide] = useState(false);
  const [extensionDownload, setExtensionDownload] = useState(false);

  const blenderReady = status?.blender.state === "ready" || status?.blender.state === "running";
  const unpaired = status?.extension.state === "unpaired";
  const pairExpired = pair ? new Date(pair.expiresAt).getTime() <= now : false;
  /** §9：有 selection 键就以选定窗口为准；老连接器没有这个键，走第 8 节旧路径。 */
  const selection = status?.extension.selection;
  const candidates = status?.extension.candidates ?? [];
  const selectedShort = selection?.sessionId?.slice(0, 8);
  const documentName = selection?.document?.name ?? "未命名";
  const selectionReady = selection?.state === "selected_online";
  const extensionReady = selection ? selectionReady : status?.extension.state === "online";
  /** 连接配对这一步按「选定了窗口」算完成，插件装好但还没选窗口不算。 */
  const pairingDone = extensionReady;
  /**
   * 非 §9 路径（老连接器）的启动入口：连接器还没回报，或 Blender 已就绪但窗口未选定，
   * 都得把「启动并连接 Blender」留在页面上——否则连接器一断，页面上没有任何可点的下一步。
   */
  const offerLaunch =
    !selection &&
    !extensionReady &&
    !autoPairUntil &&
    (status == null || status.blender.state === "ready");

  // 短码有效期按秒走；到期就把码收起，明确告诉学生要重新取，而不是留一个点不动的旧码。
  useEffect(() => {
    if (!pair) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [pair]);

  useEffect(() => {
    if ((!pair || pairExpired) && !autoPairUntil) return;
    let active = true;
    let pending = false;
    const timer = window.setInterval(async () => {
      if (pending) return;
      if (autoPairUntil && Date.now() >= autoPairUntil) {
        setAutoPairUntil(0);
        setNotice(
          "Blender 已启动，课堂还没有收到配对确认。请确认课堂插件已启用，或手动获取配对码。",
        );
        return;
      }
      pending = true;
      try {
        const data = await requestClassroom<Connection>("/status");
        const selected =
          data.extension.selection?.state === "selected_online" ||
          (!data.extension.selection && data.extension.state === "online");
        if (active && isConnection(data) && selected) {
          onStatus(data);
          setPair(undefined);
          setAutoPairUntil(0);
          setNotice("已选定这扇 Blender 窗口，可以回到课堂打开练习。");
        }
      } catch {
        // 保留仍有效的短码，学生可继续配对或主动检测。
      } finally {
        pending = false;
      }
    }, 2_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [autoPairUntil, onStatus, pair, pairExpired]);

  /**
   * 启动后追连接：点「启动并连接」时连接器可能还没把窗口选定，
   * 之前只在有短码或自动配对窗口时轮询，页面就停在「未连接」，要手动检测一次。
   * 这里只要「Blender 在启动中、窗口还没选定」就持续轮询，选定后自动停下。
   */
  const blenderStarting = status?.blender.state === "ready" || status?.blender.state === "running";
  const waitingForWindow = Boolean(blenderStarting && status && !extensionReady);
  useEffect(() => {
    if (!waitingForWindow) return;
    let active = true;
    let pending = false;
    let rounds = 0;
    const timer = window.setInterval(async () => {
      if (pending) return;
      rounds += 1;
      pending = true;
      try {
        const data = await requestClassroom<Connection>("/status");
        if (!active || !isConnection(data)) return;
        const selected =
          data.extension.selection?.state === "selected_online" ||
          (!data.extension.selection && data.extension.state === "online");
        // 每次拿到新状态都推给页面，哪怕还没选定：Blender 就绪与否要跟着变。
        onStatus(data);
        if (selected) {
          setPair(undefined);
          setAutoPairUntil(0);
          setNotice("已选定这扇 Blender 窗口，可以回到课堂打开练习。");
        }
      } catch {
        // 连接器暂时读不到：下一轮继续。
      } finally {
        pending = false;
        // 追 60 秒还没选定就停，交给学生点「检测连接」。
        if (rounds >= 30 && active) window.clearInterval(timer);
      }
    }, 2_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [waitingForWindow, onStatus]);

  useEffect(() => {
    const request = new AbortController();
    void fetch("/downloads/sketch_classroom.zip", {
      method: "HEAD",
      signal: request.signal,
    })
      .then((response) => {
        setExtensionDownload(
          response.ok && !response.headers.get("Content-Type")?.startsWith("text/html"),
        );
      })
      .catch(() => {});
    return () => request.abort();
  }, []);

  async function check() {
    setChecking(true);
    setNotice("");
    try {
      await localRequest("/browser/session", "POST");
      const data = await localRequest("/status");
      if (!isConnection(data)) throw new Error("Invalid status");
      onStatus(data);
      const currentSelection = data.extension.selection;
      if (
        currentSelection
          ? currentSelection.state === "selected_online"
          : data.extension.state === "online"
      ) {
        if (pair || autoPairUntil) setNotice("已选定这扇 Blender 窗口，可以回到课堂打开练习。");
        setPair(undefined);
        setAutoPairUntil(0);
      }
    } catch {
      onStatus(undefined);
      setPair(undefined);
      setNotice(
        "本机连接器暂未连上。点「启动并连接 Blender」再试一次；若仍失败，请双击离线课堂包里的「启动课堂」，再检测连接。",
      );
    } finally {
      setChecking(false);
    }
  }

  /**
   * P0-38：在线也能重配。二次确认后才 POST /pairing-codes（发码即重配），
   * rotated 表示这次换了目标——旧窗口当场失效，新短码只在想用的窗口输入。
   */
  async function issuePairCode() {
    setChecking(true);
    setNotice("");
    try {
      const data = await localRequest("/pairing-codes", "POST");
      const result = data as Partial<PairCode> | null;
      if (typeof result?.code !== "string" || typeof result.expiresAt !== "string")
        throw new Error("Invalid pairing code");
      setPair({ code: result.code, expiresAt: result.expiresAt, rotated: result.rotated === true });
      setConfirmRepair(false);
      setNotice(
        result.rotated
          ? "已重新配对。旧窗口当场失效；只在你正在用的 Blender 窗口输入下面的新短码。"
          : "课堂已生成短码。在 Blender 按 N，打开「课堂」面板输入短码。",
      );
    } catch {
      setNotice("重配未完成。请确认连接器仍在本机运行，再试一次。");
    } finally {
      setChecking(false);
    }
  }

  async function launchFromClassroom() {
    setChecking(true);
    setNotice("");
    try {
      // 启动回执不是 /status。先丢掉它，再读连接状态；窗口稍后才上线时继续轮询。
      const data = await statusAfterLaunch(
        () => requestClassroom("/setup/blender-launch", {}),
        () => requestClassroom<Connection>("/status"),
      );
      onStatus(data);
      if (windowSelected(data)) {
        setNotice("已选定新启动的 Blender 窗口，可以回到课堂打开练习。");
      } else {
        setAutoPairUntil(Date.now() + 60_000);
        setNotice("课堂正在启动 Blender 并自动连接，连上后这里会自动更新，不用再点检测。");
      }
    } catch (cause) {
      setNotice(cause instanceof Error ? cause.message : "Blender 启动失败，请重新检测。");
    } finally {
      setChecking(false);
    }
  }

  async function action(path: "/setup/blender-picker") {
    setChecking(true);
    setNotice("");
    try {
      await localRequest(path, "POST");
      setNotice("已请求打开本机文件选择器。选好 Blender 后重新检测。");
    } catch {
      setNotice("操作未完成，请重新检测连接。");
    } finally {
      setChecking(false);
    }
  }

  function scrollToPair() {
    setConfirmRepair(true);
    document.getElementById("game-pair-action")?.scrollIntoView({ block: "center" });
  }

  return {
    checking,
    notice,
    setNotice,
    pair,
    autoPairUntil,
    confirmRepair,
    setConfirmRepair,
    attachGuide,
    setAttachGuide,
    extensionDownload,
    blenderReady,
    unpaired,
    pairExpired,
    selection,
    candidates,
    selectedShort,
    documentName,
    selectionReady,
    extensionReady,
    pairingDone,
    offerLaunch,
    check,
    issuePairCode,
    launchFromClassroom,
    action,
    scrollToPair,
  };
}
