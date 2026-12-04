import { defineConfig } from "@playwright/test";
import workspaceConfig from "../../playwright.config";

export default defineConfig({
  ...workspaceConfig,
  testDir: "./e2e",
});
