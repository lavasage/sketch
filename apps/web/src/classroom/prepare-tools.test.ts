import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { CLASSROOM_ADDON_VERSION } from "../../../../services/local-connector/src/protocol";
import type { ConnectionStatus } from "../connection-diagnosis";
import { PrepareTools } from "./prepare-tools";

it.each([
  ["selected_offline", "offline"],
  ["selected_online", "online"],
] as const)("保留旧插件版本的窗口为 %s 时仍有网页启动入口", (state, extensionState) => {
  const status: ConnectionStatus = {
    protocolVersion: "0.2",
    blender: { state: "ready", version: "4.5.16" },
    extension: {
      protectsPersonalWork: true,
      state: extensionState,
      selection: { state, sessionId: "old-window", addonVersion: "0.2.48" },
    },
  };
  const html = renderToStaticMarkup(createElement(PrepareTools, { status }));

  expect(html).toContain("需要更新");
  expect(html).toContain(`当前插件 v0.2.48，请按右侧三步更新至 v${CLASSROOM_ADDON_VERSION} 或更高版本。`);
  expect(html).toMatch(/<button[^>]*class="game-primary"[^>]*>(重新启动|启动并连接) Blender<\/button>/);
  expect(html).toContain("覆盖安装课堂插件");
});

it.each([
  [{ state: "unconfigured" }, "已检测到当前使用的 Blender"],
  [{ state: "running", launchedByClassroom: false }, "已找到可用的 Blender"],
] as const)("外部 Blender 已接入时可直接上课（Blender 状态 %s）", (blender, detection) => {
  const status: ConnectionStatus = {
    protocolVersion: "0.2",
    blender,
    viewport: { state: "connected" },
    extension: {
      state: "online",
      protectsPersonalWork: true,
      target: { sessionId: "external", addonVersion: CLASSROOM_ADDON_VERSION },
    },
  };
  const html = renderToStaticMarkup(createElement(PrepareTools, { status }));

  expect(html).toContain('data-state="online"');
  expect(html).toContain("已接入当前 Blender 窗口（手动打开），可以直接去上课");
  expect(html).toContain(`已检测到课堂插件 v${CLASSROOM_ADDON_VERSION}`);
  expect(html).toContain(detection);
  expect(html).toContain("进入第一课");
  expect(html).not.toMatch(/未连接|请双击离线课堂文件夹/);
});

afterEach(() => vi.unstubAllGlobals());

const waitingForBlender: ConnectionStatus = {
  protocolVersion: "0.2",
  blender: { state: "unconfigured" },
  extension: { state: "offline" },
};

function renderPrepare(url: string, status?: ConnectionStatus) {
  vi.stubGlobal("window", { location: new URL(url) });
  return renderToStaticMarkup(createElement(PrepareTools, { status }));
}

it("远端 HTTPS 未连接时可下载和唤醒助手并检测连接", () => {
  const html = renderPrepare("https://classroom.example/");
  expect(html).toMatch(/<a class="game-primary" href="\/downloads\/sketch-companion-win64\.zip" download="">下载本机助手<\/a>/);
  expect(html).toContain('<a class="game-secondary" href="sketch-classroom://open">唤醒已装助手</a>');
  expect(html).toMatch(/<button[^>]*>检测连接<\/button>/);
  expect(html).toContain("首次安装会自动配置插件与本机环境");
  expect(html).toContain("下载并启动右侧「3D 光影画室本机助手」后，会自动安装并更新课堂插件。");
  expect(html).not.toContain("请按右侧的三步指引");
  expect(html).toContain("首次使用，点「下载本机助手」，解压后双击里面的 <code>安装并启动助手.cmd</code>");
  expect(html).toContain("如果这台电脑已安装助手但尚未运行，点「唤醒已装助手」。");
  expect(html).toContain("运行安装文件或唤醒助手后，回到本页点「检测连接」。");
  expect(html).not.toContain("请双击离线课堂文件夹");
});

it("远端已连助手但缺 Blender 时显示下载、手选和重扫", () => {
  const html = renderPrepare("https://classroom.example/", waitingForBlender);
  expect(html).toContain('href="https://www.blender.org/releases/4-5/"');
  expect(html).toMatch(/<button[^>]*>选择 Blender 路径<\/button>/);
  expect(html).toMatch(/<button[^>]*class="game-secondary"[^>]*>重新自动检测<\/button>/);
  expect(html).not.toContain("唤醒已装助手");
});

it("远端可启动 Blender 时提示自动安装，并保留手动指引", () => {
  const html = renderPrepare("https://classroom.example/", {
    ...waitingForBlender,
    blender: { state: "ready" },
  });
  expect(html).toContain("本机助手会自动安装或更新课堂插件并连接 Blender");
  expect(html).toContain('aria-label="无法自动连接时手动安装"');
  expect(html).toMatch(/<button[^>]*>启动并连接 Blender<\/button>/);
});

it.each(["http://127.0.0.1:5195/", "https://localhost/", "http://classroom.example/"])(
  "%s 保留原连接入口与手动指引",
  (url) => {
    const disconnected = renderPrepare(url);
    expect(disconnected).toContain("请双击离线课堂文件夹");
    expect(disconnected).toContain("请按右侧的三步指引安装并接入课堂。");
    expect(disconnected).not.toContain("下载本机助手");
    const missingBlender = renderPrepare(url, waitingForBlender);
    expect(missingBlender).toMatch(/<button[^>]*>选择 Blender 路径<\/button>/);
    expect(missingBlender).not.toContain("重新自动检测");
  },
);

it("没有连接器或 Blender 路径时，仍能按三步安装插件", () => {
  const html = renderToStaticMarkup(createElement(PrepareTools, { status: undefined }));
  expect(html).toContain('aria-label="手动安装课堂插件"');
  expect(html).toMatch(/extension.*sketch_classroom\.zip.*编辑 → 偏好设置 → 获取扩展.*从磁盘安装.*安装后启用.*接入此窗口/);
  expect(html).not.toContain("请先完成右侧的 Blender 连接准备");
});
