import process from "node:process";
import { defineConfig } from "vite";
import { localBlender } from "./vite-local-blender";

export default defineConfig({
  plugins: [localBlender()],
  esbuild: { jsx: "automatic" },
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
