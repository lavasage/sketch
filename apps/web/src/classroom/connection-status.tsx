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
        ? "在 Blender 中点「课堂 / 选择练习」即可开练。"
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
    if (!online) {
      return {
        state: "offline",
        title: failed ? "还没找到课堂助手" : "连接课堂助手",
        label: "未连接",
        hint: "已安装助手时，点击「启动已安装的助手」。首次使用请从在线课堂下载助手，解压后双击「安装并启动助手.exe」。",
      };
    }
    if (failed || downloaded) {
      return {
        state: "offline",
        title: failed ? "还没找到课堂助手" : "安装课堂助手",
        label: "未连接",
        hint: "完整解压后，双击「安装并启动助手.exe」。\n若弹窗询问是否允许访问本地网络，选择允许。\n安装完成后，回到这里检测连接。",
      };
    }
    return {
      state: "offline",
      title: "准备 Blender",
      label: "未连接",
      hint: "课堂助手将这台电脑上的 Blender 接入在线课堂。\n下载后完整解压，双击「安装并启动助手.exe」。\n适用于 Windows，安装时请保持联网。",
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
      title: retryUpdate ? "请更新课堂助手" : "连接 Blender",
      label: "需要更新",
      hint: retryUpdate
        ? "保存作品并关闭 Blender。下载新版助手，完整解压后双击「安装并启动助手.exe」。"
        : windowSelected(status)
          ? "请先保存作品，助手会在启动时更新插件。"
          : "助手会在启动时更新课堂插件。",
    };
  return {
    state: "ready",
    title: "课堂助手已就绪",
    label: "待启动",
    hint: "启动 Blender 后会自动连接。",
  };
}
