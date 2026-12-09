import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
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
  expect(html).toContain("当前插件 v0.2.48，请按右侧三步更新至 v0.2.54 或更高版本。");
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
      target: { sessionId: "external", addonVersion: "0.2.54" },
    },
  };
  const html = renderToStaticMarkup(createElement(PrepareTools, { status }));

  expect(html).toContain('data-state="online"');
  expect(html).toContain("已接入当前 Blender 窗口（手动打开），可以直接去上课");
  expect(html).toContain("已检测到课堂插件 v0.2.54");
  expect(html).toContain(detection);
  expect(html).toContain("进入第一课");
  expect(html).not.toMatch(/未连接|请双击离线课堂文件夹/);
});

it("没有连接器或 Blender 路径时，仍能按三步安装插件", () => {
  const html = renderToStaticMarkup(createElement(PrepareTools, { status: undefined }));
  expect(html).toContain('aria-label="手动安装课堂插件"');
  expect(html).toMatch(/extension.*sketch_classroom\.zip.*编辑 → 偏好设置 → 获取扩展.*从磁盘安装.*安装后启用.*接入此窗口/);
  expect(html).not.toContain("请先完成右侧的 Blender 连接准备");
});
