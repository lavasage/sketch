import process from "node:process";
import previews from "./src/course/previews.json";
import course from "../../curriculum/course/course.manifest.json";
import { fileURLToPath } from "node:url";
import { defineConfig, normalizePath, type Plugin } from "vite";
import { localBlender } from "./vite-local-blender";

function browserScoring(): Plugin {
  const reference = normalizePath(
    fileURLToPath(new URL("../../curriculum/levels/tools/score.mjs", import.meta.url)),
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
  base: "./",
  plugins: [
    localBlender(),
    browserScoring(),
    {
      name: "studio-entry-preview",
      // Keep the sketch paintable while the course stylesheet is in flight.
      transformIndexHtml(html) {
        const plate = course.units[0]?.steps.learn.readings[0]?.plates[0];
        if (!plate || !("image" in plate)) return [];
        const image = (previews as Record<string, string>)["ppt/" + plate.image];
        const previewPath = image ? "previews/" + image : "ppt/" + plate.image;
        const styles = html.match(/<link rel="stylesheet"[^>]*>/g) ?? [];
        for (const link of styles) html = html.replace(link, "");
        html = html.replace('<div id="root">', styles.join("\n") + '<div id="root">');
        return { html, tags: [{
          tag: "link",
          attrs: { rel: "preload", as: "image", fetchpriority: "low", href: "./blender-lessons/" + previewPath },
          injectTo: "head",
        }] };
      },
    },
  ],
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
  },
});
