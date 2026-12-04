import process from "node:process";
import { fileURLToPath } from "node:url";
import { defineConfig, normalizePath, type Plugin } from "vite";
import { localBlender } from "./vite-local-blender";

function browserScoring(): Plugin {
  const reference = normalizePath(
    fileURLToPath(new URL("../../docs/design/levels/tools/score.mjs", import.meta.url)),
  );
  return {
    name: "sketch-browser-scoring",
    enforce: "pre",
    transform(code, id, options) {
      if (options?.ssr || id !== reference) return;
      // The reference scorer ends with a Node CLI. Keep its scoring exports in the browser.
      const cliStart = code.indexOf("\nconst runningInNode = ");
      if (cliStart !== -1) return { code: code.slice(0, cliStart), map: null };
    },
  };
}

export default defineConfig({
  plugins: [localBlender(), browserScoring()],
  esbuild: { jsx: "automatic" },
  build: {
    // All routes share the fixed stage. Load its complete cascade before the first paint.
    cssCodeSplit: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (/\/node_modules\/(react|react-dom|scheduler)\//.test(id)) return "react";
        },
      },
    },
  },
  preview: { host: "127.0.0.1" },
  server: {
    host: "127.0.0.1",
    port: Number(process.env.SKETCH_WEB_PORT ?? "5189"),
    strictPort: true,
    proxy: {
      "/api": {
        target: process.env.SKETCH_API_ORIGIN ?? "http://127.0.0.1:4000",
        rewrite: (path) => path.slice("/api".length),
      },
    },
  },
});
