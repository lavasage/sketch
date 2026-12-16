import {
  type ConnectionStatus,
  classroomPluginNeedsUpdate,
  windowSelected,
} from "../connection-diagnosis";
import { blenderLaunchReady, practiceWindow } from "../prepare-launch";

type Preparation = {
  status: ConnectionStatus | undefined;
  online: boolean;
  waiting: boolean;
  waking: boolean;
  failed: boolean;
  downloaded: boolean;
  retryUpdate: boolean;
};
export function prepareView({
  status,
  online,
  waiting,
  waking,
  failed,
  downloaded,
  retryUpdate,
}: Preparation) {
  if (practiceWindow(status))
    return {
      state: "online",
      title: "可以开始练习了",
      label: "已连接",
      hint: status?.extension.nativePractice
        ? "在 Blender 中点「课堂 → 选择练习」即可开练。"
        : "练习时保持 Blender 打开，网页就能读取你的画面。",
    };
  if (waking && !status)
    return {
      state: "checking",
      title: "正在唤醒助手",
      label: "检测中",
      hint: "浏览器询问时，请选择「打开」。",
    };
  if (waiting)
    return {
      state: "checking",
      title: "正在连接 Blender",
      label: "检测中",
      hint: "窗口打开后会自动连接，请稍候。",
    };
  if (!status) {
    if (failed)
      return {
        state: "offline",
        title: "还没找到本机助手",
        label: "未连接",
        hint: online
          ? "双击「安装并启动助手.cmd」，允许浏览器访问本地网络。"
          : "请在电脑上启动本机助手。使用离线课堂时，双击「启动课堂.cmd」。",
      };
    if (online && downloaded)
      return {
        state: "offline",
        title: "安装本机助手",
        label: "未连接",
        hint: "解压整个压缩包，双击「安装并启动助手.cmd」。若浏览器询问是否允许访问本地网络，请确认是课程网站后选择「允许」。",
      };
    return {
      state: "offline",
      title: "打开本机助手",
      label: "未连接",
      hint: online
        ? "下载并安装 Windows 本机助手。助手会检查 Blender 和课堂插件，缺少时自动安装。首次安装请保持联网。"
        : "已安装可直接唤醒。使用离线课堂时，双击「启动课堂.cmd」。",
    };
  }
  if (!blenderLaunchReady(status))
    return {
      state: "missing",
      title: "还没找到 Blender 4.5",
      label: status.blender.state === "incompatible" ? "需要更新" : "未连接",
      hint: "安装完成后重新检测，或在「连接帮助」里选择路径。",
    };
  if (classroomPluginNeedsUpdate(status))
    return {
      state: "update",
      title: retryUpdate ? "请更新本机助手" : "连接 Blender",
      label: "需要更新",
      hint: retryUpdate
        ? "保存作品并关闭 Blender，解压新版助手后双击「安装并启动助手.cmd」。"
        : windowSelected(status)
          ? "请先保存作品，助手会在启动时更新插件。"
          : "助手会在启动时更新课堂插件。",
    };
  return {
    state: "ready",
    title: "本机助手已就绪",
    label: "待启动",
    hint: "启动 Blender 后会自动连接。",
  };
}
