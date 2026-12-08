import { defineConfig, devices } from "@playwright/test";

const externalOrigin = process.env.SKETCH_WEB_ORIGIN;
const webOrigin = "http://127.0.0.1:4517";

export default defineConfig({
  testDir: "./e2e",
  outputDir: "./test-results/e2e",
  forbidOnly: Boolean(process.env.CI),
  use: { baseURL: externalOrigin ?? webOrigin },
  webServer: externalOrigin
    ? []
    : {
        name: "Sketch web",
        command: "npm run build && npm exec -- vite preview --port 4517 --strictPort",
        cwd: "./apps/web",
        url: webOrigin,
      },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        ...(process.env.SKETCH_BROWSER_CHANNEL
          ? { channel: process.env.SKETCH_BROWSER_CHANNEL }
          : {}),
      },
    },
  ],
});
