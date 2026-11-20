import { defineConfig, devices } from "@playwright/test";

const externalOrigin = process.env.SKETCH_WEB_ORIGIN;
const databaseUrl = process.env.SKETCH_TEST_DATABASE_URL;
const apiOrigin = "http://127.0.0.1:4400";
const webOrigin = "http://127.0.0.1:4517";

if (!externalOrigin && !databaseUrl && !process.argv.includes("--list")) {
  throw new Error("Set SKETCH_TEST_DATABASE_URL to launch the local end-to-end test servers.");
}

export default defineConfig({
  testDir: "./e2e",
  outputDir: "./test-results/e2e",
  forbidOnly: Boolean(process.env.CI),
  use: { baseURL: externalOrigin ?? webOrigin },
  webServer:
    !externalOrigin && databaseUrl
      ? [
          {
            name: "Sketch API",
            command: "pnpm --filter @sketch/api dev",
            port: 4400,
            env: { DATABASE_URL: databaseUrl, PORT: "4400", SKETCH_ENABLE_MOCK_SSO: "1" },
          },
          {
            name: "Sketch web",
            command: "pnpm --filter @sketch/web dev",
            url: webOrigin,
            env: { SKETCH_WEB_PORT: "4517", SKETCH_API_ORIGIN: apiOrigin },
          },
        ]
      : [],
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
