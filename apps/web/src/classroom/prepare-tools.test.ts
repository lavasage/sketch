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
  expect(html).not.toContain("已连接");
  expect(html).toContain('id="prepare-help" hidden=""');
  expect(html).not.toContain("按右侧");
  expect(html).toMatch(
    /<button[^>]*class="game-primary"[^>]*>(重新启动|启动并连接) Blender<\/button>/,
  );
  expect(html).toContain("覆盖安装课堂插件");
});

it.each([{ state: "unconfigured" }, { state: "running", launchedByClassroom: false }] as const)(
  "外部 Blender 已接入时可直接上课（Blender 状态 %s）",
  (blender) => {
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
    expect(html).toContain("可以开始练习了");
    expect(html).toContain("已连接，进入画室");
    expect(html).not.toMatch(/未连接|请双击离线课堂文件夹/);
  },
);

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

it("首次配置提供三个阶段，可先阅读第一课，日常重连保留原入口", () => {
  expect(renderPrepare("https://classroom.example/")).not.toContain("开课准备");
  const html = renderToStaticMarkup(createElement(PrepareTools, { status: undefined, welcome: true }));
  expect(html).toContain("开课准备");
  expect(html).toContain('aria-current="step"><span>01</span>准备课堂助手');
  expect(html).toContain("启动 Blender");
  expect(html).toContain("开始第一课");
  expect(html).toContain('href="#/unit/studio/learn">先看第一课，稍后连接');
});

it("远端 HTTPS 未连接时可下载和唤醒助手并检测连接", () => {
  const html = renderPrepare("https://classroom.example/");
  expect(html).toMatch(
    /<a class="game-primary" href="\/downloads\/sketch-companion-win64\.zip" download="">下载课堂助手<\/a>/,
  );
  expect(html).toContain(
    '<a class="game-secondary" href="sketch-classroom://open">启动已安装的助手</a>',
  );
  expect(html.replace(/<[^>]+>/g, "")).toContain("下载后完整解压，双击安装并启动助手.exe");
  expect(html).not.toContain("Blender 官方下载");
  expect(html).not.toContain("请双击离线课堂文件夹");
});

it("远端已连助手但缺 Blender 时显示下载、手选和重扫", () => {
  const html = renderPrepare("https://classroom.example/", waitingForBlender);
  expect(html).toContain('href="https://www.blender.org/releases/4-5/"');
  expect(html).toMatch(/<button[^>]*>选择 Blender 路径<\/button>/);
  expect(html).toMatch(/<button[^>]*class="game-primary"[^>]*>重新自动检测<\/button>/);
  expect(html).not.toContain("启动已安装的助手");
});

it("远端可启动 Blender 时提示自动安装，并保留手动指引", () => {
  const html = renderPrepare("https://classroom.example/", {
    ...waitingForBlender,
    blender: { state: "ready" },
  });
  expect(html).toContain("课堂助手已就绪");
  expect(html).toContain('id="prepare-help" hidden=""');
  expect(html).not.toMatch(/<details[^>]* open/);
  expect(html).toMatch(/<button[^>]*>启动并连接 Blender<\/button>/);
});

it.each(["http://127.0.0.1:5195/", "https://localhost/", "http://classroom.example/"])(
  "%s 保留原连接入口与手动指引",
  (url) => {
    const disconnected = renderPrepare(url);
    expect(disconnected).not.toMatch(/离线课堂|启动课堂|\.cmd/);
    expect(disconnected).not.toContain("手动安装课堂插件");
    expect(disconnected).not.toContain("下载课堂助手");
    const missingBlender = renderPrepare(url, waitingForBlender);
    expect(missingBlender).toMatch(/<button[^>]*>选择 Blender 路径<\/button>/);
    expect(missingBlender).toContain("重新自动检测");
  },
);

it("没有连接器时不要求手装插件", () => {
  const html = renderToStaticMarkup(createElement(PrepareTools, { status: undefined }));
  expect(html).not.toContain("sketch_classroom.zip");
  expect(html).toContain("启动已安装的助手");
});
