import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import type { Connection } from "./classroom-helpers";
import { PrepareTools } from "./prepare-tools";

it.each([
  ["selected_offline", "offline"],
  ["selected_online", "online"],
] as const)("保留旧插件版本的窗口为 %s 时仍有网页启动入口", (state, extensionState) => {
  const status: Connection = {
    protocolVersion: "0.2",
    blender: { state: "ready", version: "4.5.16" },
    extension: {
      state: extensionState,
      selection: { state, sessionId: "old-window", addonVersion: "0.2.35" },
    },
  };
  const html = renderToStaticMarkup(createElement(PrepareTools, { status, onStatus: () => {} }));

  expect(html).toContain("需要更新");
  expect(html).toMatch(/<button[^>]*class="game-primary"[^>]*>正在连接…<\/button>/);
  expect(html).toContain("覆盖安装课堂插件");
});
