import process from "node:process";
import { fileURLToPath } from "node:url";

const webNodeModules = (pkg: string) =>
  fileURLToPath(new URL(`../web/node_modules/${pkg}`, import.meta.url));

export default {
  base: "./",
  esbuild: { jsx: "automatic" },
  resolve: {
    alias: {
      react: webNodeModules("react"),
      "react-dom": webNodeModules("react-dom"),
    },
  },
  server: {
    host: "0.0.0.0",
    port: Number(process.env.SKETCH_ADMIN_PORT ?? "5190"),
    strictPort: true,
  },
};
